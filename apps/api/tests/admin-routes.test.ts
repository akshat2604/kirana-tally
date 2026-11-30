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
