import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

// A cleaned display name must never reach Tally: bills always post the Tally names.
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

describe('Tally names on bills after display-name cleaning', () => {
  it('posts the item and party Tally names even when the phone sends the display name', async () => {
    const item = await app.inject({
      method: 'POST',
      url: `${base}/items`,
      headers: auth(),
      payload: {
        name: 'TEST TEA 200GM',
        tallyName: 'TEST TEA 200GM.',
        baseUnit: 'Pcs',
        sellingPrice: 50,
        gstSlab: 5,
        isTaxInclusive: true,
      },
    });
    expect(item.statusCode, item.body).toBeLessThan(300);
    const itemId = item.json().item.id as string;

    const party = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(),
      payload: { name: 'Test Ram Ji', tallyName: 'X..Test Ram Ji' },
    });
    expect(party.statusCode, party.body).toBeLessThan(300);
    const partyId = party.json().party.id as string;

    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: {
        invoices: [
          {
            clientEventId: '22222222-2222-4222-8222-222222222222',
            invoiceDate: '2026-12-01',
            paymentMode: 'CREDIT',
            partyId,
            lines: [
              {
                itemId,
                itemName: 'TEST TEA 200GM',
                // What the phone sends when a line had no Tally name: the display name.
                tallyItemName: 'TEST TEA 200GM',
                qty: 1,
                unit: 'Pcs',
                rate: 50,
                isTaxInclusive: true,
                gstSlab: 5,
              },
            ],
          },
        ],
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    const invoice = res.json().results[0].invoice;
    expect(invoice.tallyPartyName).toBe('X..Test Ram Ji');
    expect(invoice.lines[0].tallyItemName).toBe('TEST TEA 200GM.');
  });
});
