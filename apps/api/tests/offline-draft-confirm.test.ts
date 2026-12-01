import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

// A draft approved while the phone was offline arrives as a counter bill that names it.
let app: FastifyInstance;
let token = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = () => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  }));
  await app.ready();
  const { devOtp } = (
    await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } })
  ).json();
  token = (
    await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId: 'c1', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
    })
  ).json().token;
});

afterAll(async () => {
  await app.close();
});

describe('counter sync of a draft approved offline', () => {
  it('closes the draft and does not take its stock a second time', async () => {
    const item = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth() })).json().items[0];
    const stockNow = async () =>
      (await app.inject({ method: 'GET', url: `${base}/items/${item.id}`, headers: auth() })).json().item
        .currentStock as number;
    const line = {
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName,
      qty: 2,
      unit: item.baseUnit,
      rate: 10,
      isTaxInclusive: true,
      gstSlab: item.gstSlab,
    };
    const before = await stockNow();
    const draft = (
      await app.inject({
        method: 'POST',
        url: `${base}/drafts`,
        headers: auth(),
        payload: {
          channel: 'COUNTER_APP',
          documentKind: 'KACHA_SLIP',
          deductStockOnKacha: true,
          status: 'READY',
          lines: [line],
        },
      })
    ).json().draft;

    const synced = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: {
        invoices: [
          { clientEventId: 'offline-confirm-1', invoiceDate: '2026-12-01', draftId: draft.id, lines: [line] },
        ],
      },
    });

    expect(synced.json().results[0].status, synced.body).toBe('CREATED');
    const after = (
      await app.inject({ method: 'GET', url: `${base}/drafts/${draft.id}`, headers: auth() })
    ).json().draft;
    expect(after.status).toBe('FINALIZED');
    expect(after.finalizedInvoiceId).toBe(synced.json().results[0].invoice.id);
    expect(await stockNow()).toBe(before - 2);

    const again = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${draft.id}/confirm`,
      headers: auth(),
      payload: {},
    });
    expect(again.statusCode).toBe(409);
  });

  it('takes the stock of the bill, not the slip, when the cart was edited before billing', async () => {
    const item = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth() })).json().items[1];
    const stockNow = async () =>
      (await app.inject({ method: 'GET', url: `${base}/items/${item.id}`, headers: auth() })).json().item
        .currentStock as number;
    const line = {
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName,
      qty: 2,
      unit: item.baseUnit,
      rate: 10,
      isTaxInclusive: true,
      gstSlab: item.gstSlab,
    };
    const before = await stockNow();
    const draft = (
      await app.inject({
        method: 'POST',
        url: `${base}/drafts`,
        headers: auth(),
        payload: { channel: 'COUNTER_APP', documentKind: 'KACHA_SLIP', deductStockOnKacha: true, lines: [line] },
      })
    ).json().draft;

    const synced = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: {
        invoices: [
          {
            clientEventId: 'cart-bill-1',
            invoiceDate: '2026-12-01',
            draftId: draft.id,
            lines: [{ ...line, qty: 5 }],
          },
        ],
      },
    });

    expect(synced.json().results[0].status, synced.body).toBe('CREATED');
    expect(await stockNow()).toBe(before - 5);
  });
});
