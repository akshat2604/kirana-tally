import { beforeEach, describe, expect, it } from 'vitest';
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
