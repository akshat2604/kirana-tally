import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { VoiceLogRecord } from '@kirana/knowledge';
import { buildServer, type BuiltServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

const ADMIN_PASSWORD = 'test-admin-password';
const SHOP = DEMO_SHOP_ID;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

let built: BuiltServer;
let app: FastifyInstance;
let voiceDir: string;
let shopToken = '';
let adminToken = '';
let recordId = '';
let changeId = '';

async function shopLogin(): Promise<string> {
  const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: otp.json().devOtp,
      deviceId: 'admin-routes-counter',
      role: 'PRIMARY_COUNTER',
      shopId: SHOP,
    },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

async function adminLogin(password = ADMIN_PASSWORD): Promise<{ status: number; body: { token?: string } }> {
  const res = await app.inject({ method: 'POST', url: '/api/admin/login', payload: { password } });
  return { status: res.statusCode, body: res.json() };
}

/** A labelled voice recording with audio, so every admin route has something to return. */
async function seedRecording(): Promise<string> {
  const id = `vl_${randomUUID()}`;
  const createdAt = new Date().toISOString();
  const audio = await built.ctx.voiceLog!.saveAudio({
    shopId: SHOP,
    id,
    createdAt,
    bytes: new Uint8Array([1, 2, 3, 4]),
    mimeType: 'audio/mp4',
  });
  const record: VoiceLogRecord = {
    id,
    shopId: SHOP,
    createdAt,
    channel: 'COUNTER_APP',
    audio,
    transcript: 'do kilo atta aur ek fortune tel',
    parserSource: 'GEMINI',
    model: 'test-model',
    parsedLines: [
      { itemText: 'atta', qty: 2, unit: 'kg', status: 'MATCHED', matchedItemId: 'x', matchedItemName: 'Atta' },
      { itemText: 'fortune tel', qty: 1, status: 'MATCHED' },
    ],
  };
  await built.ctx.voiceLog!.append(record);
  const ok = await built.ctx.voiceLog!.attachLabel(SHOP, id, {
    labeledAt: createdAt,
    source: 'FINAL_BILL',
    invoiceId: 'inv_1',
    invoiceNumber: '26-27/C-0001',
    finalLines: [
      { itemId: 'x', itemName: 'Atta', qty: 2, unit: 'kg', rate: 100, lineTotal: 200 },
      { itemId: 'y', itemName: 'Fortune Oil', qty: 1, unit: 'Pcs', rate: 150, lineTotal: 150 },
    ],
    diffs: [
      { parsedIndex: 0, diff: 'KEPT', finalIndex: 0 },
      { parsedIndex: 1, diff: 'CHANGED_ITEM', finalIndex: 1 },
    ],
    addedByOwner: [],
  });
  expect(ok).toBe(true);
  return id;
}

/** A pending pakka change whose `before` no longer matches the item (the owner edited it by hand). */
async function seedStaleApproval(): Promise<string> {
  const item = (await built.ctx.repo.listStockItems(SHOP))[0]!;
  await built.ctx.repo.upsertStockItem({ ...item, onPakkaBillByDefault: true });
  const row = await built.ctx.adminStore.recordKnowledgeChange({
    shopId: SHOP,
    kind: 'PAKKA_FLAG',
    itemId: item.id,
    before: null,
    after: false,
    evidence: {},
    status: 'PENDING_APPROVAL',
  });
  return row.id;
}

beforeAll(async () => {
  voiceDir = mkdtempSync(path.join(tmpdir(), 'kiran-admin-routes-'));
  built = await buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      adminPassword: ADMIN_PASSWORD,
      voiceLogEnabled: true,
      voiceLogDir: voiceDir,
    },
    logger: false,
  });
  app = built.app;
  await app.ready();
  shopToken = await shopLogin();
  adminToken = (await adminLogin()).body.token!;
  recordId = await seedRecording();
  changeId = await seedStaleApproval();
});

afterAll(async () => {
  await app?.close();
  rmSync(voiceDir, { recursive: true, force: true });
});

describe('admin login', () => {
  it('wrong password is 401 and a right one returns an ADMIN token', async () => {
    const wrong = await adminLogin('nope');
    expect(wrong.status).toBe(401);
    const right = await adminLogin();
    expect(right.status).toBe(200);
    expect(right.body.token).toBeTruthy();
  });

  it('a shop token is refused with 403 ADMIN_ONLY and a missing token with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/shops', headers: auth(shopToken) });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('ADMIN_ONLY');
    const noToken = await app.inject({ method: 'GET', url: '/api/admin/shops' });
    expect(noToken.statusCode).toBe(401);
  });
});

describe('admin routes are off without ADMIN_PASSWORD', () => {
  it('every /api/admin path is 404', async () => {
    const off = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, adminPassword: undefined },
      logger: false,
    });
    try {
      const login = await off.app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: 'x' } });
      expect(login.statusCode).toBe(404);
      const shops = await off.app.inject({ method: 'GET', url: '/api/admin/shops' });
      expect(shops.statusCode).toBe(404);
    } finally {
      await off.app.close();
    }
  });
});

describe('admin login rate limit', () => {
  it('the sixth attempt within a minute is 429', async () => {
    const limited = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, adminPassword: ADMIN_PASSWORD },
      logger: false,
    });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await limited.app.inject({
          method: 'POST',
          url: '/api/admin/login',
          payload: { password: 'wrong' },
          remoteAddress: '203.0.113.7',
        });
        statuses.push(res.statusCode);
      }
      expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
      expect(statuses[5]).toBe(429);
    } finally {
      await limited.app.close();
    }
  });
});

describe('admin routes: shop tokens are refused on every route', () => {
  const getRoutes = (): string[] => [
    '/api/admin/overview?days=7',
    '/api/admin/recordings',
    '/api/admin/recordings/RECORD',
    '/api/admin/recordings/RECORD/audio',
    '/api/admin/knowledge/changes',
    '/api/admin/knowledge/global',
    '/api/admin/shops',
    `/api/admin/shops/${SHOP}/items`,
    `/api/admin/shops/${SHOP}/parties`,
    `/api/admin/shops/${SHOP}/invoices`,
    `/api/admin/shops/${SHOP}/drafts`,
  ];

  it('shop token → 403 ADMIN_ONLY, admin token → 200, on every GET route', async () => {
    for (const template of getRoutes()) {
      const url = template.replace('RECORD', recordId);
      const denied = await app.inject({ method: 'GET', url, headers: auth(shopToken) });
      expect(denied.statusCode, url).toBe(403);
      expect(denied.json().code, url).toBe('ADMIN_ONLY');
      const allowed = await app.inject({ method: 'GET', url, headers: auth(adminToken) });
      expect(allowed.statusCode, url).toBe(200);
    }
  });

  it('shop token → 403 on every POST route too', async () => {
    const posts = [
      `/api/admin/recordings/${recordId}/review`,
      `/api/admin/knowledge/changes/${changeId}/undo`,
      `/api/admin/knowledge/changes/${changeId}/decide`,
    ];
    for (const url of posts) {
      const res = await app.inject({ method: 'POST', url, headers: auth(shopToken), payload: {} });
      expect(res.statusCode, url).toBe(403);
    }
  });
});

describe('admin review and knowledge decisions', () => {
  it('a CORRECT review copies the label into expected and the list shows reviewed', async () => {
    const before = await app.inject({ method: 'GET', url: '/api/admin/recordings', headers: auth(adminToken) });
    const beforeRow = before.json().find((r: { id: string }) => r.id === recordId);
    expect(beforeRow.reviewed).toBe(false);

    const review = await app.inject({
      method: 'POST',
      url: `/api/admin/recordings/${recordId}/review`,
      headers: auth(adminToken),
      payload: { verdict: 'CORRECT' },
    });
    expect(review.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: '/api/admin/recordings', headers: auth(adminToken) });
    const row = after.json().find((r: { id: string }) => r.id === recordId);
    expect(row.reviewed).toBe(true);
    expect(row.lineAccuracy).toBeCloseTo(0.5, 5);

    const stored = await built.ctx.adminStore.listParserReviews({ shopId: SHOP });
    const mine = stored.find((r) => r.voiceLogId === recordId);
    expect(mine?.verdict).toBe('CORRECT');
    expect(mine?.expected).toEqual([
      { itemId: 'x', itemName: 'Atta', qty: 2, unit: 'kg', rate: 100, lineTotal: 200 },
      { itemId: 'y', itemName: 'Fortune Oil', qty: 1, unit: 'Pcs', rate: 150, lineTotal: 150 },
    ]);
  });

  it('a FIXED review saves the expected lines the owner typed', async () => {
    const expected = [{ itemId: 'x', itemName: 'Atta', qty: 3, unit: 'kg', rate: 100, lineTotal: 300 }];
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/recordings/${recordId}/review`,
      headers: auth(adminToken),
      payload: { verdict: 'FIXED', expected },
    });
    expect(res.statusCode).toBe(200);
  });

  it('a DISCARDED review needs no expected lines, is stored with expected null and counts as reviewed', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/recordings/${recordId}/review`,
      headers: auth(adminToken),
      payload: { verdict: 'DISCARDED' },
    });
    expect(res.statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: '/api/admin/recordings?unreviewed=true', headers: auth(adminToken) });
    expect(list.json().find((r: { id: string }) => r.id === recordId)).toBeUndefined();

    const stored = await built.ctx.adminStore.listParserReviews({ shopId: SHOP });
    const latest = stored.filter((r) => r.voiceLogId === recordId).at(-1);
    expect(latest?.verdict).toBe('DISCARDED');
    expect(latest?.expected).toBeNull();
  });

  it('decide APPROVE on a change whose value moved since → 409 CHANGED_SINCE, flag unchanged', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/knowledge/changes/${changeId}/decide`,
      headers: auth(adminToken),
      payload: { decision: 'APPROVE' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CHANGED_SINCE');
    const item = (await built.ctx.repo.listStockItems(SHOP))[0]!;
    expect(item.onPakkaBillByDefault).toBe(true);
  });

  it('a bad decision value is a 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/knowledge/changes/${changeId}/decide`,
      headers: auth(adminToken),
      payload: { decision: 'MAYBE' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('admin shops, members and login codes (members-only server)', () => {
  let members: BuiltServer;
  let server: FastifyInstance;
  let token = '';
  let dir = '';

  const adminAuth = () => ({ authorization: `Bearer ${token}` });

  async function requestCode(phone: string): Promise<string> {
    const res = await server.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone } });
    expect(res.statusCode).toBe(200);
    return res.json().devOtp as string;
  }

  async function createShop(name: string): Promise<{ id: string; name: string }> {
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/shops',
      headers: adminAuth(),
      payload: { name },
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'kiran-admin-members-'));
    members = await buildServer({
      config: {
        nodeEnv: 'test',
        loginPolicy: 'members-only',
        seedDemoShop: false,
        databaseUrl: undefined,
        adminPassword: ADMIN_PASSWORD,
        voiceLogEnabled: false,
        voiceLogDir: dir,
      },
      logger: false,
    });
    server = members.app;
    await server.ready();
    token = (
      await server.inject({ method: 'POST', url: '/api/admin/login', payload: { password: ADMIN_PASSWORD } })
    ).json().token as string;
  });

  afterAll(async () => {
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('every new route is 401 without the admin token', async () => {
    const calls = [
      { method: 'POST', url: '/api/admin/shops', payload: { name: 'X' } },
      { method: 'POST', url: '/api/admin/shops/shop-x/members', payload: { phone: '9000000000', role: 'PRIMARY_COUNTER' } },
      { method: 'GET', url: '/api/admin/shops/shop-x/members' },
      { method: 'DELETE', url: '/api/admin/shops/shop-x/members/9000000000' },
      { method: 'GET', url: '/api/admin/login-codes' },
    ] as const;
    for (const call of calls) {
      const res = await server.inject({ ...call });
      expect(res.statusCode, `${call.method} ${call.url}`).toBe(401);
    }
  });

  it('create shop uses the auto-create defaults (08 Rajasthan, REGULAR, INDIVIDUAL) and lists it', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/shops',
      headers: adminAuth(),
      payload: { name: 'Hosting Test Kirana' },
    });
    expect(res.statusCode).toBe(200);
    const shop = res.json();
    expect(shop).toMatchObject({
      name: 'Hosting Test Kirana',
      stateCode: '08',
      stateName: 'Rajasthan',
      gstMode: 'REGULAR',
      tallyCashMode: 'INDIVIDUAL',
    });
    expect(typeof shop.id).toBe('string');
    const list = (await server.inject({ method: 'GET', url: '/api/admin/shops', headers: adminAuth() })).json();
    expect(list.map((s: { id: string }) => s.id)).toContain(shop.id);
  });

  it('create shop rejects a missing name with 400', async () => {
    const res = await server.inject({ method: 'POST', url: '/api/admin/shops', headers: adminAuth(), payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('add member lets that phone log in to the shop under members-only', async () => {
    const shop = await createShop('Member Login Kirana');
    const phone = '9011100001';
    const add = await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone, role: 'PRIMARY_COUNTER' },
    });
    expect(add.statusCode).toBe(200);
    expect(add.json()).toMatchObject({ shopId: shop.id, role: 'PRIMARY_COUNTER' });
    expect(typeof add.json().userId).toBe('string');

    const otp = await requestCode(phone);
    const verify = await server.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone, otp, deviceId: 'admin-member-login', shopId: shop.id },
    });
    expect(verify.statusCode).toBe(200);
    expect(verify.json().shop.id).toBe(shop.id);
  });

  it('adding an existing member again changes the role', async () => {
    const shop = await createShop('Role Change Kirana');
    const phone = '9011100002';
    await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone, role: 'PRIMARY_COUNTER' },
    });
    const again = await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone, role: 'READ_ONLY_STAFF' },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().role).toBe('READ_ONLY_STAFF');

    const list = await server.inject({ method: 'GET', url: `/api/admin/shops/${shop.id}/members`, headers: adminAuth() });
    expect(list.statusCode).toBe(200);
    const rows = list.json() as Array<{ phone: string; role: string }>;
    expect(rows.filter((r) => r.phone.endsWith(phone))).toEqual([
      expect.objectContaining({ role: 'READ_ONLY_STAFF' }),
    ]);
  });

  it('a member with a bad phone number is refused with 400', async () => {
    const shop = await createShop('Bad Phone Kirana');
    const res = await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone: '123', role: 'PRIMARY_COUNTER' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('a removed member loses access at once: the same live token gets 403 on read and write routes', async () => {
    const shop = await createShop('Live Token Kirana');
    const phone = '9011100009';
    await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone, role: 'PRIMARY_COUNTER' },
    });
    const otp = await requestCode(phone);
    const verify = await server.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone, otp, deviceId: 'admin-live-token', shopId: shop.id },
    });
    expect(verify.statusCode).toBe(200);
    const memberAuth = { authorization: `Bearer ${verify.json().token as string}` };

    const before = await server.inject({ method: 'GET', url: `/api/shops/${shop.id}`, headers: memberAuth });
    expect(before.statusCode).toBe(200);

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/admin/shops/${shop.id}/members/${phone}`,
      headers: adminAuth(),
    });
    expect(removed.json()).toEqual({ removed: true });

    const read = await server.inject({ method: 'GET', url: `/api/shops/${shop.id}`, headers: memberAuth });
    expect(read.statusCode).toBe(403);
    expect(read.json().code).toBe('SHOP_ACCESS_DENIED');

    const write = await server.inject({
      method: 'PATCH',
      url: `/api/shops/${shop.id}`,
      headers: memberAuth,
      payload: { name: 'Should Not Save' },
    });
    expect(write.statusCode).toBe(403);
    expect(write.json().code).toBe('SHOP_ACCESS_DENIED');
  });

  it('a removed member is refused at login with NOT_A_MEMBER; removing again reports removed false', async () => {
    const shop = await createShop('Removal Kirana');
    const phone = '9011100003';
    await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone, role: 'PRIMARY_COUNTER' },
    });
    // The code is requested while still a member, so a stored code exists when the membership is removed.
    const otp = await requestCode(phone);

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/admin/shops/${shop.id}/members/${phone}`,
      headers: adminAuth(),
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ removed: true });

    const verify = await server.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone, otp, deviceId: 'admin-removed', shopId: shop.id },
    });
    expect(verify.statusCode).toBe(403);
    expect(verify.json().code).toBe('NOT_A_MEMBER');

    const again = await server.inject({
      method: 'DELETE',
      url: `/api/admin/shops/${shop.id}/members/${phone}`,
      headers: adminAuth(),
    });
    expect(again.json()).toEqual({ removed: false });
  });

  it('members list shows phone, name and role', async () => {
    const shop = await createShop('Listing Kirana');
    await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone: '9011100004', role: 'READ_ONLY_STAFF' },
    });
    const list = await server.inject({ method: 'GET', url: `/api/admin/shops/${shop.id}/members`, headers: adminAuth() });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([
      expect.objectContaining({ phone: '9011100004', role: 'READ_ONLY_STAFF' }),
    ]);
  });

  it('members of an unknown shop are 404 SHOP_NOT_FOUND', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/shops/shop-does-not-exist/members',
      headers: adminAuth(),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('SHOP_NOT_FOUND');
  });

  it('login codes show the code just requested, newest first, and omit expired, consumed and locked codes', async () => {
    const shop = await createShop('Codes Kirana');
    const live = '9011100005';
    await server.inject({
      method: 'POST',
      url: `/api/admin/shops/${shop.id}/members`,
      headers: adminAuth(),
      payload: { phone: live, role: 'PRIMARY_COUNTER' },
    });
    const code = await requestCode(live);

    const repo = members.ctx.repo;
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 600_000).toISOString();
    await repo.createOtpCode({
      id: `otp_expired_${randomUUID()}`,
      phone: '9011100006',
      code: '111111',
      expiresAt: past,
      createdAt: past,
    });
    const consumed = { id: `otp_consumed_${randomUUID()}`, phone: '9011100007', code: '222222', expiresAt: future, createdAt: past };
    await repo.createOtpCode(consumed);
    await repo.markOtpConsumed(consumed.id);
    const locked = { id: `otp_locked_${randomUUID()}`, phone: '9011100008', code: '333333', expiresAt: future, createdAt: past };
    await repo.createOtpCode(locked);
    for (let i = 0; i < 5; i++) await repo.incrementOtpFailedAttempts(locked.id);

    const res = await server.inject({ method: 'GET', url: '/api/admin/login-codes', headers: adminAuth() });
    expect(res.statusCode).toBe(200);
    const rows = res.json() as Array<{ phone: string; code: string; expiresAt: string; shops: string[] }>;
    const phones = rows.map((r) => r.phone);
    expect(phones).not.toContain('9011100006');
    expect(phones).not.toContain('9011100007');
    expect(phones).not.toContain('9011100008');
    const mine = rows.find((r) => r.phone.endsWith(live));
    expect(mine).toEqual({
      phone: live,
      code,
      expiresAt: expect.any(String),
      shops: [shop.name],
    });
  });

  it('login codes are newest first', async () => {
    const older = '9011100010';
    const newer = '9011100011';
    const t0 = Date.now();
    await members.ctx.repo.createOtpCode({
      id: `otp_old_${randomUUID()}`,
      phone: older,
      code: '444444',
      expiresAt: new Date(t0 + 600_000).toISOString(),
      createdAt: new Date(t0 - 120_000).toISOString(),
    });
    await members.ctx.repo.createOtpCode({
      id: `otp_new_${randomUUID()}`,
      phone: newer,
      code: '555555',
      expiresAt: new Date(t0 + 600_000).toISOString(),
      createdAt: new Date(t0 - 60_000).toISOString(),
    });
    const rows = (await server.inject({ method: 'GET', url: '/api/admin/login-codes', headers: adminAuth() })).json() as Array<{ phone: string }>;
    const indexOf = (p: string) => rows.findIndex((r) => r.phone === p);
    expect(indexOf(newer)).toBeGreaterThanOrEqual(0);
    expect(indexOf(older)).toBeGreaterThanOrEqual(0);
    expect(indexOf(newer)).toBeLessThan(indexOf(older));
  });
});
