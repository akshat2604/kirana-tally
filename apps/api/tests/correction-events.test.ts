// Correction-log events emitted from existing routes and services (one test per kind).
// Synthetic names only; the log is a temp directory per run.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer, type BuiltServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import type { CorrectionEvent, CorrectionKind } from '../src/services/correctionLog.js';

const SHOP = DEMO_SHOP_ID;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

let built: BuiltServer;
let app: FastifyInstance;
let logDir: string;
let token = '';

async function eventsOf(kind: CorrectionKind): Promise<CorrectionEvent[]> {
  const all = await built.ctx.correctionLog!.list(SHOP);
  return all.filter((e) => e.kind === kind);
}

async function createParty(name: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/shops/${SHOP}/parties`,
    headers: auth(token),
    payload: { name, role: 'CUSTOMER' },
  });
  expect(res.statusCode).toBe(201);
  return res.json().party.id as string;
}

async function createItem(name: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/shops/${SHOP}/items`,
    headers: auth(token),
    payload: { name, baseUnit: 'Pcs', gstSlab: 5, sellingPrice: 10 },
  });
  expect(res.statusCode).toBe(201);
  return res.json().item.id as string;
}

beforeAll(async () => {
  logDir = mkdtempSync(path.join(tmpdir(), 'kiran-correction-events-'));
  built = await buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      correctionLogEnabled: true,
      correctionLogDir: logDir,
    },
    logger: false,
  });
  app = built.app;
  const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: otp.json().devOtp,
      deviceId: 'correction-events-counter',
      role: 'PRIMARY_COUNTER',
      shopId: SHOP,
    },
  });
  expect(verify.statusCode).toBe(200);
  token = verify.json().token as string;
});

afterAll(async () => {
  await app.close();
  rmSync(logDir, { recursive: true, force: true });
});

describe('correction events from routes and services', () => {
  it('PARTY_MERGED records both parties and the kept id', async () => {
    const keep = await createParty('Synthetic Keep Customer');
    const dup = await createParty('Synthetic Duplicate Customer');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/parties/merge`,
      headers: auth(token),
      payload: { primaryId: keep, duplicateId: dup },
    });
    expect(res.statusCode).toBe(200);

    const [event] = (await eventsOf('PARTY_MERGED')).filter((e) => e.entity.id === keep);
    expect(event).toBeDefined();
    expect(event!.entity).toEqual({ type: 'party', id: keep });
    expect(event!.before).toEqual([
      { id: keep, name: 'Synthetic Keep Customer' },
      { id: dup, name: 'Synthetic Duplicate Customer' },
    ]);
    expect(event!.after).toEqual({ keptId: keep });
  });

  it('PARTY_NOT_DUPLICATE records the pair with sorted ids, from the new endpoint', async () => {
    const a = await createParty('Synthetic Pair Alpha');
    const b = await createParty('Synthetic Pair Beta');
    const [first, second] = a < b ? [a, b] : [b, a];
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/parties/not-duplicate`,
      headers: auth(token),
      payload: { partyIdA: b, partyIdB: a },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    const events = await eventsOf('PARTY_NOT_DUPLICATE');
    const mine = events.find((e) => e.entity.id === `${first}|${second}`);
    expect(mine).toBeDefined();
    expect(mine!.after).toEqual({ partyIdA: first, partyIdB: second });
  });

  it('rejects a not-duplicate pair with the same id', async () => {
    const a = await createParty('Synthetic Same Id');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/parties/not-duplicate`,
      headers: auth(token),
      payload: { partyIdA: a, partyIdB: a },
    });
    expect(res.statusCode).toBe(400);
  });

  it('PARTY_RENAMED records the old and new name on a name change only', async () => {
    const id = await createParty('Synthetic Old Name');
    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${SHOP}/parties/${id}`,
      headers: auth(token),
      payload: { phone: '9000000001' },
    });
    expect((await eventsOf('PARTY_RENAMED')).some((e) => e.entity.id === id)).toBe(false);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${SHOP}/parties/${id}`,
      headers: auth(token),
      payload: { name: 'Synthetic New Name' },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('PARTY_RENAMED')).filter((e) => e.entity.id === id);
    expect(event!.before).toBe('Synthetic Old Name');
    expect(event!.after).toBe('Synthetic New Name');
  });

  it('PARTY_ALIAS_ADDED records before and after alias lists and the alias', async () => {
    const id = await createParty('Synthetic Alias Party');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/parties/${id}/aliases`,
      headers: auth(token),
      payload: { alias: 'Synthetic Nickname' },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('PARTY_ALIAS_ADDED')).filter((e) => e.entity.id === id);
    expect(event!.before).toEqual([]);
    expect(event!.after).toEqual(['Synthetic Nickname']);
    expect(event!.context).toEqual({ alias: 'Synthetic Nickname' });
  });

  it('PARTY_CREATED_ON_PHONE records a customer the phone uploaded with a receipt', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/receipts`,
      headers: auth(token),
      payload: {
        clientEventId: 'synthetic-receipt-phone-party',
        voucherDate: '2026-12-01',
        voucherType: 'RECEIPT',
        partyId: 'party_synthetic_phone_1',
        partyName: 'Synthetic Phone Customer',
        amount: 100,
        paymentMode: 'CASH',
      },
    });
    expect(res.statusCode).toBeLessThan(300);
    const [event] = (await eventsOf('PARTY_CREATED_ON_PHONE')).filter(
      (e) => e.entity.id === 'party_synthetic_phone_1',
    );
    expect(event).toBeDefined();
    expect(event!.after).toEqual({ id: 'party_synthetic_phone_1', name: 'Synthetic Phone Customer' });
  });

  it('ITEM_CREATED_AT_COUNTER records a new item saved when a bill is finalized', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/sync/counter`,
      headers: auth(token),
      payload: {
        invoices: [
          {
            clientEventId: 'synthetic-counter-new-item',
            invoiceDate: '2026-12-01',
            lines: [
              {
                itemId: 'new_synthetic-widget-xyz',
                itemName: 'Synthetic Widget Xyz',
                qty: 1,
                unit: 'Pcs',
                rate: 10,
                isTaxInclusive: false,
                gstSlab: 5,
              },
            ],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('ITEM_CREATED_AT_COUNTER')).filter(
      (e) => e.entity.id === 'new_synthetic-widget-xyz',
    );
    expect(event).toBeDefined();
    expect(event!.after).toMatchObject({ id: 'new_synthetic-widget-xyz', name: 'Synthetic Widget Xyz' });
  });

  it('ITEM_RENAMED records the old and new name', async () => {
    const id = await createItem('Synthetic Item Before');
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${SHOP}/items/${id}`,
      headers: auth(token),
      payload: { name: 'Synthetic Item After' },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('ITEM_RENAMED')).filter((e) => e.entity.id === id);
    expect(event!.before).toBe('Synthetic Item Before');
    expect(event!.after).toBe('Synthetic Item After');
  });

  it('ITEM_MERGED records both items and the kept id', async () => {
    const keep = await createItem('Synthetic Merge Keep');
    const dup = await createItem('Synthetic Merge Duplicate');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/items/merge`,
      headers: auth(token),
      payload: { primaryId: keep, duplicateId: dup },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('ITEM_MERGED')).filter((e) => e.entity.id === keep);
    expect(event!.before).toEqual([
      { id: keep, name: 'Synthetic Merge Keep' },
      { id: dup, name: 'Synthetic Merge Duplicate' },
    ]);
    expect(event!.after).toEqual({ keptId: keep });
  });

  it('ITEM_ALIAS_ADDED records every alias add with its source', async () => {
    const id = await createItem('Synthetic Alias Item');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${SHOP}/items/${id}/aliases`,
      headers: auth(token),
      payload: { alias: 'Synthetic Spoken Word', source: 'VERIFY' },
    });
    expect(res.statusCode).toBe(200);
    const [event] = (await eventsOf('ITEM_ALIAS_ADDED')).filter((e) => e.entity.id === id);
    expect(event!.before).toEqual([]);
    expect(event!.after).toEqual(['Synthetic Spoken Word']);
    expect(event!.context).toEqual({ alias: 'Synthetic Spoken Word', source: 'VERIFY' });
  });
});
