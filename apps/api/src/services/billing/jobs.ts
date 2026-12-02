import { type KiranStoreOperations, type KiranRepository } from '../../db/repository.js';
import { type JobRuntime } from '../../platform/jobs/index.js';
import { type JobRecord } from '../../types.js';
import { type FinalizedInvoice } from '@kirana/shared';
import { type VoiceLogFinalLine, type VoiceLogStore } from '@kirana/knowledge';
import { type CorrectionLogStore } from '../correctionLog.js';
import { type ConfirmedDraftLine } from '../lineCorrections.js';
import { logBackground } from '../../platform/logging.js';
import { invoiceFinalLines, labelVoiceRecords, logDraftCorrections } from './sideEffects.js';
import { recordInvoicePrices, refreshGlobalBenchmarks } from '../priceStats.js';

export const PRICE_RECORD_JOB = 'price.record';
export const VOICELOG_LABEL_JOB = 'voicelog.label';
export const CORRECTIONS_LOG_JOB = 'corrections.log';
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
  /** Voice-log records to label with this bill's final lines (counter bills; pass only when logging is on). */
  voiceLogIds?: string[],
): Promise<JobRecord[]> {
  const jobs: JobRecord[] = [];
  if (invoice.voucherType === 'SALES') {
    jobs.push(await tx.enqueueJob({
      kind: PRICE_RECORD_JOB,
      shopId,
      payload: { invoiceId: invoice.id },
      dedupeKey: invoice.id,
    }));
  }
  if (voiceLogIds?.length) {
    jobs.push(await enqueueVoiceLabel(tx, shopId, {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      voiceLogIds,
      finalLines: invoiceFinalLines(invoice),
    }));
  }
  return jobs;
}

/** Call inside the transaction. Queues the voice-log label for a bill (dedupe: the invoice). */
export function enqueueVoiceLabel(
  tx: KiranStoreOperations,
  shopId: string,
  p: { invoiceId: string; invoiceNumber: string; voiceLogIds: string[]; finalLines: VoiceLogFinalLine[]; draftId?: string },
): Promise<JobRecord> {
  return tx.enqueueJob({
    kind: VOICELOG_LABEL_JOB,
    shopId,
    payload: { invoiceId: p.invoiceId, invoiceNumber: p.invoiceNumber, voiceLogIds: p.voiceLogIds, finalLines: p.finalLines },
    // A slip-only draft has no invoice: fall back to the draft so it still dedupes.
    dedupeKey: p.invoiceId || `draft:${p.draftId ?? p.voiceLogIds.join(',')}`,
  });
}

/** Call inside the transaction. Queues logging of the owner's corrections to a confirmed draft. */
export function enqueueDraftCorrections(
  tx: KiranStoreOperations,
  shopId: string,
  p: { draftId: string; invoiceId: string; invoiceNumber: string; confirmed: { lines: ConfirmedDraftLine[] } },
): Promise<JobRecord> {
  return tx.enqueueJob({ kind: CORRECTIONS_LOG_JOB, shopId, payload: p, dedupeKey: p.draftId });
}

/** Registers the billing job handlers (domain code; the job runtime knows nothing about them). */
export function registerBillingJobs(
  runtime: Pick<JobRuntime, 'register' | 'afterCommit'>,
  repo: KiranRepository,
  opts: { benchmarkDelayMs: number; voiceLog?: VoiceLogStore; correctionLog?: CorrectionLogStore },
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
  runtime.register(VOICELOG_LABEL_JOB, async (job) => {
    if (!job.shopId) return;
    const p = job.payload as { invoiceId?: string; invoiceNumber?: string; voiceLogIds?: string[]; finalLines?: VoiceLogFinalLine[] };
    await labelVoiceRecords(opts.voiceLog, job.shopId, p.voiceLogIds, p.finalLines ?? [], {
      invoiceId: p.invoiceId ?? '',
      invoiceNumber: p.invoiceNumber ?? '',
    });
  });
  runtime.register(CORRECTIONS_LOG_JOB, async (job) => {
    if (!job.shopId || !opts.correctionLog) return;
    const p = job.payload as { draftId?: string; invoiceId?: string; confirmed?: { lines?: ConfirmedDraftLine[] } };
    if (!p.draftId) return;
    const draft = await repo.getDraft(job.shopId, p.draftId);
    if (!draft) {
      logBackground(new Error('draft missing'), { job: CORRECTIONS_LOG_JOB, draftId: p.draftId });
      return;
    }
    await logDraftCorrections(opts.correctionLog, job.shopId, draft, p.invoiceId || undefined, p.confirmed?.lines ?? [], job.createdAt);
  });
  runtime.register(PRICE_BENCHMARKS_JOB, async () => {
    await refreshGlobalBenchmarks(repo);
  });
}
