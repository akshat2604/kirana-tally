// Runs the real PostgresRepository against an in-process Postgres (PGlite over
// the Postgres wire protocol), so no database server is needed to test it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID, PostgresRepository } from '../src/db/index.js';

const PORT = 55_000 + Math.floor(Math.random() * 5_000);
const DATABASE_URL = `postgres://postgres@127.0.0.1:${PORT}/postgres`;
const base = `/api/shops/${DEMO_SHOP_ID}`;

let pglite: PGlite;
let socketServer: PGLiteSocketServer;
let app: FastifyInstance;
let token = '';

beforeAll(async () => {
  pglite = await PGlite.create();
  socketServer = new PGLiteSocketServer({ db: pglite, port: PORT, host: '127.0.0.1', maxConnections: 25 });
  await socketServer.start();

  // Starts against an EMPTY database: createRepository must create the tables and seed.
  ({ app } = await buildServer({
    // Port 9 (discard) is never a Tally: keeps the test independent of a running mock/real Tally.
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: DATABASE_URL, tallyUrl: 'http://127.0.0.1:9' },
    logger: false,
  }));
  await app.ready();

  const { devOtp } = (
    await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } })
  ).json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId: 'pg-counter', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
  });
  expect(verify.statusCode, verify.body).toBe(200);
  token = verify.json().token;
}, 60_000);

afterAll(async () => {
  await app?.close();
  await socketServer?.stop();
  await pglite?.close();
});

const auth = () => ({ authorization: `Bearer ${token}` });

describe('Postgres mode', () => {
  it('creates the schema and seeds the demo shop on an empty database', async () => {
    const shop = await app.inject({ method: 'GET', url: base, headers: auth() });
    expect(shop.statusCode, shop.body).toBe(200);
    expect(shop.json().shop.id).toBe(DEMO_SHOP_ID);
    const items = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth() });
    expect(items.json().items.length).toBeGreaterThan(0);
  });

  it('re-running migrations on an existing database is a no-op', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    await expect(repo.migrate()).resolves.toBeUndefined();
    expect(await repo.getShop(DEMO_SHOP_ID)).not.toBeNull();
    await repo.close();
  });

  it("never lets one shop overwrite another shop's customer with the same id", async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    const shop = (await repo.getShop(DEMO_SHOP_ID))!;
    await repo.createShop({ ...shop, id: 'shop-other', phone: '+919000000001' });
    const party = {
      id: 'party_clash',
      shopId: DEMO_SHOP_ID,
      name: 'Asha',
      tallyName: 'Asha',
      role: 'CUSTOMER' as const,
      aliases: [],
      openingBalance: 0,
    };
    await repo.upsertParty(party);
    await repo.upsertParty({ ...party, shopId: 'shop-other', name: 'Intruder' });
    expect((await repo.getParty(DEMO_SHOP_ID, 'party_clash'))?.name).toBe('Asha');
    expect(await repo.getParty('shop-other', 'party_clash')).toBeNull();
    await repo.close();
  });

  it('stores and filters price observations', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString();
    const row = (id: string, observedAt: string) => ({
      id,
      shopId: DEMO_SHOP_ID,
      itemId: 'item-cheeni-loose',
      canonicalKey: 'cheeni loose sugar|kg',
      unit: 'kg',
      ratePaise: 4400,
      qtyBase: 1,
      source: 'COUNTER' as const,
      invoiceId: `inv-${id}`,
      observedAt,
    });
    expect(await repo.addPriceObservations([row('pg-po-1', now), row('pg-po-old', old)])).toBe(2);

    const recent = await repo.listPriceObservations({
      canonicalKey: 'cheeni loose sugar|kg',
      since: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(recent.map((r) => r.id)).toEqual(['pg-po-1']);
    expect(recent[0]).toMatchObject({ ratePaise: 4400, source: 'COUNTER', unit: 'kg' });
    await repo.close();
  });

  it('bills at the counter with sequential numbers and idempotent sync', async () => {
    const items = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth() })).json()
      .items as Array<{ id: string; name: string; sellingPrice: number; baseUnit: string; gstSlab: number; isTaxInclusive?: boolean }>;
    const item = items[0]!;
    const makeInvoice = (clientEventId: string) => ({
      clientEventId,
      invoiceDate: '2026-11-29',
      paymentMode: 'CASH',
      lines: [
        {
          itemId: item.id,
          itemName: item.name,
          qty: 2,
          unit: item.baseUnit,
          rate: item.sellingPrice,
          isTaxInclusive: item.isTaxInclusive ?? true,
          gstSlab: item.gstSlab,
        },
      ],
    });
    const a = makeInvoice('22222222-2222-4222-8222-222222222222');
    const b = makeInvoice('33333333-3333-4333-8333-333333333333');

    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: { invoices: [a, b] },
    });
    expect(res.statusCode, res.body).toBe(200);
    const [n1, n2] = res.json().results.map((r: { invoice: { invoiceNumber: string } }) => r.invoice.invoiceNumber);
    expect(n1).toMatch(/C-0001$/);
    expect(n2).toMatch(/C-0002$/);

    const again = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: { invoices: [a] },
    });
    expect(again.json().duplicateCount).toBe(1);

    const outbox = await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth() });
    expect(outbox.statusCode, outbox.body).toBe(200);
  });

  it('stores knowledge-base voucher lines idempotently and rebuilds the shop knowledge', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    const day = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const line = {
      shopId: DEMO_SHOP_ID,
      voucherGuid: 'pg-kb-1',
      lineIndex: 0,
      voucherDate: day,
      voucherNumber: 'PG-1',
      partyName: 'Walk-in',
      stockItemName: 'Parle-G Biscuit 100g',
      qty: 2,
      unit: 'Pkt',
      taxablePaise: 1000,
      gstSlab: 5,
    };
    expect(await repo.upsertTallyVoucherLines(DEMO_SHOP_ID, [line])).toBe(1);
    expect(await repo.upsertTallyVoucherLines(DEMO_SHOP_ID, [{ ...line, qty: 4, taxablePaise: 2000 }])).toBe(1);
    const stored = (await repo.listTallyVoucherLines(DEMO_SHOP_ID)).filter((l) => l.voucherGuid === 'pg-kb-1');
    expect(stored).toEqual([expect.objectContaining({ qty: 4, taxablePaise: 2000, gstSlab: 5 })]);
    await repo.close();

    // Tally is not running in this test (default URL), so the refresh rebuilds from stored lines only.
    const refresh = await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth() });
    expect(refresh.statusCode, refresh.body).toBe(200);
    expect(refresh.json().tally.status).toBe('SKIPPED');
    const items = await app.inject({ method: 'GET', url: `${base}/knowledge/items`, headers: auth() });
    expect(items.statusCode, items.body).toBe(200);
    const parle = items.json().items.find((r: { itemName: string }) => r.itemName === 'Parle-G Biscuit 100g');
    expect(parle).toMatchObject({ tallyBillCount: 1, kiranBillCount: 0, usualGstSlab: 5 });
  });

  it('round-trips the pakka classification fields of shop knowledge', async () => {
    type ShopRow = Parameters<PostgresRepository['replaceShopKnowledge']>[1][number];
    const repo = new PostgresRepository(DATABASE_URL);
    const now = new Date().toISOString();
    const base = {
      shopId: DEMO_SHOP_ID,
      canonicalKey: 'pakka-roundtrip|pc',
      itemName: 'Pakka roundtrip',
      baseUnit: 'Pcs',
      tallyBillCount: 3,
      kiranBillCount: 2,
      confidence: 'MEDIUM',
      updatedAt: now,
    };
    const withFields = {
      ...base,
      itemKey: 'pakka-roundtrip-set',
      kiranPakkaBillCount: 2,
      pakkaCategory: 'PAKKA',
      pakkaSetByKnowledge: true,
    } as unknown as ShopRow;
    const withoutFields = {
      ...base,
      itemKey: 'pakka-roundtrip-unset',
      canonicalKey: 'pakka-roundtrip-unset|pc',
    } as unknown as ShopRow;
    await repo.replaceShopKnowledge(DEMO_SHOP_ID, [withFields, withoutFields]);
    const rows = await repo.listShopKnowledge(DEMO_SHOP_ID);
    const set = rows.find((r) => r.itemKey === 'pakka-roundtrip-set');
    const unset = rows.find((r) => r.itemKey === 'pakka-roundtrip-unset');
    expect(set).toMatchObject({ kiranPakkaBillCount: 2, pakkaCategory: 'PAKKA', pakkaSetByKnowledge: true });
    expect(unset).toBeDefined();
    expect(unset).not.toHaveProperty('kiranPakkaBillCount');
    expect(unset).not.toHaveProperty('pakkaCategory');
    expect(unset).not.toHaveProperty('pakkaSetByKnowledge');
    await repo.close();
  });

  it('replaces knowledge atomically: a failed insert leaves the old rows in place', async () => {
    type ShopRow = Parameters<PostgresRepository['replaceShopKnowledge']>[1][number];
    type GlobalRow = Parameters<PostgresRepository['replaceGlobalKnowledge']>[0][number];
    const repo = new PostgresRepository(DATABASE_URL);
    const now = new Date().toISOString();
    const shopRow = (itemKey: string): ShopRow => ({
      shopId: DEMO_SHOP_ID,
      itemKey,
      canonicalKey: `${itemKey}|pc`,
      itemName: itemKey,
      baseUnit: 'Pcs',
      tallyBillCount: 1,
      kiranBillCount: 0,
      confidence: 'HIGH',
      updatedAt: now,
    }) as unknown as ShopRow;
    const globalRow = (canonicalKey: string): GlobalRow =>
      ({
        canonicalKey,
        itemName: canonicalKey,
        baseUnit: 'Pcs',
        shopCount: 3,
        sampleCount: 3,
        confidence: 'HIGH',
        updatedAt: now,
      }) as unknown as GlobalRow;

    // Success: the replace swaps the whole set.
    await repo.replaceShopKnowledge(DEMO_SHOP_ID, [shopRow('atomic-old-1'), shopRow('atomic-old-2')]);
    await repo.replaceShopKnowledge(DEMO_SHOP_ID, [shopRow('atomic-new-1')]);
    expect((await repo.listShopKnowledge(DEMO_SHOP_ID)).map((r) => r.itemKey)).toEqual(['atomic-new-1']);

    await repo.replaceGlobalKnowledge([globalRow('atomic-old|pc')]);
    await repo.replaceGlobalKnowledge([globalRow('atomic-new|pc')]);
    expect((await repo.listGlobalKnowledge()).map((r) => r.canonicalKey)).toEqual(['atomic-new|pc']);

    // Failure: a NULL item_key (NOT NULL column) makes the insert throw after the delete ran.
    const bad = { ...shopRow('atomic-bad'), itemKey: null } as unknown as ShopRow;
    await expect(repo.replaceShopKnowledge(DEMO_SHOP_ID, [shopRow('atomic-x'), bad])).rejects.toThrow();
    expect((await repo.listShopKnowledge(DEMO_SHOP_ID)).map((r) => r.itemKey)).toEqual(['atomic-new-1']);

    const badGlobal = { ...globalRow('atomic-bad|pc'), canonicalKey: null } as unknown as GlobalRow;
    await expect(repo.replaceGlobalKnowledge([globalRow('atomic-y|pc'), badGlobal])).rejects.toThrow();
    expect((await repo.listGlobalKnowledge()).map((r) => r.canonicalKey)).toEqual(['atomic-new|pc']);
    await repo.close();
  });

  it('round-trips the tally profile, practice switch, party group, draft batch, voucher number and price party', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    const shop = (await repo.getShop(DEMO_SHOP_ID))!;
    const profile = {
      salesVoucherTypes: ['Sales Gst All'],
      purchaseVoucherTypes: ['Purchases Gst All'],
      salesVoucherTypeForExport: 'Sales Gst All',
      salesLedger: 'Sales GST',
      cgstLedger: 'CGST',
      sgstLedger: 'SGST',
      roundOffLedger: 'Round Off',
      cashLedger: 'Cash',
      genericCreditLedger: 'DEBTORS',
    };
    await repo.createShop({
      ...shop,
      id: 'shop-tally-profile',
      phone: '+919000000002',
      tallyProfile: profile,
      tallySendEnabled: false,
    });
    const savedShop = await repo.getShop('shop-tally-profile');
    expect(savedShop).toMatchObject({ tallyProfile: profile, tallySendEnabled: false });

    await repo.upsertParty({
      id: 'party_grouped',
      shopId: 'shop-tally-profile',
      name: 'Dhariawad Trader',
      tallyName: 'Dhariawad Trader',
      role: 'CUSTOMER',
      group: 'Sundry Debtors Dhariawad',
      aliases: [],
      openingBalance: 0,
    });
    expect((await repo.getParty('shop-tally-profile', 'party_grouped'))?.group).toBe(
      'Sundry Debtors Dhariawad',
    );

    const now = new Date().toISOString();
    await repo.upsertDraft({
      id: 'draft_batch_pg',
      shopId: 'shop-tally-profile',
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-10-01',
      paymentMode: 'CASH',
      lines: [],
      status: 'DRAFT',
      inputSource: 'PHOTO',
      batchId: 'batch_pg_1',
      capturedAt: now,
      mediaRef: 'photo_pg_1',
      createdAt: now,
      updatedAt: now,
    } as Parameters<PostgresRepository['upsertDraft']>[0]);
    expect(await repo.getDraft('shop-tally-profile', 'draft_batch_pg')).toMatchObject({
      batchId: 'batch_pg_1',
      inputSource: 'PHOTO',
      mediaRef: 'photo_pg_1',
    });

    await repo.insertInvoice({
      id: 'inv_tally_voucher_pg',
      shopId: 'shop-tally-profile',
      channel: 'COUNTER_APP',
      invoiceSeries: 'C',
      invoiceNumber: '26-27/C-9001',
      financialYear: '26-27',
      voucherType: 'SALES',
      invoiceDate: '2026-10-01',
      partyName: 'Cash',
      tallyPartyName: 'Cash',
      paymentMode: 'CASH',
      lines: [
        {
          itemId: 'item-x',
          itemName: 'Item X',
          qty: 1,
          unit: 'Pc',
          rate: 100,
          isTaxInclusive: true,
          gstSlab: 0,
          taxableValue: 100,
          cgst: 0,
          sgst: 0,
          igst: 0,
          lineTotal: 100,
        },
      ],
      gstSummary: [],
      hsnSummary: [],
      totalTaxableValue: 100,
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 0,
      roundOff: 0,
      grandTotal: 100,
      clientEventId: 'pg-tally-voucher-event',
      tallyGuid: 'pg-tally-voucher-guid',
      tallyVoucherNumber: '918',
      createdAt: now,
    } as unknown as Parameters<PostgresRepository['insertInvoice']>[0]);
    expect((await repo.getInvoice('shop-tally-profile', 'inv_tally_voucher_pg'))?.tallyVoucherNumber).toBe('918');

    await repo.addPriceObservations([
      {
        id: 'pg-po-party',
        shopId: 'shop-tally-profile',
        itemId: 'item-x',
        canonicalKey: 'item x|pc',
        unit: 'pc',
        ratePaise: 10000,
        qtyBase: 1,
        source: 'TALLY_SALE',
        invoiceId: 'inv_tally_voucher_pg',
        observedAt: now,
        partyId: 'party_grouped',
      },
    ]);
    const [po] = await repo.listPriceObservations({ shopId: 'shop-tally-profile', itemId: 'item-x' });
    expect(po).toMatchObject({ source: 'TALLY_SALE', partyId: 'party_grouped' });

    await repo.close();
  });
});

describe('Postgres membership order', () => {
  it('getUserShops returns the oldest membership first, then shopId, whatever the insert order', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const now = '2026-12-02T00:00:00.000Z';
      const shop = (id: string) => ({
        id,
        name: id,
        tallyCompanyName: id,
        stateCode: '08',
        stateName: 'Rajasthan',
        gstMode: 'REGULAR' as const,
        tallyCashMode: 'INDIVIDUAL' as const,
        phone: '+919999911199',
        authorizedWhatsappPhones: [],
        createdAt: now,
        updatedAt: now,
      });
      await repo.createShop(shop('shop-order-b'));
      await repo.createShop(shop('shop-order-a'));
      await repo.upsertUser({ id: 'user-order-pg', phone: '+919999900077', createdAt: now, updatedAt: now });
      // Inserted newer-first: the order must come from the data, not the insert order.
      await repo.upsertUserShop({ userId: 'user-order-pg', shopId: 'shop-order-b', role: 'PRIMARY_COUNTER', createdAt: '2026-12-02T00:00:02.000Z' });
      await repo.upsertUserShop({ userId: 'user-order-pg', shopId: 'shop-order-a', role: 'READ_ONLY_STAFF', createdAt: '2026-12-02T00:00:01.000Z' });
      const rows = await repo.getUserShops('user-order-pg');
      expect(rows.map((r) => r.shopId)).toEqual(['shop-order-a', 'shop-order-b']);
    } finally {
      await repo.close();
    }
  });
});

describe('Postgres login limits', () => {
  it('round-trips auth attempts and counts them inside the window', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const now = Date.now();
      const key = `admin-login:test-${now}`;
      await repo.recordAuthAttempt(key, new Date(now - 120_000).toISOString());
      await repo.recordAuthAttempt(key, new Date(now - 1_000).toISOString());
      await repo.recordAuthAttempt(key, new Date(now).toISOString());
      expect(await repo.countAuthAttempts(key, new Date(now - 60_000).toISOString())).toBe(2);
      expect(await repo.countAuthAttempts(key, new Date(now - 300_000).toISOString())).toBe(3);
      expect(await repo.countAuthAttempts(`${key}-other`, new Date(0).toISOString())).toBe(0);
    } finally {
      await repo.close();
    }
  });

  it('pruneAuthAttempts removes only attempts before the cut-off, once', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const now = Date.now();
      const key = `prune-test:${now}`;
      await repo.recordAuthAttempt(key, new Date(now - 3 * 86_400_000).toISOString());
      await repo.recordAuthAttempt(key, new Date(now - 86_400_000).toISOString());
      await repo.recordAuthAttempt(key, new Date(now).toISOString());
      const cut = new Date(now - 2 * 86_400_000).toISOString();
      expect(await repo.pruneAuthAttempts(cut)).toBeGreaterThanOrEqual(1);
      expect(await repo.countAuthAttempts(key, new Date(0).toISOString())).toBe(2);
      expect(await repo.pruneAuthAttempts(cut)).toBe(0);
    } finally {
      await repo.close();
    }
  });

  it('pruneJobs removes only DONE jobs finished before the cut-off', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const now = Date.now();
      const k = `prune-kind-${now}`;
      const at = (ms: number) => new Date(now + ms).toISOString();
      const old = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-2000) });
      const fresh = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-1000) });
      await repo.claimJobs({ workerId: 'pw', now: at(0), limit: 1000, leaseMs: 1000, ids: [old.id, fresh.id] });
      await repo.completeJob(old.id, 'pw', at(-10 * 86_400_000));
      await repo.completeJob(fresh.id, 'pw', at(0));
      await repo.pruneJobs(at(-86_400_000));
      expect(await repo.getJob(old.id)).toBeNull();
      expect(await repo.getJob(fresh.id)).not.toBeNull();
      expect(await repo.pruneJobs(at(-86_400_000))).toBe(0);
    } finally {
      await repo.close();
    }
  });

  it('an otp row inserted without failed_attempts reads back as 0 and still verifies', async () => {
    const phone = '+919999955555';
    const code = '246810';
    const now = new Date().toISOString();
    await pglite.query(
      'insert into otp_codes (id, phone, code, expires_at, created_at) values ($1, $2, $3, $4, $5)',
      ['otp_raw_row', phone, code, new Date(Date.now() + 600_000).toISOString(), now],
    );
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const latest = await repo.getLatestActiveOtp(phone);
      expect(latest?.failedAttempts).toBe(0);
      expect(await repo.incrementOtpFailedAttempts('otp_raw_row')).toBe(1);
    } finally {
      await repo.close();
    }
    const verified = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone, otp: code, deviceId: 'pg-raw-staff', role: 'READ_ONLY_STAFF', shopId: DEMO_SHOP_ID },
    });
    expect(verified.statusCode, verified.body).toBe(200);
  });

  it('parallel wrong OTP guesses on Postgres burn the code after 5 (atomic counter)', async () => {
    const { devOtp } = (
      await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } })
    ).json();
    const wrong = devOtp === '000000' ? '000001' : '000000';
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/auth/verify-otp',
          payload: { phone: DEMO_OWNER_PHONE, otp: wrong, deviceId: 'pg-counter', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
        }),
      ),
    );
    const codes = results.map((r) => r.json().code);
    expect(codes.filter((c) => c === 'INVALID_OTP')).toHaveLength(5);
    expect(codes.filter((c) => c === 'OTP_LOCKED')).toHaveLength(15);
  });
});

describe('Postgres admin members and active login codes', () => {
  it('lists members with phone and role, removes a membership once, and lists only usable codes', async () => {
    const repo = new PostgresRepository(DATABASE_URL);
    try {
      const now = Date.now();
      const phone = `+9198${String(now).slice(-8)}`;
      const user = await repo.upsertUser({
        id: `user_pg_members_${now}`,
        phone,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      });
      await repo.upsertUserShop({
        userId: user.id,
        shopId: DEMO_SHOP_ID,
        role: 'READ_ONLY_STAFF',
        createdAt: new Date(now).toISOString(),
      });
      const members = await repo.listShopMembers(DEMO_SHOP_ID);
      expect(members).toContainEqual(expect.objectContaining({ phone, role: 'READ_ONLY_STAFF', userId: user.id }));

      expect(await repo.removeUserShop(user.id, DEMO_SHOP_ID)).toBe(true);
      expect(await repo.removeUserShop(user.id, DEMO_SHOP_ID)).toBe(false);
      expect((await repo.listShopMembers(DEMO_SHOP_ID)).some((m) => m.userId === user.id)).toBe(false);

      const future = new Date(now + 600_000).toISOString();
      const past = new Date(now - 600_000).toISOString();
      const usablePhone = `+9197${String(now).slice(-8)}`;
      await repo.createOtpCode({ id: `otp_pg_usable_${now}`, phone: usablePhone, code: '101010', expiresAt: future, createdAt: new Date(now).toISOString() });
      await repo.createOtpCode({ id: `otp_pg_expired_${now}`, phone: usablePhone, code: '202020', expiresAt: past, createdAt: new Date(now).toISOString() });
      await repo.createOtpCode({ id: `otp_pg_consumed_${now}`, phone: usablePhone, code: '303030', expiresAt: future, createdAt: new Date(now).toISOString() });
      await repo.markOtpConsumed(`otp_pg_consumed_${now}`);
      const active = (await repo.listActiveOtps(new Date(now).toISOString())).filter((o) => o.phone === usablePhone);
      expect(active.map((o) => o.id)).toEqual([`otp_pg_usable_${now}`]);
    } finally {
      await repo.close();
    }
  });
});
