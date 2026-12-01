import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { normalizeIndianPhone } from '../db/memory-repository.js';

export { normalizeIndianPhone };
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
  type UserShopRecord,
  type VerifyOtpInput,
  type VerifyOtpResult,
} from '../types.js';

const OTP_TTL_MS = 10 * 60 * 1000;
/** A code is burnt after this many wrong guesses (the 6th guess, even if right, gets OTP_LOCKED). */
export const OTP_MAX_WRONG_GUESSES = 5;
/** Members-only: at most this many OTP requests per phone in any OTP_REQUEST_WINDOW_MS. */
export const OTP_REQUEST_MAX = 5;
export const OTP_REQUEST_WINDOW_MS = 60 * 60 * 1000;

/**
 * TEMPORARY, TO BE REMOVED (owner, 2026-12-02): a fixed login PIN accepted for every phone, in every
 * environment, that never expires and is never used up. It exists only because the hosted server
 * cannot deliver OTPs yet (no SMS / WhatsApp OTP). Anyone who knows it and a member's phone number can
 * log in, so remove it (and tests/temp-master-pin.test.ts) as soon as WhatsApp OTP is built.
 * Tracked in AGENTS.md §6 and docs/superpowers/specs/2026-12-02-hosting-basics-design.md.
 */
export const TEMP_MASTER_OTP = '120620';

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

/** Admin sessions last 12 hours (spec §4.3). */
export const ADMIN_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export interface AdminTokenPayload {
  role: 'ADMIN';
  iat: number;
  exp: number;
}

function signJwt(secret: string, payload: object): string {
  const headerPart = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadPart = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${headerPart}.${payloadPart}`;
  return `${signingInput}.${signHmacSha256(secret, signingInput)}`;
}

/** Checks the shape, the signature and that the payload is a JSON object. Does not check claims or expiry. */
function verifySignedJwt(secret: string, token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed JWT token');
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed JWT token');
  }

  const expectedSig = signHmacSha256(secret, `${headerPart}.${payloadPart}`);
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
  return parsed as Record<string, unknown>;
}

export function signAdminToken(secret: string, nowMs: number = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  return signJwt(secret, { role: 'ADMIN', iat, exp: iat + ADMIN_TOKEN_TTL_SECONDS });
}

/**
 * Verifies an admin token. A valid shop token is refused with 403 ADMIN_ONLY (it proves who
 * it is but is not an admin); anything else that is not an admin token is 401.
 */
export function verifyAdminToken(secret: string, token: string, nowMs: number = Date.now()): AdminTokenPayload {
  const parsed = verifySignedJwt(secret, token);
  if (parsed['role'] !== 'ADMIN') {
    if (parsed['role'] === 'PRIMARY_COUNTER' || parsed['role'] === 'READ_ONLY_STAFF') {
      throw new AppError(403, 'ADMIN_ONLY', 'Admin sign-in is required for this route');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Not an admin token');
  }
  if (typeof parsed['exp'] !== 'number' || parsed['exp'] <= Math.floor(nowMs / 1000)) {
    throw new AppError(401, 'TOKEN_EXPIRED', 'Admin token has expired; please sign in again');
  }
  return parsed as unknown as AdminTokenPayload;
}

/** Preflight guard for /api/admin/* routes (everything except login). */
export function createAdminGuard(secret: string) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing Bearer authorization header');
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Empty Bearer token');
    }
    verifyAdminToken(secret, token);
  };
}

export class AuthService implements AuthServiceInterface {
  constructor(
    private readonly config: AppConfig,
    private readonly repo: KiranRepository,
  ) {}

  signToken(payload: Omit<AuthTokenPayload, 'iat' | 'exp'>): string {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + this.config.jwtExpiresInSeconds;
    return signJwt(this.config.jwtSecret, { ...payload, iat, exp });
  }

  verifyToken(token: string): AuthTokenPayload {
    const parsed = verifySignedJwt(this.config.jwtSecret, token);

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

  /** The phone's shop memberships (empty for an unknown phone). */
  private async memberships(phone: string): Promise<UserShopRecord[]> {
    const user = await this.repo.getUserByPhone(phone);
    return user ? this.repo.getUserShops(user.id) : [];
  }

  /**
   * members-only gate. Throws NOT_A_MEMBER when the phone has no membership, and SHOP_ACCESS_DENIED
   * when `shopId` is not one of them. Without `shopId` the first membership is chosen.
   */
  private async chooseMembership(phone: string, shopId?: string): Promise<UserShopRecord> {
    const memberships = await this.memberships(phone);
    if (memberships.length === 0) {
      throw new AppError(
        403,
        'NOT_A_MEMBER',
        'This phone number is not registered with a shop. Ask the shop owner to add it.',
      );
    }
    if (!shopId) {
      return memberships[0]!;
    }
    const match = memberships.find((m) => m.shopId === shopId);
    if (!match) {
      throw new AppError(403, 'SHOP_ACCESS_DENIED', `Not authorized to access shop "${shopId}"`);
    }
    return match;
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

    // Counted for every phone under members-only (member or not), so the limit reveals nothing about membership.
    if (this.config.loginPolicy === 'members-only') {
      const key = `otp-request:${digits}`;
      const sinceIso = new Date(now.getTime() - OTP_REQUEST_WINDOW_MS).toISOString();
      if ((await this.repo.countAuthAttempts(key, sinceIso)) >= OTP_REQUEST_MAX) {
        throw new AppError(429, 'TOO_MANY_OTP_REQUESTS', 'Too many OTP requests for this number; try again later');
      }
      await this.repo.recordAuthAttempt(key, now.toISOString());
    }

    // members-only: a non-member gets the same response shape but no code is stored, so no login is possible.
    if (this.config.loginPolicy === 'open' || (await this.memberships(trimmedPhone)).length > 0) {
      const record: OtpCodeRecord = {
        id: `otp_${randomUUID()}`,
        phone: trimmedPhone,
        code,
        expiresAt,
        createdAt: now.toISOString(),
      };
      await this.repo.createOtpCode(record);
    }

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

    // The stored code is consumed only after the membership gate below, so a refused phone keeps its code.
    let consumeOtpId: string | undefined;
    // TEMPORARY, TO BE REMOVED: the fixed PIN skips the stored-code checks and uses nothing up.
    if (!constantTimeEquals(TEMP_MASTER_OTP, otpInput)) {
      const latest = await this.repo.getLatestActiveOtp(trimmedPhone);
      if (!latest) {
        throw new AppError(401, 'INVALID_OTP', 'No active OTP found for this phone number');
      }
      if (new Date(latest.expiresAt).getTime() <= Date.now()) {
        throw new AppError(401, 'OTP_EXPIRED', 'OTP has expired; please request a new OTP');
      }
      // Count this guess first (atomic in the repository), then compare. Parallel guesses each get a
      // distinct count, so at most OTP_MAX_WRONG_GUESSES of them can reach the comparison.
      const guessNumber = await this.repo.incrementOtpFailedAttempts(latest.id);
      if (guessNumber > OTP_MAX_WRONG_GUESSES) {
        throw new AppError(401, 'OTP_LOCKED', 'Too many wrong codes; please request a new OTP');
      }
      if (!constantTimeEquals(latest.code, otpInput)) {
        throw new AppError(401, 'INVALID_OTP', 'Incorrect OTP code');
      }
      consumeOtpId = latest.id;
    }

    // members-only: the phone must already belong to a shop before any user, shop or device is written.
    const membership =
      this.config.loginPolicy === 'members-only'
        ? await this.chooseMembership(trimmedPhone, input.shopId)
        : null;
    if (consumeOtpId) {
      await this.repo.markOtpConsumed(consumeOtpId);
    }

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

    // members-only: the membership's role is the only role (the request's role is ignored).
    const role: UserRole = membership ? membership.role : (input.role ?? 'PRIMARY_COUNTER');
    let shop: ShopRecord | null = null;

    if (membership) {
      shop = await this.repo.getShop(membership.shopId);
      if (!shop) {
        throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${membership.shopId}" not found`);
      }
    } else if (input.shopId) {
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
      // A membership already exists under members-only; leave its record (role, createdAt) untouched.
      if (!membership) {
        await tx.upsertUserShop({
          userId: resolvedUser.id,
          shopId: resolvedShop.id,
          role,
          createdAt: now,
        });
      }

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

    // Checked on every request, not only for other shops: a removed member's live token must stop working.
    const shopsToCheck = new Set([auth.shopId, targetShopId].filter((id): id is string => Boolean(id)));
    for (const shopId of shopsToCheck) {
      const membership = await repo.getUserShop(auth.userId, shopId);
      if (!membership) {
        throw new AppError(403, 'SHOP_ACCESS_DENIED', `Not authorized to access shop "${shopId}"`);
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
