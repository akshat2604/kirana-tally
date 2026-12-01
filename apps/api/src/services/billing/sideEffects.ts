import { type KiranStoreOperations } from '../../db/repository.js';
import { type DraftBillRecord } from '../../types.js';
import { logBackground } from '../../platform/logging.js';
import { recordCorrection } from '../correctionLog.js';
import { type ConfirmedDraftLine, diffConfirmedLines } from '../lineCorrections.js';
import { recordInvoicePrices, refreshGlobalBenchmarks } from '../priceStats.js';
import { type BillingDeps } from './common.js';
import { type VoiceLogFinalLine, labelFromFinalBill } from '@kirana/knowledge';
import {
  type FinalizedInvoice,
  type GlobalPriceBenchmark,
  type InvoiceLineItem,
  type StockItem,
  phoneticSkeleton,
  round2,
} from '@kirana/shared';
import { randomUUID } from 'node:crypto';

/**
 * Price database write after a bill is committed. Never fails the billing call:
 * errors are logged and the bill stands.
 */
export async function recordPricesSafely(
  deps: BillingDeps,
  shopId: string,
  invoice: FinalizedInvoice,
): Promise<void> {
  try {
    await recordInvoicePrices(deps.repo, { id: shopId }, invoice);
  } catch (err) {
    logBackground(err, { job: 'price-stats-record', invoiceId: invoice.id });
    return;
  }
  // Cross-shop benchmarks follow the observations. Runs after the bill's transaction has
  // committed (never inside it) and is isolated so a benchmark failure cannot fail the bill.
  try {
    await refreshGlobalBenchmarks(deps.repo);
  } catch (err) {
    logBackground(err, { job: 'price-stats-benchmarks', invoiceId: invoice.id });
  }
}

/**
 * Labels the voice-log records behind a synced bill with the final lines the owner approved.
 * A record already labeled (by an earlier bill) is left alone. Never fails the billing call.
 */
export async function labelVoiceLogsSafely(
  deps: BillingDeps,
  shopId: string,
  voiceLogIds: string[] | undefined,
  invoice: FinalizedInvoice,
): Promise<void> {
  const finalLines = invoice.lines.map((l) => ({
    itemId: l.itemId,
    itemName: l.itemName,
    qty: l.qty,
    unit: l.unit,
    rate: l.rate,
    lineTotal: l.lineTotal,
  }));
  await labelVoiceRecordsSafely(deps, shopId, voiceLogIds, finalLines, {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
  });
}

/** Writes the final-bill label onto each voice-log record that has none yet. Never throws. */
export async function labelVoiceRecordsSafely(
  deps: BillingDeps,
  shopId: string,
  voiceLogIds: string[] | undefined,
  finalLines: VoiceLogFinalLine[],
  meta: { invoiceId: string; invoiceNumber: string },
): Promise<void> {
  if (!deps.voiceLog || !voiceLogIds?.length) return;
  for (const id of new Set(voiceLogIds)) {
    try {
      const record = await deps.voiceLog.get(shopId, id);
      if (!record || record.label) continue;
      const label = labelFromFinalBill(record, finalLines, meta);
      await deps.voiceLog.attachLabel(shopId, id, label);
    } catch (err) {
      logBackground(err, { job: 'voice-log-label', recordId: id, invoiceId: meta.invoiceId });
    }
  }
}

/**
 * Confirm of a draft made from a voice or photo: labels its voice-log record with the final
 * lines, and logs each line the owner corrected against the parser's first proposal.
 * Never fails the confirm.
 */
export async function labelAndLogDraftSafely(
  deps: BillingDeps,
  shopId: string,
  draft: DraftBillRecord,
  invoiceId: string | undefined,
  invoiceNumber: string | undefined,
  confirmed: { lines: ConfirmedDraftLine[]; labelLines: VoiceLogFinalLine[] },
): Promise<void> {
  if (!draft.mediaRef) return;
  await labelVoiceRecordsSafely(deps, shopId, [draft.mediaRef], confirmed.labelLines, {
    invoiceId: invoiceId ?? '',
    invoiceNumber: invoiceNumber ?? '',
  });
  try {
    const diff = diffConfirmedLines(draft.aiLines, confirmed.lines);
    const context = { draftId: draft.id, mediaRef: draft.mediaRef, invoiceId: invoiceId ?? null };
    for (const c of diff.corrected) {
      await recordCorrection({ correctionLog: deps.correctionLog }, {
        shopId,
        kind: 'LINE_CORRECTED',
        entity: { type: 'draft_line', id: `${draft.id}:${c.lineIndex}` },
        before: c.before,
        after: c.after,
        context,
      });
    }
    for (const t of diff.pakkaToggled) {
      await recordCorrection({ correctionLog: deps.correctionLog }, {
        shopId,
        kind: 'LINE_PAKKA_TOGGLED',
        entity: { type: 'draft_line', id: `${draft.id}:${t.lineIndex}` },
        before: t.before,
        after: t.after,
        context,
      });
    }
  } catch (err) {
    logBackground(err, { job: 'correction-log-draft', draftId: draft.id });
  }
}

export async function updatePriceIntelligence(
  tx: KiranStoreOperations,
  item: StockItem,
  line: InvoiceLineItem,
  now: string,
): Promise<void> {
  if (line.lineTotal <= 0 || line.qty <= 0) return;
  const observedUnitPrice = round2(line.lineTotal / line.qty);
  if (observedUnitPrice <= 0) return;

  const canonicalKey = phoneticSkeleton(item.name) || item.name.trim().toLowerCase();
  const existingBench = await tx.findGlobalPriceBenchmark({
    ...(item.barcode && (line.conversionFactor ?? 1) === 1
      ? { barcode: item.barcode }
      : {}),
    canonicalKey,
    unit: line.unit,
  });

  let updatedBenchmark: GlobalPriceBenchmark;
  if (existingBench) {
    const nextSamples = existingBench.sampleCount + 1;
    const nextAvg = round2(
      (existingBench.avgSellingPrice * existingBench.sampleCount + observedUnitPrice) /
        nextSamples,
    );
    updatedBenchmark = {
      ...existingBench,
      avgSellingPrice: nextAvg,
      minPrice: round2(Math.min(existingBench.minPrice, observedUnitPrice)),
      maxPrice: round2(Math.max(existingBench.maxPrice, observedUnitPrice)),
      sampleCount: nextSamples,
      updatedAt: now,
    };
  } else {
    updatedBenchmark = {
      id: `bench_${randomUUID()}`,
      ...(item.barcode && (line.conversionFactor ?? 1) === 1
        ? { barcode: item.barcode }
        : {}),
      canonicalKey,
      ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
      unit: line.unit,
      avgSellingPrice: observedUnitPrice,
      minPrice: observedUnitPrice,
      maxPrice: observedUnitPrice,
      shopCount: 1,
      sampleCount: 1,
      updatedAt: now,
    };
  }
  await tx.upsertGlobalPriceBenchmark(updatedBenchmark);

  // Update per-shop rolling priceStats for base-unit sales
  const isBaseUnitSale =
    (line.conversionFactor ?? 1) === 1 &&
    line.unit.trim().toLowerCase() === item.baseUnit.trim().toLowerCase();

  if (isBaseUnitSale) {
    const prevSamples = item.priceStats?.sampleCount ?? 0;
    const prevAvg = item.priceStats?.shopAvgSellingPrice ?? item.sellingPrice;
    const nextSamples = prevSamples + 1;
    const nextShopAvg =
      prevSamples > 0
        ? round2((prevAvg * prevSamples + observedUnitPrice) / nextSamples)
        : observedUnitPrice;

    await tx.upsertStockItem({
      ...item,
      priceStats: {
        shopAvgSellingPrice: nextShopAvg,
        shopLastSellingPrice: observedUnitPrice,
        globalAvgSellingPrice: updatedBenchmark.avgSellingPrice,
        sampleCount: nextSamples,
      },
    });
  }
}
