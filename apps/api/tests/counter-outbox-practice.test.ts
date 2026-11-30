import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { outboxStatusForShop } from '../src/services/billing.js';

/**
 * Practice mode (tallySendEnabled not true) holds every finalized counter-path row as HELD_PRACTICE,
 * whether it comes from counter sync, draft confirm or a receipt. Only a live shop queues PENDING.
 */

const base = `/api/shops/${DEMO_SHOP_ID}`;

interface Started {
  app: FastifyInstance;
  ctx: Awaited<ReturnType<typeof buildServer>>['ctx'];
  token: string;
}

const open: FastifyInstance[] = [];

afterEach(async () => {
  while (open.length > 0) await open.pop()!.close();
});

async function start(): Promise<Started> {
  const built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  });
  open.push(built.app);
  await built.app.ready();
  const otp = await built.app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  const verify = await built.app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: (otp.json() as { devOtp: string }).devOtp,
      deviceId: 'counter-outbox-practice',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  return { app: built.app, ctx: built.ctx, token: verify.json().token as string };
}

function auth(s: Started) {
  return { authorization: `Bearer ${s.token}` };
}

async function setTallySend(s: Started, value: boolean | undefined) {
  await s.ctx.repo.updateShop(DEMO_SHOP_ID, { tallySendEnabled: value });
}

async function syncOneCounterBill(s: Started, clientEventId: string) {
  const items = (
    await s.app.inject({ method: 'GET', url: `${base}/items`, headers: auth(s) })
  ).json().items as Array<{
    id: string;
    name: string;
    sellingPrice: number;
    baseUnit: string;
    gstSlab: number;
    isTaxInclusive?: boolean;
  }>;
  const item = items[0]!;
  const res = await s.app.inject({
    method: 'POST',
    url: `${base}/sync/counter`,
    headers: auth(s),
    payload: {
      invoices: [
        {
          clientEventId,
          invoiceDate: '2026-11-29',
          paymentMode: 'CASH',
          lines: [
            {
              itemId: item.id,
              itemName: item.name,
              qty: 1,
              unit: item.baseUnit,
              rate: item.sellingPrice,
              isTaxInclusive: item.isTaxInclusive ?? true,
              gstSlab: item.gstSlab,
            },
          ],
        },
      ],
    },
  });
  expect(res.statusCode, res.body).toBe(200);
}

async function invoiceEventStatuses(s: Started): Promise<string[]> {
  const events = await s.ctx.repo.listTallySyncEvents(DEMO_SHOP_ID, { entityType: 'INVOICE' });
  return events.map((e) => e.status);
}

describe('outboxStatusForShop', () => {
  it('is PENDING only when tally sending is explicitly on', () => {
    expect(outboxStatusForShop({ tallySendEnabled: true })).toBe('PENDING');
    expect(outboxStatusForShop({ tallySendEnabled: false })).toBe('HELD_PRACTICE');
    expect(outboxStatusForShop({})).toBe('HELD_PRACTICE');
  });
});

describe('counter sync respects practice mode', () => {
  it('a counter-synced bill on a shop in practice (unset) is HELD_PRACTICE', async () => {
    const s = await start();
    await setTallySend(s, undefined);

    await syncOneCounterBill(s, '22222222-2222-4222-8222-222222222222');

    expect(await invoiceEventStatuses(s)).toEqual(['HELD_PRACTICE']);
  });

  it('a counter-synced bill on a shop with tally sending false is HELD_PRACTICE', async () => {
    const s = await start();
    await setTallySend(s, false);

    await syncOneCounterBill(s, '33333333-3333-4333-8333-333333333333');

    expect(await invoiceEventStatuses(s)).toEqual(['HELD_PRACTICE']);
  });

  it('a counter-synced bill on a live shop (tally sending true) is PENDING', async () => {
    const s = await start();
    await setTallySend(s, true);

    await syncOneCounterBill(s, '44444444-4444-4444-8444-444444444444');

    expect(await invoiceEventStatuses(s)).toEqual(['PENDING']);
  });

  it('a receipt in practice mode is HELD_PRACTICE, live is PENDING', async () => {
    const s = await start();
    const receipt = {
      voucherDate: '2026-11-29',
      voucherType: 'RECEIPT',
      partyId: 'party-ramesh-sharma',
      amount: 100,
      paymentMode: 'CASH',
    };

    await setTallySend(s, false);
    const held = await s.app.inject({
      method: 'POST',
      url: `${base}/receipts`,
      headers: auth(s),
      payload: { ...receipt, clientEventId: 'rcpt-practice-1' },
    });
    expect(held.statusCode, held.body).toBe(201);

    await setTallySend(s, true);
    const live = await s.app.inject({
      method: 'POST',
      url: `${base}/receipts`,
      headers: auth(s),
      payload: { ...receipt, clientEventId: 'rcpt-live-1' },
    });
    expect(live.statusCode, live.body).toBe(201);

    const events = await s.ctx.repo.listTallySyncEvents(DEMO_SHOP_ID, { entityType: 'RECEIPT' });
    const byId = new Map(events.map((e) => [e.entityId, e.status]));
    expect(byId.get((held.json() as { receipt: { id: string } }).receipt.id)).toBe('HELD_PRACTICE');
    expect(byId.get((live.json() as { receipt: { id: string } }).receipt.id)).toBe('PENDING');
  });
});
