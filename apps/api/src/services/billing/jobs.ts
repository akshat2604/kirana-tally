import { type KiranStoreOperations, type KiranRepository } from '../../db/repository.js';
import { type JobRuntime } from '../../platform/jobs/index.js';
import { type JobRecord } from '../../types.js';
import { type FinalizedInvoice } from '@kirana/shared';
import { recordInvoicePrices, refreshGlobalBenchmarks } from '../priceStats.js';

export const PRICE_RECORD_JOB = 'price.record';
export const PRICE_BENCHMARKS_JOB = 'price.benchmarks';
/** Benchmarks wait this long after the last bill so a burst of bills causes one refresh (worker mode). */
export const BENCHMARK_DELAY_MS = 60_000;

/**
 * Call inside the bill's transaction. Queues the price-history write for the invoice; the
 * caller passes the result to `deps.jobs.afterCommit` once the transaction has committed.
 * A rolled-back bill therefore leaves no job.
 */
export async function enqueueBillFollowUps(
  tx: KiranStoreOperations,
  shopId: string,
  invoice: FinalizedInvoice,
): Promise<JobRecord[]> {
  if (invoice.voucherType !== 'SALES') return [];
  const job = await tx.enqueueJob({
    kind: PRICE_RECORD_JOB,
    shopId,
    payload: { invoiceId: invoice.id },
    dedupeKey: invoice.id,
  });
  return [job];
}

/** Registers the billing job handlers (domain code; the job runtime knows nothing about them). */
export function registerBillingJobs(
  runtime: Pick<JobRuntime, 'register' | 'afterCommit'>,
  repo: KiranRepository,
  opts: { benchmarkDelayMs: number },
): void {
  runtime.register(PRICE_RECORD_JOB, async (job) => {
    const invoiceId = String(job.payload.invoiceId ?? '');
    if (!job.shopId || !invoiceId) return;
    const invoice = await repo.getInvoice(job.shopId, invoiceId);
    if (!invoice) return;
    await recordInvoicePrices(repo, { id: job.shopId }, invoice);
    const bench = await repo.enqueueJob({
      kind: PRICE_BENCHMARKS_JOB,
      shopId: null,
      payload: {},
      dedupeKey: 'global',
      runAfter: new Date(Date.now() + opts.benchmarkDelayMs).toISOString(),
    });
    // Inline mode (delay 0) runs it now; in worker mode this only wakes the worker.
    await runtime.afterCommit([bench]);
  });
  runtime.register(PRICE_BENCHMARKS_JOB, async () => {
    await refreshGlobalBenchmarks(repo);
  });
}
