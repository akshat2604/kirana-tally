import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { TallyService } from '../src/services/tally.js';

/**
 * A draft whose lines are split between the GST invoice (pakka) and a kacha slip (not on the bill).
 * Kacha lines deduct stock and record udhaar, but never get an invoice number or a Tally outbox row.
 */

const base = `/api/shops/${DEMO_SHOP_ID}`;

interface Started {
  app: FastifyInstance;
  ctx: Awaited<ReturnType<typeof buildServer>>['ctx'];
  token: string;
}

interface SeedItem {
  id: string;
  name: string;
  baseUnit: string;
  sellingPrice: number;
  gstSlab: number;
  isTaxInclusive?: boolean;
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
      deviceId: 'draft-kacha-split',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  return { app: built.app, ctx: built.ctx, token: verify.json().token as string };
}

function auth(s: Started) {
  return { authorization: `Bearer ${s.token}` };
}

async function items(s: Started): Promise<SeedItem[]> {
  const res = await s.app.inject({ method: 'GET', url: `${base}/items`, headers: auth(s) });
  return res.json().items as SeedItem[];
}

function lineFor(item: SeedItem, extra: { onPakkaBill?: boolean } = {}) {
  return {
    itemId: item.id,
    itemName: item.name,
    qty: 1,
    unit: item.baseUnit,
    rate: item.sellingPrice,
    isTaxInclusive: item.isTaxInclusive ?? true,
    gstSlab: item.gstSlab,
    ...extra,
  };
}

async function draftWith(
  s: Started,
  lines: ReturnType<typeof lineFor>[],
  extra: { paymentMode?: 'CASH' | 'CREDIT'; partyId?: string } = {},
): Promise<string> {
  const res = await s.app.inject({
    method: 'POST',
    url: `${base}/drafts`,
    headers: auth(s),
    payload: {
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-11-30',
      paymentMode: extra.paymentMode ?? 'CASH',
      ...(extra.partyId ? { partyId: extra.partyId } : {}),
      lines,
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json().draft as { id: string }).id;
}

async function confirm(s: Started, draftId: string, payload: Record<string, unknown> = {}) {
  const res = await s.app.inject({
    method: 'POST',
    url: `${base}/drafts/${draftId}/confirm`,
    headers: auth(s),
    payload,
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as {
    invoice?: { id: string; invoiceNumber: string; lines: unknown[] };
    kachaSlipId?: string;
    alreadyFinalized: boolean;
    draft: { status: string };
  };
}

describe('draft confirm splits pakka and kacha lines', () => {
  it('mixed draft: pakka line to the invoice, kacha line to a held kacha slip', async () => {
    const s = await start();
    // Practice mode: the bill is kept as HELD_PRACTICE, never sent to Tally.
    await s.ctx.repo.updateShop(DEMO_SHOP_ID, { tallySendEnabled: false });
    const [pakka, kacha] = await items(s);
    const draftId = await draftWith(s, [lineFor(pakka!), lineFor(kacha!, { onPakkaBill: false })]);

    const result = await confirm(s, draftId);

    expect(result.invoice?.lines).toHaveLength(1);
    expect(result.kachaSlipId).toEqual(expect.any(String));
    expect(result.draft.status).toBe('FINALIZED');

    const invoiceEvents = await s.ctx.repo.listTallySyncEvents(DEMO_SHOP_ID, { entityType: 'INVOICE' });
    const mine = invoiceEvents.filter((e) => e.entityId === result.invoice!.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.status).toBe('HELD_PRACTICE');
    expect(invoiceEvents).toHaveLength(1);

    const kachaStock = (await s.ctx.repo.listStockLedgerEntries(DEMO_SHOP_ID, kacha!.id)).filter(
      (e) => e.sourceId === result.kachaSlipId,
    );
    expect(kachaStock).toHaveLength(1);
    expect(kachaStock[0]!.qtyDelta).toBeLessThan(0);
  });

  it('all-kacha draft: no invoice, no sequence advance, no outbox row, stock deducted', async () => {
    const s = await start();
    const [, kacha] = await items(s);
    const draftId = await draftWith(s, [lineFor(kacha!, { onPakkaBill: false })]);

    const result = await confirm(s, draftId, { clientEventId: 'kacha-only-1' });

    expect(result.invoice).toBeUndefined();
    expect(result.kachaSlipId).toEqual(expect.any(String));
    expect(result.draft.status).toBe('FINALIZED');

    const invoiceEvents = await s.ctx.repo.listTallySyncEvents(DEMO_SHOP_ID, { entityType: 'INVOICE' });
    expect(invoiceEvents).toHaveLength(0);

    const kachaStock = (await s.ctx.repo.listStockLedgerEntries(DEMO_SHOP_ID, kacha!.id)).filter(
      (e) => e.sourceId === result.kachaSlipId,
    );
    expect(kachaStock).toHaveLength(1);

    // The next pakka bill still gets the first counter number.
    const [pakka] = await items(s);
    const nextId = await draftWith(s, [lineFor(pakka!)]);
    const next = await confirm(s, nextId);
    expect(next.invoice?.invoiceNumber).toMatch(/\/C-0001$/);
  });

  it('all-kacha retry with the same clientEventId is recognised, not a conflict', async () => {
    const s = await start();
    const [, kacha] = await items(s);
    const draftId = await draftWith(s, [lineFor(kacha!, { onPakkaBill: false })]);

    await confirm(s, draftId, { clientEventId: 'kacha-retry-1' });
    const retry = await confirm(s, draftId, { clientEventId: 'kacha-retry-1' });

    expect(retry.alreadyFinalized).toBe(true);
    expect(retry.invoice).toBeUndefined();
    const kachaStock = await s.ctx.repo.listStockLedgerEntries(DEMO_SHOP_ID, kacha!.id);
    expect(kachaStock.filter((e) => e.clientEventId === 'kacha:kacha-retry-1')).toHaveLength(1);
  });

  it('an item defaulted to not-on-pakka-bill splits without a line flag', async () => {
    const s = await start();
    const [pakka, kacha] = await items(s);
    await s.app.inject({
      method: 'PATCH',
      url: `${base}/items/${kacha!.id}`,
      headers: auth(s),
      payload: { onPakkaBillByDefault: false },
    });
    const draftId = await draftWith(s, [lineFor(pakka!), lineFor(kacha!)]);

    const result = await confirm(s, draftId);

    expect(result.invoice?.lines).toHaveLength(1);
    expect(result.kachaSlipId).toEqual(expect.any(String));
  });

  it('shop with tally sending on: the invoice outbox row is PENDING', async () => {
    const s = await start();
    await s.ctx.repo.updateShop(DEMO_SHOP_ID, { tallySendEnabled: true });
    const [pakka] = await items(s);
    const draftId = await draftWith(s, [lineFor(pakka!)]);

    const result = await confirm(s, draftId);

    const events = await s.ctx.repo.listTallySyncEvents(DEMO_SHOP_ID, { entityType: 'INVOICE' });
    expect(events.find((e) => e.entityId === result.invoice!.id)?.status).toBe('PENDING');
  });

  it('tally export with only a held row exports no vouchers', async () => {
    const s = await start();
    await s.ctx.repo.updateShop(DEMO_SHOP_ID, { tallySendEnabled: false });
    const [pakka] = await items(s);
    const draftId = await draftWith(s, [lineFor(pakka!)]);
    await confirm(s, draftId);

    const exported = await new TallyService(s.ctx.repo).exportVouchersXml(DEMO_SHOP_ID, {
      pendingOnly: true,
      markExported: false,
    });

    expect(exported.invoiceCount).toBe(0);
    expect(exported.markedOutboxEventIds).toHaveLength(0);
  });

  it('CREDIT draft: udhaar still posts for the kacha part', async () => {
    const s = await start();
    const [pakka, kacha] = await items(s);
    const partiesRes = await s.app.inject({ method: 'GET', url: `${base}/parties`, headers: auth(s) });
    const partyId = (partiesRes.json().parties as Array<{ id: string }>)[0]!.id;
    const draftId = await draftWith(s, [lineFor(pakka!), lineFor(kacha!, { onPakkaBill: false })], {
      paymentMode: 'CREDIT',
      partyId,
    });

    const result = await confirm(s, draftId);

    const ledger = await s.ctx.repo.listPartyLedgerEntries(DEMO_SHOP_ID, partyId);
    const kachaEntries = ledger.filter((e) => e.sourceId === result.kachaSlipId);
    expect(kachaEntries).toHaveLength(1);
    expect(kachaEntries[0]!.amountDelta).toBe(kacha!.sellingPrice);
  });
});
