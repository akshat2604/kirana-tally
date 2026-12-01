import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

// A slip saved offline is uploaded later, maybe twice (lost reply): stock must move once.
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

describe('draft with a phone-made id', () => {
  it('keeps the id and a second upload returns the same draft without deducting stock again', async () => {
    const items = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth() })).json().items;
    const item = items[0];
    const stockNow = async () =>
      (await app.inject({ method: 'GET', url: `${base}/items/${item.id}`, headers: auth() })).json().item.currentStock;
    const before = await stockNow();
    const payload = {
      id: 'kacha_abc123_x9y8z7',
      channel: 'COUNTER_APP',
      documentKind: 'KACHA_SLIP',
      deductStockOnKacha: true,
      status: 'READY',
      lines: [
        {
          itemId: item.id,
          itemName: item.name,
          qty: 2,
          unit: item.baseUnit,
          rate: 10,
          isTaxInclusive: true,
          gstSlab: item.gstSlab,
        },
      ],
    };
    const post = () => app.inject({ method: 'POST', url: `${base}/drafts`, headers: auth(), payload });

    const first = await post();
    const second = await post();

    expect(first.statusCode, first.body).toBe(201);
    expect(first.json().draft.id).toBe('kacha_abc123_x9y8z7');
    expect(second.json().draft.id).toBe('kacha_abc123_x9y8z7');
    expect(second.json().draft.shortRef).toBe(first.json().draft.shortRef);
    expect(await stockNow()).toBe(before - 2);
  });
});
