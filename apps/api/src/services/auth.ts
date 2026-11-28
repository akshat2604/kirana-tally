import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { normalizeIndianPhone } from '../db/memory-repository.js';
import type { KiranRepository } from '../db/repository.js';
import {
  AppError,
  type AuthMiddleware,
  type AuthServiceInterface,
  type AuthTokenPayload,
  type DeviceRecord,
  type OtpCodeRecord,
  type RequestOtpInput,
  type RequestOtpResult,
  type ShopRecord,
  type UserRecord,
  type UserRole,
  type VerifyOtpInput,
  type VerifyOtpResult,
} from '../types.js';

const OTP_TTL_MS = 10 * 60 * 1000;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signHmacSha256(secret: string, signingInput: string): string {
  return base64UrlEncode(
    createHmac('sha256', secret).update(signingInput, 'utf8').digest(),
  );
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class AuthService implements AuthServiceInterface {
  constructor(
    private readonly config: AppConfig,
    private readonly repo: KiranRepository,
  ) {}

  signToken(payload: Omit<AuthTokenPayload, 'iat' | 'exp'>): string {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + this.config.jwtExpiresInSeconds;
    const fullPayload: AuthTokenPayload = { ...payload, iat, exp };

    const headerPart = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payloadPart = base64UrlEncode(JSON.stringify(fullPayload));
    const signingInput = `${headerPart}.${payloadPart}`;
    const signature = signHmacSha256(this.config.jwtSecret, signingInput);
    return `${signingInput}.${signature}`;
  }

  verifyToken(token: string): AuthTokenPayload {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new AppError(401, 'INVALID_TOKEN', 'Malformed JWT token');
    }

    const [headerPart, payloadPart, signaturePart] = parts;
    if (!headerPart || !payloadPart || !signaturePart) {
      throw new AppError(401, 'INVALID_TOKEN', 'Malformed JWT token');
    }

    const expectedSig = signHmacSha256(
      this.config.jwtSecret,
      `${headerPart}.${payloadPart}`,
    );
    if (!constantTimeEquals(signaturePart, expectedSig)) {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT signature');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(base64UrlDecode(payloadPart));
    } catch {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT payload encoding');
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT payload');
    }

    const p = parsed as Partial<AuthTokenPayload>;
    if (
      !p.userId ||
      !p.phone ||
      !p.deviceId ||
      !p.shopId ||
      (p.role !== 'PRIMARY_COUNTER' && p.role !== 'READ_ONLY_STAFF') ||
      typeof p.exp !== 'number'
    ) {
      throw new AppError(401, 'INVALID_TOKEN', 'Incomplete JWT claims');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (p.exp <= nowSec) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'JWT token has expired');
    }

    return p as AuthTokenPayload;
  }

  async requestOtp(input: RequestOtpInput): Promise<RequestOtpResult> {
    const trimmedPhone = input.phone.trim();
    const digits = normalizeIndianPhone(trimmedPhone);
    if (digits.length < 10) {
      throw new AppError(400, 'INVALID_PHONE', 'Phone number must have at least 10 digits');
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();
    const code = String(randomInt(100000, 1000000));

    const record: OtpCodeRecord = {
      id: `otp_${randomUUID()}`,
      phone: trimmedPhone,
      code,
      expiresAt,
      createdAt: now.toISOString(),
    };
    await this.repo.createOtpCode(record);

    return {
      ok: true,
      phone: trimmedPhone,
      expiresAt,
      ...(this.config.nodeEnv !== 'production' ? { devOtp: code } : {}),
    };
  }

  async verifyOtp(input: VerifyOtpInput): Promise<VerifyOtpResult> {
    const trimmedPhone = input.phone.trim();
    const digits = normalizeIndianPhone(trimmedPhone);
    if (digits.length < 10) {
      throw new AppError(400, 'INVALID_PHONE', 'Phone number must have at least 10 digits');
    }

    const otpInput = input.otp.trim();
    if (!/^\d{6}$/.test(otpInput)) {
      throw new AppError(400, 'INVALID_OTP', 'OTP must be a 6-digit code');
    }

    const latest = await this.repo.getLatestActiveOtp(trimmedPhone);
    if (!latest) {
      throw new AppError(401, 'INVALID_OTP', 'No active OTP found for this phone number');
    }
    if (new Date(latest.expiresAt).getTime() <= Date.now()) {
      throw new AppError(401, 'OTP_EXPIRED', 'OTP has expired; please request a new OTP');
    }
    if (!constantTimeEquals(latest.code, otpInput)) {
      throw new AppError(401, 'INVALID_OTP', 'Incorrect OTP code');
    }

    await this.repo.markOtpConsumed(latest.id);

    const now = new Date().toISOString();
    let user = await this.repo.getUserByPhone(trimmedPhone);
    if (!user) {
      const newUser: UserRecord = {
        id: `user_${randomUUID()}`,
        phone: trimmedPhone,
        ...(input.name?.trim() ? { name: input.name.trim() } : {}),
        createdAt: now,
        updatedAt: now,
      };
      user = await this.repo.upsertUser(newUser);
    } else if (input.name?.trim() && user.name !== input.name.trim()) {
      user = await this.repo.upsertUser({
        ...user,
        name: input.name.trim(),
        updatedAt: now,
      });
    }

    const role: UserRole = input.role ?? 'PRIMARY_COUNTER';
    let shop: ShopRecord | null = null;

    if (input.shopId) {
      shop = await this.repo.getShop(input.shopId);
      if (!shop) {
        throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${input.shopId}" not found`);
      }
    } else {
      const memberships = await this.repo.getUserShops(user.id);
      if (memberships.length > 0) {
        shop = await this.repo.getShop(memberships[0]!.shopId);
      }
      if (!shop) {
        const allShops = await this.repo.listShops();
        shop = allShops[0] ?? null;
      }
      if (!shop) {
        shop = await this.repo.createShop({
          id: `shop_${randomUUID()}`,
          name: `${user.name ?? 'Kiran'} Kirana Store`,
          tallyCompanyName: `${user.name ?? 'Kiran'} Kirana Store`,
          stateCode: '08',
          stateName: 'Rajasthan',
          gstMode: 'REGULAR',
          tallyCashMode: 'INDIVIDUAL',
          phone: trimmedPhone,
          authorizedWhatsappPhones: [trimmedPhone],
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const deviceId = input.deviceId?.trim() || `dev_${randomUUID()}`;
    const resolvedShop = shop;
    const resolvedUser = user;

    const device = await this.repo.withShopTransaction(resolvedShop.id, async (tx) => {
      await tx.upsertUserShop({
        userId: resolvedUser.id,
        shopId: resolvedShop.id,
        role,
        createdAt: now,
      });

      // Enforce strictly 1 active PRIMARY_COUNTER write device per shop;
      // re-binding cleanly rotates any previously active primary device.
      if (role === 'PRIMARY_COUNTER') {
        await tx.deactivatePrimaryDevices(resolvedShop.id, deviceId);
      }

      const existingDevice = await tx.getDevice(resolvedShop.id, deviceId);
      const nextDevice: DeviceRecord = {
        id: existingDevice?.id ?? `drec_${randomUUID()}`,
        shopId: resolvedShop.id,
        userId: resolvedUser.id,
        deviceId,
        ...(input.deviceName?.trim()
          ? { deviceName: input.deviceName.trim() }
          : existingDevice?.deviceName
            ? { deviceName: existingDevice.deviceName }
            : {}),
        role,
        isActive: true,
        lastSeenAt: now,
        createdAt: existingDevice?.createdAt ?? now,
      };

      return tx.upsertDevice(nextDevice);
    });

    const token = this.signToken({
      userId: resolvedUser.id,
      phone: resolvedUser.phone,
      deviceId: device.deviceId,
      role,
      shopId: resolvedShop.id,
    });

    return {
      token,
      role,
      shopId: resolvedShop.id,
      deviceId: device.deviceId,
      user: resolvedUser,
      shop: resolvedShop,
      device,
    };
  }
}

function extractShopIdParam(request: FastifyRequest): string | undefined {
  const params = request.params as Record<string, unknown> | undefined;
  const raw = params?.['shopId'];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/** Our pre-handlers are async and never use Fastify's `done` callback. */
type AsyncPreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

export function createAuthMiddleware(
  authService: AuthServiceInterface,
  repo: KiranRepository,
): AuthMiddleware {
  const authenticate: AuthMiddleware['authenticate'] = async (request) => {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing Bearer authorization header');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Empty Bearer token');
    }

    const payload = authService.verifyToken(token);
    const user = await repo.getUserById(payload.userId);

    request.auth = {
      userId: payload.userId,
      phone: payload.phone,
      ...(user?.name ? { name: user.name } : {}),
      deviceId: payload.deviceId,
      role: payload.role,
      shopId: payload.shopId,
    };
  };

  const requireShopRead: AuthMiddleware['requireShopRead'] = async (request, reply) => {
    await (authenticate as unknown as AsyncPreHandler)(request, reply);
    const auth = request.auth!;
    const targetShopId = extractShopIdParam(request);

    if (targetShopId && targetShopId !== auth.shopId) {
      const membership = await repo.getUserShop(auth.userId, targetShopId);
      if (!membership) {
        throw new AppError(
          403,
          'SHOP_ACCESS_DENIED',
          `Not authorized to access shop "${targetShopId}"`,
        );
      }
    }
  };

  const requirePrimaryCounter: AuthMiddleware['requirePrimaryCounter'] = async (
    request,
    reply,
  ) => {
    await (requireShopRead as unknown as AsyncPreHandler)(request, reply);
    const auth = request.auth!;

    if (auth.role !== 'PRIMARY_COUNTER') {
      throw new AppError(
        403,
        'READ_ONLY_STAFF_FORBIDDEN',
        'Read-only staff devices are not allowed to perform write operations',
      );
    }

    const targetShopId = extractShopIdParam(request) ?? auth.shopId;
    const activePrimary = await repo.getActivePrimaryDevice(targetShopId);
    if (activePrimary && activePrimary.deviceId !== auth.deviceId) {
      throw new AppError(
        403,
        'PRIMARY_DEVICE_ROTATED',
        'This device is no longer the active primary counter device for this shop',
      );
    }

    const dev = await repo.getDevice(targetShopId, auth.deviceId);
    if (dev && !dev.isActive) {
      throw new AppError(
        403,
        'DEVICE_REVOKED',
        'This device session has been revoked; please sign in again',
      );
    }
  };

  return {
    authenticate,
    requireShopRead,
    requirePrimaryCounter,
  };
}
