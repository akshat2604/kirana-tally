import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BillingServiceImpl } from '../src/services/billing.js';
import { MemoryAdminStore } from '../src/db/adminStore.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { seedDemoKiranaShop, DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryCorrectionLogStore } from '../src/services/correctionLog.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';
import { diffConfirmedLines } from '../src/services/lineCorrections.js';
import type { VoiceLogRecord } from '@kirana/knowledge';
import type { AiLineSnapshot } from '@kirana/shared';

const ITEM_ID = 'item-lux-soap';
const RECORD_ID = 'vl-draft-labels-1';

let dir: string;
let repo: MemoryRepository;
let voiceLog: FileVoiceLogStore;
let correctionLog: MemoryCorrectionLogStore;
let billing: BillingServiceImpl;

/** A voice-log record as the parser first heard it: 2 units of the soap at Rs 100. */
function voiceRecord(id: string): VoiceLogRecord {
  return {
    id,
    shopId: DEMO_SHOP_ID,
    createdAt: '2026-12-01T09:00:00.000Z',
    channel: 'COUNTER_APP',
    transcript: 'Lux soap 2 box 100 rupaye',
    model: 'test-model',
    parsedLines: [
      {
        itemText: 'lux soap',
        qty: 2,
        unit: 'Bag',
        unitRate: 100,
        status: 'MATCHED',
        matchedItemId: ITEM_ID,
        matchedItemName: 'Lux International Soap 100g',
      },
    ],
  };
}

/** Creates a batch draft the way the voice route does: proposal in `aiLines`, owner lines as given. */
async function batchDraft(opts: {
  mediaRef?: string;
  ownerUnit: string;
  ownerRate: number;
  proposal: { unit: string; rate: number };
}): Promise<string> {
  const draft = await billing.createDraft(DEMO_SHOP_ID, {
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: '2026-12-01',
    paymentMode: 'CASH',
    lines: [
      {
        itemId: ITEM_ID,
        itemName: 'Lux International Soap 100g',
        qty: 2,
        unit: opts.ownerUnit,
        rate: opts.ownerRate,
        isTaxInclusive: true,
        gstSlab: 18,
        onPakkaBill: true,
      },
    ],
  });
  await repo.withShopTransaction(DEMO_SHOP_ID, (tx) =>
    tx.upsertDraft({
      ...draft,
      ...(opts.mediaRef ? { mediaRef: opts.mediaRef, inputSource: 'VOICE' as const } : {}),
      aiLines: [
        {
          itemId: ITEM_ID,
          qty: 2,
          unit: opts.proposal.unit,
          rate: opts.proposal.rate,
          gstSlab: 18,
          onPakkaBill: true,
        },
      ],
      updatedAt: new Date().toISOString(),
    }),
  );
  return draft.id;
}

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  // A fresh voice-log directory per test: a label written by one test must not leak into the next.
  dir = await mkdtemp(path.join(tmpdir(), 'kiran-draft-labels-'));
  repo = new MemoryRepository();
  await seedDemoKiranaShop(repo);
  voiceLog = new FileVoiceLogStore(dir);
  correctionLog = new MemoryCorrectionLogStore();
  billing = new BillingServiceImpl(repo, voiceLog, new MemoryAdminStore(), correctionLog);
  await voiceLog.append({ ...voiceRecord(RECORD_ID), id: RECORD_ID });
});

describe('confirming a voice or photo draft', () => {
  it('labels the voice-log record and logs LINE_CORRECTED for the changed unit and rate only', async () => {
    const draftId = await batchDraft({
      mediaRef: RECORD_ID,
      ownerUnit: 'Kg',
      ownerRate: 120,
      proposal: { unit: 'Bag', rate: 100 },
    });

    const result = await billing.confirmDraft(DEMO_SHOP_ID, draftId, {});
    expect(result.invoice?.id).toBeTruthy();

    const record = await voiceLog.get(DEMO_SHOP_ID, RECORD_ID);
    expect(record?.label?.invoiceId).toBe(result.invoice?.id);
    expect(record?.label?.invoiceNumber).toBe(result.invoice?.invoiceNumber);
    expect(record?.label?.finalLines).toEqual([
      expect.objectContaining({ itemId: ITEM_ID, qty: 2, unit: 'Kg', rate: 120 }),
    ]);
    expect(record?.label?.diffs[0]?.diff).toBe('EDITED_RATE');

    const events = await correctionLog.list(DEMO_SHOP_ID);
    const corrected = events.filter((e) => e.kind === 'LINE_CORRECTED');
    expect(corrected).toHaveLength(1);
    expect(corrected[0]!.entity).toEqual({ type: 'draft_line', id: `${draftId}:0` });
    expect(corrected[0]!.before).toEqual({ unit: 'Bag', rate: 100 });
    expect(corrected[0]!.after).toEqual({ unit: 'Kg', rate: 120 });
    expect(corrected[0]!.context).toEqual({
      draftId,
      mediaRef: RECORD_ID,
      invoiceId: result.invoice?.id,
    });
    expect(events.some((e) => e.kind === 'LINE_PAKKA_TOGGLED')).toBe(false);
  });

  it('labels the record but logs no correction when the owner kept the parsed line', async () => {
    const draftId = await batchDraft({
      mediaRef: RECORD_ID,
      ownerUnit: 'Bag',
      ownerRate: 100,
      proposal: { unit: 'Bag', rate: 100 },
    });

    const result = await billing.confirmDraft(DEMO_SHOP_ID, draftId, {});
    expect(result.invoice?.id).toBeTruthy();

    const record = await voiceLog.get(DEMO_SHOP_ID, RECORD_ID);
    expect(record?.label?.diffs[0]?.diff).toBe('KEPT');
    const events = await correctionLog.list(DEMO_SHOP_ID);
    expect(events.filter((e) => e.kind === 'LINE_CORRECTED')).toHaveLength(0);
  });

  it('does not label or log anything for a draft without mediaRef', async () => {
    const draftId = await batchDraft({
      ownerUnit: 'Kg',
      ownerRate: 120,
      proposal: { unit: 'Bag', rate: 100 },
    });

    const result = await billing.confirmDraft(DEMO_SHOP_ID, draftId, {});
    expect(result.invoice?.id).toBeTruthy();

    const record = await voiceLog.get(DEMO_SHOP_ID, RECORD_ID);
    expect(record?.label).toBeUndefined();
    expect(await correctionLog.list(DEMO_SHOP_ID)).toHaveLength(0);
  });
});

describe('diffConfirmedLines', () => {
  const confirmed = (over: Partial<{ itemId: string; qty: number; unit: string; rate: number; gstSlab: number; onPakkaBill: boolean }> = {}) => ({
    itemId: ITEM_ID,
    qty: 2,
    unit: 'Bag',
    rate: 100,
    gstSlab: 18,
    onPakkaBill: true,
    ...over,
  });
  const proposal: AiLineSnapshot = { itemId: ITEM_ID, qty: 2, unit: 'Bag', rate: 100, gstSlab: 18, onPakkaBill: true };

  it('reports GST and item changes, and a pakka toggle', () => {
    const result = diffConfirmedLines(
      [proposal],
      [confirmed({ gstSlab: 5, onPakkaBill: false })],
    );
    expect(result.corrected).toEqual([{ lineIndex: 0, before: { gstSlab: 18 }, after: { gstSlab: 5 } }]);
    expect(result.pakkaToggled).toEqual([{ lineIndex: 0, before: true, after: false }]);
  });

  it('pairs a swapped item by the same qty and unit', () => {
    const result = diffConfirmedLines([proposal], [confirmed({ itemId: 'item-fortune-oil' })]);
    expect(result.corrected).toEqual([
      { lineIndex: 0, before: { item: ITEM_ID }, after: { item: 'item-fortune-oil' } },
    ]);
  });

  it('yields nothing without a proposal', () => {
    expect(diffConfirmedLines(undefined, [confirmed()])).toEqual({ corrected: [], pakkaToggled: [] });
  });
});
