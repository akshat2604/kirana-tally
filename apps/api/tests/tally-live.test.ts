import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { startMockTallyServer, type MockTallyServer } from '../src/tally/mockTallyServer.js';

let app: FastifyInstance;
let mock: MockTallyServer;
let counterToken = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

async function login(): Promise<string> {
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
      deviceId: 'tally-live-counter',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

/** A minimal Tally Import Data envelope posted straight to the mock. */
function importEnvelope(body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>',
    '<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>',
    body,
    '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>',
  ].join('');
}

function voucher(guid: string, entries: Array<[string, string]>): string {
  const ledgerEntries = entries
    .map(
      ([ledger, amount]) =>
        `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${ledger}</LEDGERNAME><AMOUNT>${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
    )
    .join('');
  return (
    `<TALLYMESSAGE><VOUCHER REMOTEID="${guid}" VCHTYPE="Receipt" ACTION="Create">` +
    `<DATE>20261129</DATE><GUID>${guid}</GUID><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>` +
    `<VOUCHERNUMBER>R-1</VOUCHERNUMBER>${ledgerEntries}</VOUCHER></TALLYMESSAGE>`
  );
}

async function postToMock(xml: string): Promise<string> {
  const res = await fetch(mock.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    body: xml,
  });
  expect(res.status).toBe(200);
  return res.text();
}

beforeAll(async () => {
  mock = await startMockTallyServer({ port: 0 });
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, tallyUrl: mock.url },
    logger: false,
  }));
  await app.ready();
  counterToken = await login();
});

afterAll(async () => {
  await app.close();
  await mock.close();
});

describe('TallyPrime live sync (mock server)', () => {
  it('reports status with the configured URL and a reachable mock', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/tally/status`, headers: auth(counterToken) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().url).toBe(mock.url);
    expect(res.json().reachable).toBe(true);
    expect(typeof res.json().pendingOutboxCount).toBe('number');
  });

  it('pushes a counter bill to the mock as a SYNCED_LIVE voucher', async () => {
    const items = (
      await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })
    ).json().items as Array<{ id: string; name: string; sellingPrice: number; baseUnit: string; gstSlab: number; isTaxInclusive?: boolean }>;
    const item = items[0]!;
    const sale = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: '22222222-2222-4222-8222-222222222222',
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
          },
        ],
      },
    });
    expect(sale.statusCode, sale.body).toBe(200);

    const pending = await app.inject({
      method: 'GET',
      url: `${base}/tally/outbox?status=PENDING`,
      headers: auth(counterToken),
    });
    expect(pending.json().events.some((e: { entityType: string }) => e.entityType === 'INVOICE')).toBe(true);

    const sync = await app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth(counterToken) });
    expect(sync.statusCode, sync.body).toBe(200);
    const body = sync.json();
    expect(body.pushed.created).toBeGreaterThan(0);
    expect(body.pushed.errors).toBe(0);
    expect(body.pushed.errorLines).toEqual([]);
    expect(body.pendingAfter).toBe(0);
    expect(body.pulled).not.toBeNull();

    const synced = await app.inject({
      method: 'GET',
      url: `${base}/tally/outbox?status=SYNCED`,
      headers: auth(counterToken),
    });
    expect(synced.json().events.some((e: { entityType: string }) => e.entityType === 'INVOICE')).toBe(true);
    expect(mock.state.vouchers.size).toBe(1);
  });

  it('a second sync creates nothing new (idempotent)', async () => {
    const sync = await app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth(counterToken) });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json().pushed.created).toBe(0);
    expect(sync.json().pushed.errors).toBe(0);
    expect(mock.state.vouchers.size).toBe(1);
  });

  it('rejects an unbalanced voucher with ERRORS 1 and a LINEERROR', async () => {
    const reply = await postToMock(
      importEnvelope(voucher('unbalanced-guid-1', [['Cash', '-100.00'], ['Sales @ 18%', '90.00']])),
    );
    expect(reply).toContain('<ERRORS>1</ERRORS>');
    expect(reply).toContain('<CREATED>0</CREATED>');
    expect(reply).toMatch(/<LINEERROR>[^<]*do not balance[^<]*<\/LINEERROR>/);
    expect(mock.state.vouchers.has('unbalanced-guid-1')).toBe(false);
  });

  it('rejects a voucher that references an unknown ledger', async () => {
    const reply = await postToMock(
      importEnvelope(voucher('ghost-ledger-guid', [['Cash', '-50.00'], ['No Such Ledger', '50.00']])),
    );
    expect(reply).toContain('<ERRORS>1</ERRORS>');
    expect(reply).toContain('does not exist');
  });

  it('importing the same voucher twice alters it instead of duplicating', async () => {
    const xml = importEnvelope(voucher('dup-guid-1', [['Cash', '-40.00'], ['Cash', '40.00']]));
    const first = await postToMock(xml);
    const second = await postToMock(xml);
    expect(first).toContain('<CREATED>1</CREATED>');
    expect(second).toContain('<CREATED>0</CREATED>');
    expect(second).toContain('<ALTERED>1</ALTERED>');
    expect(mock.state.vouchers.has('dup-guid-1')).toBe(true);
  });

  it('pulls an item created directly in the mock into Kiran', async () => {
    mock.state.upsertStockItem({
      name: 'Mock Pulled Item 250g',
      tallyName: 'Mock Pulled Item 250g',
      baseUnit: 'Pkt',
      gstSlab: 5,
      openingStock: 7,
      sellingPrice: 42,
      isTaxInclusive: true,
      aliases: ['mock pulled'],
    });

    const sync = await app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth(counterToken) });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json().pulled.itemsCreated).toBeGreaterThanOrEqual(1);

    const found = await app.inject({
      method: 'GET',
      url: `${base}/items?search=Mock%20Pulled`,
      headers: auth(counterToken),
    });
    const names = (found.json().items as Array<{ name: string }>).map((i) => i.name);
    expect(names).toContain('Mock Pulled Item 250g');
  });
});
