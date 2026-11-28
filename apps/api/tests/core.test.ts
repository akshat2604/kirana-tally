import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

let app: FastifyInstance;
let counterToken = '';
let staffToken = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;

async function login(deviceId: string, role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF') {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  expect(otpRes.statusCode).toBe(200);
  const { devOtp } = otpRes.json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId, role, shopId: DEMO_SHOP_ID },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  }));
  await app.ready();
  counterToken = await login('counter-1', 'PRIMARY_COUNTER');
  staffToken = await login('staff-1', 'READ_ONLY_STAFF');
});

afterAll(async () => {
  await app.close();
});

describe('Kiran core API', () => {
  it('serves health without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it('rejects unauthenticated shop access with 401', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/items` });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('UNAUTHORIZED');
  });

  it('returns the shop and the seeded items/parties', async () => {
    const shop = await app.inject({ method: 'GET', url: base, headers: auth(counterToken) });
    expect(shop.statusCode).toBe(200);
    expect(shop.json().shop.id).toBe(DEMO_SHOP_ID);

    const items = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(staffToken) });
    expect(items.statusCode).toBe(200);
    expect(items.json().items.length).toBeGreaterThan(0);

    const parties = await app.inject({ method: 'GET', url: `${base}/parties`, headers: auth(staffToken) });
    expect(parties.statusCode).toBe(200);
    expect(Array.isArray(parties.json().parties)).toBe(true);
  });

  it('forbids writes from read-only staff devices', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(staffToken),
      payload: { name: 'Staff Should Not Create' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('READ_ONLY_STAFF_FORBIDDEN');
  });

  it('returns 400 for invalid bodies', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/items/merge`,
      headers: auth(counterToken),
      payload: { primaryId: '' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('rejects malformed counter invoice lines with 400, not 500', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          { clientEventId: 'x', invoiceDate: '2026-11-29', lines: [{ itemId: 'a', qty: 1 }] },
        ],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('syncs a counter invoice idempotently and lists it', async () => {
    const items = (
      await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })
    ).json().items as Array<{
      id: string;
      name: string;
      sellingPrice: number;
      baseUnit: string;
      gstSlab: number;
      isTaxInclusive?: boolean;
    }>;
    const item = items[0]!;
    const invoice = {
      clientEventId: '11111111-1111-4111-8111-111111111111',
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
    };

    const first = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: { invoices: [invoice] },
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().syncedCount).toBe(1);
    const created = first.json().results[0].invoice;
    expect(created.invoiceNumber).toMatch(/C-/);

    const again = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: { invoices: [invoice] },
    });
    expect(again.json().duplicateCount).toBe(1);
    expect(again.json().results[0].invoice.id).toBe(created.id);

    const list = await app.inject({ method: 'GET', url: `${base}/invoices`, headers: auth(staffToken) });
    expect(list.json().invoices.some((i: { id: string }) => i.id === created.id)).toBe(true);

    const pdf = await app.inject({
      method: 'GET',
      url: `${base}/invoices/${created.id}/pdf?format=a4`,
      headers: auth(staffToken),
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('exports Tally masters and vouchers XML', async () => {
    const masters = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-masters`,
      headers: auth(staffToken),
    });
    expect(masters.statusCode).toBe(200);
    expect(masters.body).toContain('<ENVELOPE>');

    const vouchers = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers`,
      headers: auth(counterToken),
    });
    expect(vouchers.statusCode).toBe(200);
    expect(vouchers.body).toContain('VOUCHER');

    const staffMark = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers?markExported=true`,
      headers: auth(staffToken),
    });
    expect(staffMark.statusCode).toBe(403);

    const outbox = await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(staffToken) });
    expect(outbox.statusCode).toBe(200);
    expect(Array.isArray(outbox.json().events)).toBe(true);
  });
});
