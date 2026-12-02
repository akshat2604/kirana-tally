import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import type { KiranRepository } from '../src/db/repository.js';
import type { ShopRecord, UserRole } from '../src/types.js';

const PIN = '654321';
const STRANGER_PHONE = '+919999900001';
const STAFF_PHONE = '+919999900002';

async function createShopDirectly(repo: KiranRepository, id: string): Promise<ShopRecord> {
  const now = new Date().toISOString();
  return repo.createShop({
    id,
    name: `Shop ${id}`,
    tallyCompanyName: `Shop ${id}`,
    stateCode: '08',
    stateName: 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'INDIVIDUAL',
    phone: '+919999911111',
    authorizedWhatsappPhones: [],
    createdAt: now,
    updatedAt: now,
  });
}

async function addMember(
  repo: KiranRepository,
  shopId: string,
  phone: string,
  role: UserRole,
): Promise<void> {
  const now = new Date().toISOString();
  const user = (await repo.getUserByPhone(phone)) ?? {
    id: `user-${phone}`,
    phone,
    createdAt: now,
    updatedAt: now,
  };
  await repo.upsertUser(user);
  await repo.upsertUserShop({ userId: user.id, shopId, role, createdAt: now });
}

async function startServer(loginPolicy: 'open' | 'members-only') {
  return buildServer({
    config: { nodeEnv: 'test', loginPolicy, seedDemoShop: true, databaseUrl: undefined, tempMasterOtp: PIN },
    logger: false,
  });
}

describe('members-only login policy', () => {
  let app: FastifyInstance;
  let repo: KiranRepository;

  beforeAll(async () => {
    const built = await startServer('members-only');
    app = built.app;
    repo = built.ctx.repo;
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const verify = (payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/auth/verify-otp', payload });

  it('refuses a non-member, even with the fixed PIN, and creates no shop, user or device', async () => {
    const shopsBefore = (await repo.listShops()).length;
    const res = await verify({ phone: STRANGER_PHONE, otp: PIN, deviceId: 'stranger-dev' });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('NOT_A_MEMBER');
    expect((await repo.listShops()).length).toBe(shopsBefore);
    expect(await repo.getUserByPhone(STRANGER_PHONE)).toBeNull();
    expect(await repo.getDevice(DEMO_SHOP_ID, 'stranger-dev')).toBeNull();
  });

  it('request-otp for a non-member looks the same but stores no code', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/request-otp',
      payload: { phone: STRANGER_PHONE },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(await repo.getLatestActiveOtp(STRANGER_PHONE)).toBeNull();
  });

  it('refuses a shopId the member does not belong to', async () => {
    const other = await createShopDirectly(repo, 'shop-other-a');
    const res = await verify({ phone: DEMO_OWNER_PHONE, otp: PIN, shopId: other.id });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('SHOP_ACCESS_DENIED');
  });

  it('takes the role from the membership, not the request', async () => {
    await addMember(repo, DEMO_SHOP_ID, STAFF_PHONE, 'READ_ONLY_STAFF');
    const res = await verify({
      phone: STAFF_PHONE,
      otp: PIN,
      deviceId: 'staff-dev',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().role).toBe('READ_ONLY_STAFF');
  });

  it('a phone in two shops gets its first membership when no shopId is given', async () => {
    const other = await createShopDirectly(repo, 'shop-other-b');
    await addMember(repo, other.id, DEMO_OWNER_PHONE, 'READ_ONLY_STAFF');
    const res = await verify({ phone: DEMO_OWNER_PHONE, otp: PIN, deviceId: 'owner-dev' });
    expect(res.statusCode).toBe(200);
    expect(res.json().shopId).toBe(DEMO_SHOP_ID);
  });
});

describe('membership order', () => {
  it('"first" membership is the oldest, then shopId, whatever the insertion order', async () => {
    const { app, ctx } = await startServer('members-only');
    await app.ready();
    try {
      const older = await createShopDirectly(ctx.repo, 'shop-zz-older');
      // Inserted after the seeded demo membership, but created earlier.
      await ctx.repo.upsertUserShop({
        userId: 'user-demo-owner',
        shopId: older.id,
        role: 'PRIMARY_COUNTER',
        createdAt: '2000-01-01T00:00:00.000Z',
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-otp',
        payload: { phone: DEMO_OWNER_PHONE, otp: PIN, deviceId: 'order-dev' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().shopId).toBe(older.id);
    } finally {
      await app.close();
    }
  });
});

describe('open login policy', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const built = await startServer('open');
    app = built.app;
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("keeps today's behaviour: a new phone with the PIN gets a shop", async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone: STRANGER_PHONE, otp: PIN, deviceId: 'open-dev' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().shopId).toBeTruthy();
  });
});

describe('loginPolicy default', () => {
  it('production defaults to members-only, development and test to open', () => {
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x' }).loginPolicy).toBe('members-only');
    expect(loadConfig({ NODE_ENV: 'development' }).loginPolicy).toBe('open');
    expect(loadConfig({ NODE_ENV: 'test' }).loginPolicy).toBe('open');
  });

  it('LOGIN_POLICY overrides the default, and an invalid value falls back to the default', () => {
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x', LOGIN_POLICY: 'open' }).loginPolicy).toBe('open');
    expect(loadConfig({ NODE_ENV: 'development', LOGIN_POLICY: 'members-only' }).loginPolicy).toBe(
      'members-only',
    );
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x', LOGIN_POLICY: 'banana' }).loginPolicy).toBe(
      'members-only',
    );
  });
});
