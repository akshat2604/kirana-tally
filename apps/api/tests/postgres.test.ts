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
  socketServer = new PGLiteSocketServer({ db: pglite, port: PORT, host: '127.0.0.1', maxConnections: 10 });
  await socketServer.start();

  // Starts against an EMPTY database: createRepository must create the tables and seed.
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: DATABASE_URL },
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
});
