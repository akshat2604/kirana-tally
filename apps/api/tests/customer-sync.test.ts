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
type Party = { id: string; name: string; role: string; currentBalance: number };

const listParties = async () =>
  (await app.inject({ method: 'GET', url: `${base}/parties`, headers: auth(counterToken) })).json()
    .parties as Party[];

const sync = (invoices: unknown[]) =>
  app.inject({ method: 'POST', url: `${base}/sync/counter`, headers: auth(counterToken), payload: { invoices } });

const line = {
  itemId: 'new_test_gud',
  itemName: 'Test Gud',
  qty: 1,
  unit: 'Kg',
  rate: 100,
  isTaxInclusive: true,
  gstSlab: 0,
};

const udhaarBill = (clientEventId: string, extra: Record<string, unknown>) => ({
  clientEventId,
  invoiceDate: '2026-11-30',
  paymentMode: 'CREDIT',
  lines: [line],
  ...extra,
});

describe('customers added on the phone', () => {
  it('creates the customer from the bill, once, with the phone id', async () => {
    const bill = udhaarBill('cs-1', { partyId: 'party_phone_a', partyName: 'Mohan Lal' });
    const first = await sync([bill]);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().results[0].status).toBe('CREATED');
    expect(first.json().results[0].invoice.partyId).toBe('party_phone_a');

    const again = await sync([bill]);
    expect(again.json().results[0].status).toBe('DUPLICATE');

    const mohans = (await listParties()).filter((p) => p.name === 'Mohan Lal');
    expect(mohans).toHaveLength(1);
    expect(mohans[0]).toMatchObject({ id: 'party_phone_a', role: 'CUSTOMER', currentBalance: 100 });
  });

  it('creates the customer for a kacha-only udhaar bill', async () => {
    const res = await sync([
      udhaarBill('cs-kacha', { partyId: 'party_phone_k', partyName: 'Kacha Kishan', lines: [], kachaLines: [line] }),
    ]);
    expect(res.json().results[0].status).toBe('CREATED');
    const party = (await listParties()).find((p) => p.id === 'party_phone_k');
    expect(party?.currentBalance).toBe(100);
  });

  it('reuses the one customer with the same name instead of making a second', async () => {
    await sync([udhaarBill('cs-name-1', { partyId: 'party_phone_b', partyName: 'Geeta Devi' })]);
    const res = await sync([udhaarBill('cs-name-2', { partyId: 'party_phone_c', partyName: ' geeta devi ' })]);
    expect(res.json().results[0].invoice.partyId).toBe('party_phone_b');
    expect((await listParties()).filter((p) => p.name.toLowerCase() === 'geeta devi')).toHaveLength(1);
  });

  it('one bill that cannot be saved does not block the rest of the batch', async () => {
    const res = await sync([
      udhaarBill('cs-bad', { partyId: 'party_nobody' }),
      udhaarBill('cs-good', { partyId: 'party_phone_d', partyName: 'Hari Om' }),
    ]);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().results.map((r: { status: string }) => r.status)).toEqual(['FAILED', 'CREATED']);
    expect(res.json().results[0].error).toBe('PARTY_NOT_FOUND');
    expect(res.json()).toMatchObject({ syncedCount: 1, failedCount: 1 });
  });

  it('create-customer keeps the phone id and a retry does not duplicate', async () => {
    const create = () =>
      app.inject({
        method: 'POST',
        url: `${base}/parties`,
        headers: auth(counterToken),
        payload: { id: 'party_phone_e', name: 'Nathu Ji', role: 'CUSTOMER' },
      });
    expect((await create()).json().party.id).toBe('party_phone_e');
    expect((await create()).json().party.id).toBe('party_phone_e');
    expect((await listParties()).filter((p) => p.name === 'Nathu Ji')).toHaveLength(1);
  });

  it('rejects a customer id that is not a party id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(counterToken),
      payload: { id: 'shop-demo::x', name: 'Odd Id', role: 'CUSTOMER' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('takes a receipt for a customer the server has not seen', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/receipts`,
      headers: auth(counterToken),
      payload: {
        clientEventId: 'cs-rcpt',
        voucherDate: '2026-11-30',
        voucherType: 'RECEIPT',
        partyId: 'party_phone_f',
        partyName: 'Bhura Ram',
        amount: 50,
        paymentMode: 'CASH',
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((await listParties()).find((p) => p.id === 'party_phone_f')?.currentBalance).toBe(-50);
  });
});
