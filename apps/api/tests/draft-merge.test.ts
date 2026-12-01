import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { todayIsoDate } from '@kirana/shared';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

/**
 * Merging several open bills of one customer into one draft. The originals are cancelled (never
 * billed twice); kacha stock is kept, returned or carried so it moves exactly once.
 */

const base = `/api/shops/${DEMO_SHOP_ID}`;
const MERGED_ID = 'merge_aaaa1111_bbbb2222';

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

async function start(role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER'): Promise<Started> {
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
      deviceId: `draft-merge-${role}`,
      role,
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

async function partyIds(s: Started): Promise<string[]> {
  return (await s.ctx.repo.listParties(DEMO_SHOP_ID)).map((p) => p.id);
}

function lineFor(item: SeedItem, qty = 1) {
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

interface DraftOpts {
  lines: ReturnType<typeof lineFor>[];
  partyId?: string;
  paymentMode?: 'CASH' | 'CREDIT' | 'UPI';
  voucherType?: 'SALES' | 'PURCHASE';
  channel?: 'COUNTER_APP' | 'WHATSAPP_BOT';
  kacha?: boolean;
  deduct?: boolean;
  walkIn?: boolean;
  clarificationMeta?: Record<string, unknown>;
}

async function makeDraft(s: Started, opts: DraftOpts): Promise<string> {
  const res = await s.app.inject({
    method: 'POST',
    url: `${base}/drafts`,
    headers: auth(s),
    payload: {
      channel: opts.channel ?? 'COUNTER_APP',
      voucherType: opts.voucherType ?? 'SALES',
      invoiceDate: '2026-11-30',
      paymentMode: opts.paymentMode ?? 'CASH',
      ...(opts.partyId ? { partyId: opts.partyId } : {}),
      ...(opts.kacha ? { documentKind: 'KACHA_SLIP' } : {}),
      ...(opts.deduct !== undefined ? { deductStockOnKacha: opts.deduct } : {}),
      ...(opts.clarificationMeta ? { clarificationMeta: opts.clarificationMeta } : {}),
      lines: opts.lines,
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  const id = (res.json().draft as { id: string }).id;
  if (opts.walkIn) {
    const patch = await s.app.inject({
      method: 'PATCH',
      url: `${base}/drafts/${id}`,
      headers: auth(s),
      payload: { walkIn: true },
    });
    expect(patch.statusCode, patch.body).toBe(200);
  }
  return id;
}

function merge(s: Started, draftIds: string[], mergedDraftId = MERGED_ID) {
  return s.app.inject({
    method: 'POST',
    url: `${base}/drafts/merge`,
    headers: auth(s),
    payload: { mergedDraftId, draftIds },
  });
}

async function stored(s: Started, draftId: string) {
  const draft = await s.ctx.repo.getDraft(DEMO_SHOP_ID, draftId);
  if (!draft) throw new Error(`draft ${draftId} missing`);
  return draft;
}

/** Sum of stock deltas for one item (all ledger rows). */
async function stockSum(s: Started, itemId: string): Promise<number> {
  const rows = await s.ctx.repo.listStockLedgerEntries(DEMO_SHOP_ID, itemId);
  return Math.round(rows.reduce((n, r) => n + r.qtyDelta, 0) * 1000) / 1000;
}

async function stockRowCount(s: Started, itemId: string): Promise<number> {
  return (await s.ctx.repo.listStockLedgerEntries(DEMO_SHOP_ID, itemId)).length;
}

async function draftCount(s: Started): Promise<number> {
  return (await s.ctx.repo.listDrafts(DEMO_SHOP_ID)).length;
}

function expectRefused(res: { statusCode: number; json: () => unknown }, reason: string) {
  const body = res.json() as { code?: string; details?: { reason?: string } };
  expect(res.statusCode).toBe(409);
  expect(body.code).toBe('DRAFT_MERGE_REFUSED');
  expect(body.details?.reason).toBe(reason);
}

describe('merge open drafts into one', () => {
  it('lines are the originals oldest first; the same item twice stays two lines', async () => {
    const s = await start();
    const [a, b] = await items(s);
    const party = (await partyIds(s))[0]!;
    const first = await makeDraft(s, { lines: [lineFor(a!, 1)], partyId: party });
    const second = await makeDraft(s, { lines: [lineFor(a!, 2), lineFor(b!, 1)], partyId: party });

    const res = await merge(s, [second, first]);

    expect(res.statusCode, res.body).toBe(201);
    const merged = await stored(s, MERGED_ID);
    expect(merged.lines.map((l) => [l.itemId, l.qty])).toEqual([
      [a!.id, 1],
      [a!.id, 2],
      [b!.id, 1],
    ]);
  });

  it('keeps checks, GST approval, clarification meta and AI lines; merged is never more approved than its sources', async () => {
    const s = await start();
    const [a, b] = await items(s);
    const party = (await partyIds(s))[0]!;
    const first = await makeDraft(s, { lines: [lineFor(a!, 1)], partyId: party });
    const second = await makeDraft(s, {
      lines: [lineFor(b!, 1)],
      partyId: party,
      clarificationMeta: {
        lineClarifications: [{ lineIndex: 0, status: 'CLARIFY', rawText: 'tel', candidateItemIds: [a!.id] }],
      },
    });
    const approve = await s.app.inject({
      method: 'POST',
      url: `${base}/drafts/${first}/lines/0/approve-gst`,
      headers: auth(s),
      payload: { gstSlab: 12 },
    });
    expect(approve.statusCode, approve.body).toBe(200);
    for (const id of [first, second]) {
      const draft = await stored(s, id);
      await s.ctx.repo.withShopTransaction(DEMO_SHOP_ID, (tx) =>
        tx.upsertDraft({
          ...draft,
          aiLines: draft.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unit: l.unit, rate: l.rate, gstSlab: l.gstSlab })),
        }),
      );
    }

    const res = await merge(s, [first, second]);

    expect(res.statusCode, res.body).toBe(201);
    const merged = await stored(s, MERGED_ID);
    const mergedLines = merged.lines as { gstApproved?: boolean }[];
    expect(mergedLines[0]!.gstApproved).toBe(true);
    expect(mergedLines[1]!.gstApproved).not.toBe(true);
    expect(merged.clarificationMeta?.lineClarifications).toEqual([
      expect.objectContaining({ lineIndex: 1, status: 'CLARIFY', rawText: 'tel' }),
    ]);
    expect(merged.aiLines).toHaveLength(2);
    expect(merged.partyId).toBe(party);
  });

  it('keeps unpriced slip amounts from every original (they block the bill on the phone)', async () => {
    const s = await start();
    const [a, b] = await items(s);
    const party = (await partyIds(s))[0]!;
    const first = await makeDraft(s, { lines: [lineFor(a!, 1)], partyId: party, kacha: true });
    const second = await makeDraft(s, { lines: [lineFor(b!, 1)], partyId: party, kacha: true });
    const slip = (lineIndex: number, status: 'AUTO_RESOLVED' | 'PRICE_ONLY', amount: number) => ({
      lineIndex, rawText: `line ${lineIndex}`, amount, status, candidateItemIds: [], priceHints: [], reason: 'test',
    });
    const results = {
      [first]: [slip(0, 'AUTO_RESOLVED', 50), slip(1, 'PRICE_ONLY', 30)],
      [second]: [slip(0, 'AUTO_RESOLVED', 40), slip(1, 'PRICE_ONLY', 20)],
    };
    for (const id of [first, second]) {
      const draft = await stored(s, id);
      const lines = results[id]!;
      await s.ctx.repo.withShopTransaction(DEMO_SHOP_ID, (tx) =>
        tx.upsertDraft({
          ...draft,
          kachaBillResult: {
            instantGrandTotal: lines.reduce((n, l) => n + l.amount, 0),
            lineCount: 2, resolvedCount: 1, needsClarificationCount: 0, priceOnlyCount: 1, unknownItemCount: 0,
            isGstReady: false, lines,
          },
        } as never),
      );
    }

    const res = await merge(s, [first, second]);

    expect(res.statusCode, res.body).toBe(201);
    const result = (await stored(s, MERGED_ID)).kachaBillResult!;
    expect(result.lines.filter((l) => l.status === 'PRICE_ONLY').map((l) => l.amount)).toEqual([30, 20]);
    expect(new Set(result.lines.map((l) => l.lineIndex)).size).toBe(4);
    expect(result).toMatchObject({ lineCount: 4, priceOnlyCount: 2, instantGrandTotal: 140, isGstReady: false });
  });

  it('payment mode is shared when all originals agree, else Udhaar when any is Udhaar', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const cash1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, paymentMode: 'CASH' });
    const cash2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, paymentMode: 'CASH' });
    const credit = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, paymentMode: 'CREDIT' });

    expect((await merge(s, [cash1, cash2], 'merge_p1_p1')).statusCode).toBe(201);
    expect((await stored(s, 'merge_p1_p1')).paymentMode).toBe('CASH');

    const cash3 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, paymentMode: 'CASH' });
    const credit2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, paymentMode: 'CREDIT' });
    expect((await merge(s, [cash3, credit2], 'merge_p2_p2')).statusCode).toBe(201);
    expect(credit).toBeTruthy();
    expect((await stored(s, 'merge_p2_p2')).paymentMode).toBe('CREDIT');
  });

  it('the merged bill is dated today (IST)', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const d1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const d2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });

    expect((await merge(s, [d1, d2])).statusCode).toBe(201);

    expect((await stored(s, MERGED_ID)).invoiceDate).toBe(todayIsoDate());
  });

  it('originals are cancelled', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const d1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const d2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });

    await merge(s, [d1, d2]);

    expect((await stored(s, d1)).status).toBe('CANCELLED');
    expect((await stored(s, d2)).status).toBe('CANCELLED');
  });

  it('refuses a missing draft with nothing changed', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const d1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const before = await draftCount(s);

    expectRefused(await merge(s, [d1, 'draft_missing']), 'MISSING');

    expect((await stored(s, d1)).status).toBe('DRAFT');
    expect(await draftCount(s)).toBe(before);
    expect(await s.ctx.repo.getDraft(DEMO_SHOP_ID, MERGED_ID)).toBeNull();
  });

  it('refuses a billed draft', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const billed = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const open1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const confirm = await s.app.inject({
      method: 'POST',
      url: `${base}/drafts/${billed}/confirm`,
      headers: auth(s),
      payload: {},
    });
    expect(confirm.statusCode, confirm.body).toBe(200);

    expectRefused(await merge(s, [open1, billed]), 'BILLED');
    expect((await stored(s, open1)).status).toBe('DRAFT');
  });

  it('refuses a cancelled draft', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const gone = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const open1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    await s.app.inject({ method: 'DELETE', url: `${base}/drafts/${gone}`, headers: auth(s) });

    expectRefused(await merge(s, [open1, gone]), 'CANCELLED');
    expect((await stored(s, open1)).status).toBe('DRAFT');
  });

  it('refuses a purchase draft', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const sale = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const purchase = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, voucherType: 'PURCHASE' });

    expectRefused(await merge(s, [sale, purchase]), 'NOT_SALES');
    expect((await stored(s, sale)).status).toBe('DRAFT');
  });

  it('refuses drafts of two different customers', async () => {
    const s = await start();
    const [a] = await items(s);
    const [p1, p2] = await partyIds(s);
    const d1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: p1! });
    const d2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: p2! });

    expectRefused(await merge(s, [d1, d2]), 'CUSTOMER_MISMATCH');
    expect((await stored(s, d1)).status).toBe('DRAFT');
  });

  it('refuses drafts with no customer (a walk-in choice counts as a customer)', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const named = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const nobody = await makeDraft(s, { lines: [lineFor(a!)] });

    expectRefused(await merge(s, [named, nobody]), 'NO_CUSTOMER');

    const walkIn1 = await makeDraft(s, { lines: [lineFor(a!)], walkIn: true });
    const walkIn2 = await makeDraft(s, { lines: [lineFor(a!)], walkIn: true });
    expect((await merge(s, [walkIn1, walkIn2], 'merge_w1_w1')).statusCode).toBe(201);
    expect((await stored(s, 'merge_w1_w1')).walkIn).toBe(true);
  });

  it('refuses more than 10 and fewer than 2 drafts', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const one = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const many = Array.from({ length: 11 }, (_, i) => `draft_fake_${i}`);

    expectRefused(await merge(s, [one]), 'TOO_FEW');
    expectRefused(await merge(s, many), 'TOO_MANY');
    expectRefused(await merge(s, [one, one]), 'DUPLICATE');
    expect((await stored(s, one)).status).toBe('DRAFT');
  });

  it('refuses a draft with no lines yet (a slip still being read)', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const ready = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const empty = await makeDraft(s, { lines: [], partyId: party, kacha: true });

    expectRefused(await merge(s, [ready, empty]), 'NO_LINES');
    expect((await stored(s, ready)).status).toBe('DRAFT');
  });

  it('refuses drafts from different channels', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const counter = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const wa = await makeDraft(s, { lines: [lineFor(a!)], partyId: party, channel: 'WHATSAPP_BOT' });

    expectRefused(await merge(s, [counter, wa]), 'CHANNEL_MISMATCH');
    expect((await stored(s, counter)).status).toBe('DRAFT');
  });

  it('a read-only staff phone cannot merge', async () => {
    const owner = await start();
    const [a] = await items(owner);
    const party = (await partyIds(owner))[0]!;
    const d1 = await makeDraft(owner, { lines: [lineFor(a!)], partyId: party });
    const d2 = await makeDraft(owner, { lines: [lineFor(a!)], partyId: party });
    const staff = await start('READ_ONLY_STAFF');

    const res = await merge(staff, [d1, d2]);

    expect(res.statusCode).toBe(403);
    expect((await stored(owner, d1)).status).toBe('DRAFT');
  });

  describe('kacha stock moves exactly once', () => {
    it('all slips already took stock: the merged draft keeps it, no stock moves', async () => {
      const s = await start();
      const [a] = await items(s);
      const party = (await partyIds(s))[0]!;
      const slip1 = await makeDraft(s, { lines: [lineFor(a!, 2)], partyId: party, kacha: true, deduct: true });
      const slip2 = await makeDraft(s, { lines: [lineFor(a!, 3)], partyId: party, kacha: true, deduct: true });
      const rowsBefore = await stockRowCount(s, a!.id);
      const sumBefore = await stockSum(s, a!.id);

      expect((await merge(s, [slip1, slip2])).statusCode).toBe(201);

      expect(await stockRowCount(s, a!.id)).toBe(rowsBefore);
      expect(await stockSum(s, a!.id)).toBe(sumBefore);
      expect((await stored(s, MERGED_ID)).stockDeductedOnKacha).toBe(true);

      // Cancelling the merged draft gives the stock back once.
      const cancel = await s.app.inject({ method: 'DELETE', url: `${base}/drafts/${MERGED_ID}`, headers: auth(s) });
      expect(cancel.statusCode).toBe(200);
      expect(await stockSum(s, a!.id)).toBe(sumBefore + 5);
    });

    it('no slip took stock: nothing moves, and billing the merged draft deducts once', async () => {
      const s = await start();
      const [a] = await items(s);
      const party = (await partyIds(s))[0]!;
      const d1 = await makeDraft(s, { lines: [lineFor(a!, 2)], partyId: party });
      const d2 = await makeDraft(s, { lines: [lineFor(a!, 3)], partyId: party });
      const sumBefore = await stockSum(s, a!.id);

      expect((await merge(s, [d1, d2])).statusCode).toBe(201);
      expect(await stockSum(s, a!.id)).toBe(sumBefore);
      expect((await stored(s, MERGED_ID)).stockDeductedOnKacha).toBeFalsy();

      const confirm = await s.app.inject({
        method: 'POST',
        url: `${base}/drafts/${MERGED_ID}/confirm`,
        headers: auth(s),
        payload: {},
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      expect(await stockSum(s, a!.id)).toBe(sumBefore - 5);
    });

    it('mixed: a slip that took stock gets it back, and billing the merged draft deducts all of it once', async () => {
      const s = await start();
      const [a, b] = await items(s);
      const party = (await partyIds(s))[0]!;
      const slip = await makeDraft(s, { lines: [lineFor(a!, 2)], partyId: party, kacha: true, deduct: true });
      const plain = await makeDraft(s, { lines: [lineFor(b!, 1)], partyId: party });
      const sumA = await stockSum(s, a!.id);

      expect((await merge(s, [slip, plain])).statusCode).toBe(201);

      expect(await stockSum(s, a!.id)).toBe(sumA + 2);
      expect((await stored(s, MERGED_ID)).stockDeductedOnKacha).toBeFalsy();

      const sumAfterMerge = await stockSum(s, a!.id);
      const confirm = await s.app.inject({
        method: 'POST',
        url: `${base}/drafts/${MERGED_ID}/confirm`,
        headers: auth(s),
        payload: {},
      });
      expect(confirm.statusCode, confirm.body).toBe(200);
      expect(await stockSum(s, a!.id)).toBe(sumAfterMerge - 2);
    });
  });

  it('repeating the call with the same mergedDraftId returns the same draft and changes nothing', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const slip = await makeDraft(s, { lines: [lineFor(a!, 2)], partyId: party, kacha: true, deduct: true });
    const other = await makeDraft(s, { lines: [lineFor(a!, 1)], partyId: party });

    const first = await merge(s, [slip, other]);
    expect(first.statusCode).toBe(201);
    const sumAfterFirst = await stockSum(s, a!.id);
    const rowsAfterFirst = await stockRowCount(s, a!.id);
    const countAfterFirst = await draftCount(s);

    const again = await merge(s, [slip, other]);

    expect(again.statusCode).toBe(200);
    expect((again.json().draft as { id: string }).id).toBe(MERGED_ID);
    expect(await stockSum(s, a!.id)).toBe(sumAfterFirst);
    expect(await stockRowCount(s, a!.id)).toBe(rowsAfterFirst);
    expect(await draftCount(s)).toBe(countAfterFirst);
  });

  it('rejects a mergedDraftId that is not a phone merge id', async () => {
    const s = await start();
    const [a] = await items(s);
    const party = (await partyIds(s))[0]!;
    const d1 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });
    const d2 = await makeDraft(s, { lines: [lineFor(a!)], partyId: party });

    const res = await merge(s, [d1, d2], 'draft_not_a_merge');

    expect(res.statusCode).toBe(400);
    expect((await stored(s, d1)).status).toBe('DRAFT');
  });
});
