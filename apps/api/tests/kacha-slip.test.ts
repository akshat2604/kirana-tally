import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

/**
 * Kacha lines on a counter sync item: sold but not on the GST bill.
 * They must deduct stock and record udhaar, but never create a GST invoice or a Tally outbox row.
 */

let app: FastifyInstance;
let counterToken = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

async function login(deviceId: string): Promise<string> {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  const { devOtp } = otpRes.json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: devOtp,
      deviceId,
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  return verify.json().token as string;
}

interface SeedItem {
  id: string;
  name: string;
  sellingPrice: number;
  baseUnit: string;
  gstSlab: number;
  isTaxInclusive?: boolean;
  currentStock: number;
}

async function getItem(itemId: string): Promise<SeedItem> {
  const res = await app.inject({ method: 'GET', url: `${base}/items/${itemId}`, headers: auth(counterToken) });
  return res.json().item as SeedItem;
}

async function firstItem(): Promise<SeedItem> {
  const res = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) });
  return (res.json().items as SeedItem[])[0]!;
}

function lineFor(item: SeedItem, qty: number) {
  return {
    itemId: item.id,
    itemName: item.name,
    qty,
    unit: item.baseUnit,
    rate: item.sellingPrice,
    isTaxInclusive: item.isTaxInclusive ?? true,
    gstSlab: item.gstSlab,
  };
}

beforeAll(async () => {
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  }));
  await app.ready();
  counterToken = await login('counter-kacha');
});

afterAll(async () => {
  await app.close();
});

describe('kacha lines on counter sync', () => {
  it('deducts stock and writes no invoice or outbox row for an all-kacha bill', async () => {
    const item = await firstItem();
    const before = await getItem(item.id);
    const outboxBefore = (
      await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(counterToken) })
    ).json();
    const outboxCountBefore = (outboxBefore.events ?? outboxBefore.outbox ?? []).length;

    const clientEventId = '22222222-2222-4222-8222-222222222222';
    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId,
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [],
            kachaLines: [lineFor(item, 2)],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.syncedCount).toBe(1);
    expect(body.results[0].invoice).toBeUndefined();

    const after = await getItem(item.id);
    expect(after.currentStock).toBeCloseTo(before.currentStock - 2, 3);

    const outboxAfter = (
      await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(counterToken) })
    ).json();
    expect((outboxAfter.events ?? outboxAfter.outbox ?? []).length).toBe(outboxCountBefore);

    // Idempotent: the same clientEventId replayed is a DUPLICATE and does not deduct again.
    const replay = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId,
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [],
            kachaLines: [lineFor(item, 2)],
          },
        ],
      },
    });
    expect(replay.json().duplicateCount).toBe(1);
    expect((await getItem(item.id)).currentStock).toBeCloseTo(after.currentStock, 3);
  });

  it('creates a GST invoice for pakka lines and deducts kacha stock alongside it', async () => {
    const item = await firstItem();
    const other = (
      await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })
    ).json().items[1] as SeedItem;
    const beforePakka = await getItem(item.id);
    const beforeKacha = await getItem(other.id);

    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: '33333333-3333-4333-8333-333333333333',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [lineFor(item, 1)],
            kachaLines: [lineFor(other, 3)],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const result = res.json().results[0];
    expect(result.invoice.invoiceNumber).toMatch(/\/C-\d{4}$/);
    expect(result.invoice.lines).toHaveLength(1);
    expect((await getItem(item.id)).currentStock).toBeCloseTo(beforePakka.currentStock - 1, 3);
    expect((await getItem(other.id)).currentStock).toBeCloseTo(beforeKacha.currentStock - 3, 3);
  });

  it('rejects a sync item with neither pakka nor kacha lines', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [{ clientEventId: 'empty-bill', invoiceDate: '2026-11-29', lines: [] }],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('persists onPakkaBillByDefault through the item PATCH route', async () => {
    const item = await firstItem();
    const res = await app.inject({
      method: 'PATCH',
      url: `${base}/items/${item.id}`,
      headers: auth(counterToken),
      payload: { onPakkaBillByDefault: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().item.onPakkaBillByDefault).toBe(false);
  });
});
