import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VoiceLogRecord } from '@kirana/knowledge';
import { MemoryAdminStore } from '../src/db/adminStore.js';
import { MemoryCorrectionLogStore } from '../src/services/correctionLog.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';
import type { InvoiceLineInput } from '@kirana/shared';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { DEMO_SHOP_ID, seedDemoKiranaShop } from '../src/db/index.js';
import { JobRuntime } from '../src/platform/jobs/index.js';
import { BillingServiceImpl } from '../src/services/billing.js';
import { registerBillingJobs } from '../src/services/billing/jobs.js';
import { recordInvoicePrices } from '../src/services/priceStats.js';
import type { JobRecord } from '../src/types.js';

const SUGAR_ID = 'item-cheeni-loose';
const today = () => new Date().toISOString().slice(0, 10);
const sugarLine = (rate: number): InvoiceLineInput => ({
  itemId: SUGAR_ID, itemName: 'Sugar (Loose Cheeni)', qty: 1, unit: 'Kg', rate,
  isTaxInclusive: true, gstSlab: 5, conversionFactor: 1, baseUnit: 'Kg', baseQty: 1,
});

let repo: MemoryRepository;
let runtime: JobRuntime;
let billing: BillingServiceImpl;
const allJobs = (): JobRecord[] => Array.from((repo as unknown as { s: { jobs: Map<string, JobRecord> } }).s.jobs.values());

beforeEach(async () => {
  repo = new MemoryRepository();
  await seedDemoKiranaShop(repo);
  runtime = new JobRuntime({
    repo, mode: 'worker', workerId: 'w', pollMs: 2000, batchSize: 10, leaseMs: 300_000,
    maxAttempts: 5, backoffMs: [1000], shutdownWaitMs: 20,
  });
  registerBillingJobs(runtime, repo, { benchmarkDelayMs: 60_000 });
  billing = new BillingServiceImpl(repo, undefined, undefined, undefined, runtime);
});

describe('bill prices as jobs (worker mode)', () => {
  it('a counter bill leaves one price.record job; tick records prices and queues benchmarks +60s', async () => {
    const r = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      { clientEventId: 'e1', invoiceDate: today(), lines: [sugarLine(44)] },
    ]);
    expect(r.syncedCount).toBe(1);
    expect(await repo.listPriceObservations({ shopId: DEMO_SHOP_ID })).toHaveLength(0);
    const queued = allJobs().filter((j) => j.kind === 'price.record');
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ shopId: DEMO_SHOP_ID, status: 'QUEUED', dedupeKey: r.results[0]!.invoice!.id });

    const before = Date.now();
    await runtime.tick();
    expect(await repo.listPriceObservations({ shopId: DEMO_SHOP_ID })).toHaveLength(1);
    const bench = allJobs().filter((j) => j.kind === 'price.benchmarks' && j.dedupeKey === 'global');
    expect(bench).toHaveLength(1);
    expect(bench[0]).toMatchObject({ shopId: null, dedupeKey: 'global', status: 'QUEUED' });
    const delay = Date.parse(bench[0]!.runAfter) - before;
    expect(delay).toBeGreaterThan(55_000);
    expect(delay).toBeLessThan(65_000);
  });

  it('recording one invoice twice gives the same observations', async () => {
    const r = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      { clientEventId: 'e2', invoiceDate: today(), lines: [sugarLine(44)] },
    ]);
    const invoice = r.results[0]!.invoice!;
    expect(await recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, invoice)).toBe(1);
    expect(await recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, invoice)).toBe(0);
    expect(await repo.listPriceObservations({ shopId: DEMO_SHOP_ID })).toHaveLength(1);
  });

  it('two concurrent records of one invoice give the same observations', async () => {
    const r = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      { clientEventId: 'e3', invoiceDate: today(), lines: [sugarLine(44)] },
    ]);
    const invoice = r.results[0]!.invoice!;
    await Promise.all([
      recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, invoice),
      recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, invoice),
    ]);
    expect(await repo.listPriceObservations({ shopId: DEMO_SHOP_ID })).toHaveLength(1);
  });

  it('a draft confirm refused with DRAFT_NEEDS_VERIFICATION leaves no job', async () => {
    const draft = await billing.createDraft(DEMO_SHOP_ID, {
      channel: 'COUNTER_APP',
      invoiceDate: today(),
      lines: [{ ...sugarLine(44), itemId: 'new_zorblax', itemName: 'Zorblax Widget', unit: 'Pcs', baseUnit: 'Pcs' }],
    });
    await expect(billing.confirmDraft(DEMO_SHOP_ID, draft.id)).rejects.toMatchObject({ code: 'DRAFT_NEEDS_VERIFICATION' });
    expect(allJobs().filter((j) => j.kind.startsWith('price.'))).toHaveLength(0);
  });
});

describe('voice-log labels and correction logging as jobs (worker mode)', () => {
  const ITEM_ID = 'item-lux-soap';
  const RECORD_ID = 'vl-jobs-1';
  let dir: string;
  let voiceLog: FileVoiceLogStore;
  let correctionLog: MemoryCorrectionLogStore;
  let b2: BillingServiceImpl;
  let rt: JobRuntime;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kiran-jobs-vl-'));
    voiceLog = new FileVoiceLogStore(dir);
    correctionLog = new MemoryCorrectionLogStore();
    rt = new JobRuntime({
      repo, mode: 'worker', workerId: 'w2', pollMs: 2000, batchSize: 10, leaseMs: 300_000,
      maxAttempts: 5, backoffMs: [1000], shutdownWaitMs: 20,
    });
    registerBillingJobs(rt, repo, { benchmarkDelayMs: 60_000, voiceLog, correctionLog });
    b2 = new BillingServiceImpl(repo, voiceLog, new MemoryAdminStore(), correctionLog, rt);
    const rec: VoiceLogRecord = {
      id: RECORD_ID, shopId: DEMO_SHOP_ID, createdAt: '2026-12-01T09:00:00.000Z', channel: 'COUNTER_APP',
      transcript: 'sugar 1 kilo', model: 'test',
      parsedLines: [{ itemText: 'sugar', qty: 1, unit: 'Kg', unitRate: 44, status: 'MATCHED', matchedItemId: SUGAR_ID, matchedItemName: 'Sugar' }],
    };
    await voiceLog.append(rec);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('a counter bill with voiceLogIds queues voicelog.label; tick labels once, even if run twice', async () => {
    const r = await b2.syncCounterInvoices(DEMO_SHOP_ID, [
      { clientEventId: 'v1', invoiceDate: today(), voiceLogIds: [RECORD_ID], lines: [sugarLine(44)] },
    ]);
    const invoice = r.results[0]!.invoice!;
    expect((await voiceLog.get(DEMO_SHOP_ID, RECORD_ID))?.label).toBeUndefined();
    const queued = allJobs().filter((j) => j.kind === 'voicelog.label');
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ dedupeKey: invoice.id, status: 'QUEUED' });
    expect(Object.keys(queued[0]!.payload).sort()).toEqual(['finalLines', 'invoiceId', 'invoiceNumber', 'voiceLogIds']);

    await rt.tick();
    const label = (await voiceLog.get(DEMO_SHOP_ID, RECORD_ID))?.label;
    expect(label?.invoiceId).toBe(invoice.id);
    // Syncing the same bill again queues nothing new and keeps the first label.
    const again = await b2.syncCounterInvoices(DEMO_SHOP_ID, [
      { clientEventId: 'v1', invoiceDate: today(), voiceLogIds: [RECORD_ID], lines: [sugarLine(44)] },
    ]);
    expect(again.results[0]!.status).not.toBe('FAILED');
    await rt.tick();
    expect((await voiceLog.get(DEMO_SHOP_ID, RECORD_ID))?.label).toEqual(label);
    expect(allJobs().filter((j) => j.kind === 'voicelog.label')).toHaveLength(1);
  });

  async function correctedDraft(): Promise<string> {
    const draft = await b2.createDraft(DEMO_SHOP_ID, {
      channel: 'COUNTER_APP', voucherType: 'SALES', invoiceDate: today(), paymentMode: 'CASH',
      lines: [{ itemId: ITEM_ID, itemName: 'Lux International Soap 100g', qty: 2, unit: 'Kg', rate: 120, isTaxInclusive: true, gstSlab: 18, onPakkaBill: true }],
    });
    await repo.withShopTransaction(DEMO_SHOP_ID, (tx) => tx.upsertDraft({
      ...draft, mediaRef: RECORD_ID, inputSource: 'VOICE' as const,
      aiLines: [{ itemId: ITEM_ID, qty: 2, unit: 'Bag', rate: 100, gstSlab: 18, onPakkaBill: true }],
      updatedAt: new Date().toISOString(),
    }));
    return draft.id;
  }

  it('draft confirm queues both jobs; corrections.log run twice leaves one LINE_CORRECTED', async () => {
    const draftId = await correctedDraft();
    const res = await b2.confirmDraft(DEMO_SHOP_ID, draftId, {});
    expect(await correctionLog.list(DEMO_SHOP_ID)).toHaveLength(0);
    const jobs = allJobs();
    const corr = jobs.find((j) => j.kind === 'corrections.log')!;
    expect(corr).toMatchObject({ dedupeKey: draftId, shopId: DEMO_SHOP_ID });
    expect(Object.keys(corr.payload).sort()).toEqual(['confirmed', 'draftId', 'invoiceId', 'invoiceNumber']);
    expect(jobs.filter((j) => j.kind === 'voicelog.label')).toHaveLength(1);

    await rt.tick();
    expect((await voiceLog.get(DEMO_SHOP_ID, RECORD_ID))?.label?.invoiceId).toBe(res.invoice?.id);
    expect((await correctionLog.list(DEMO_SHOP_ID)).filter((e) => e.kind === 'LINE_CORRECTED')).toHaveLength(1);

    // Re-run the same handler body (as a retry would): a deterministic id keeps one event.
    const { logDraftCorrections } = await import('../src/services/billing/sideEffects.js');
    const draft = (await repo.getDraft(DEMO_SHOP_ID, draftId))!;
    await logDraftCorrections(correctionLog, DEMO_SHOP_ID, draft, res.invoice?.id, (corr.payload.confirmed as { lines: never[] }).lines);
    const events = (await correctionLog.list(DEMO_SHOP_ID)).filter((e) => e.kind === 'LINE_CORRECTED');
    expect(events).toHaveLength(1);
    expect(events[0]!.id).toBe(`${draftId}:0:LINE_CORRECTED`);
  });

  it('correction events take the job creation time, so a retry hits the same month file', async () => {
    const draftId = await correctedDraft();
    await b2.confirmDraft(DEMO_SHOP_ID, draftId, {});
    const corr = allJobs().find((j) => j.kind === 'corrections.log')!;
    await rt.tick();
    const events = (await correctionLog.list(DEMO_SHOP_ID)).filter((e) => e.kind === 'LINE_CORRECTED');
    expect(events[0]!.at).toBe(corr.createdAt);
  });

  it('file store dedupes only caller-chosen ids', async () => {
    const { FileCorrectionLogStore } = await import('../src/services/correctionLog.js');
    const store = new FileCorrectionLogStore(dir);
    const ev = { id: 'x1', shopId: DEMO_SHOP_ID, at: '2026-12-01T00:00:00.000Z', kind: 'LINE_CORRECTED' as const, entity: { type: 'a', id: 'b' }, before: 1, after: 2 };
    await store.append(ev, { dedupe: true });
    await store.append(ev, { dedupe: true });
    expect(await store.list(DEMO_SHOP_ID)).toHaveLength(1);
    await store.append(ev);
    expect(await store.list(DEMO_SHOP_ID)).toHaveLength(2);
  });

  it('a refused confirm leaves no voicelog or corrections jobs', async () => {
    const draft = await b2.createDraft(DEMO_SHOP_ID, {
      channel: 'COUNTER_APP', voucherType: 'SALES', invoiceDate: today(),
      lines: [{ ...sugarLine(44), itemId: 'new_zorblax', itemName: 'Zorblax Widget', unit: 'Pcs', baseUnit: 'Pcs' }],
    });
    await repo.withShopTransaction(DEMO_SHOP_ID, (tx) => tx.upsertDraft({ ...draft, mediaRef: RECORD_ID, updatedAt: new Date().toISOString() }));
    await expect(b2.confirmDraft(DEMO_SHOP_ID, draft.id)).rejects.toMatchObject({ code: 'DRAFT_NEEDS_VERIFICATION' });
    expect(allJobs().filter((j) => j.kind === 'voicelog.label' || j.kind === 'corrections.log')).toHaveLength(0);
  });
});
