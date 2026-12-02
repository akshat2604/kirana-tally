import { type KiranStoreOperations } from '../../db/repository.js';
import { type DraftBillRecord } from '../../types.js';
import { recordCorrection } from '../correctionLog.js';
import { type ConfirmedDraftLine, diffConfirmedLines } from '../lineCorrections.js';
import { type CorrectionLogStore } from '../correctionLog.js';
import { type VoiceLogFinalLine, type VoiceLogStore, labelFromFinalBill } from '@kirana/knowledge';
import {
  type FinalizedInvoice,
  type GlobalPriceBenchmark,
  type InvoiceLineItem,
  type StockItem,
  phoneticSkeleton,
  round2,
} from '@kirana/shared';
import { randomUUID } from 'node:crypto';

/** The final lines of an invoice as stored on a voice-log label. */
export function invoiceFinalLines(invoice: FinalizedInvoice): VoiceLogFinalLine[] {
  return invoice.lines.map((l) => ({
    itemId: l.itemId,
    itemName: l.itemName,
    qty: l.qty,
    unit: l.unit,
    rate: l.rate,
    lineTotal: l.lineTotal,
  }));
}

/**
 * Writes the final-bill label onto each voice-log record that has none yet (a labelled record is
 * left alone, so running twice labels once). Throws on a store failure so the job is retried.
 */
export async function labelVoiceRecords(
  voiceLog: VoiceLogStore | undefined,
  shopId: string,
  voiceLogIds: string[] | undefined,
  finalLines: VoiceLogFinalLine[],
  meta: { invoiceId: string; invoiceNumber: string },
): Promise<void> {
  if (!voiceLog || !voiceLogIds?.length) return;
  for (const id of new Set(voiceLogIds)) {
    const record = await voiceLog.get(shopId, id);
    if (!record || record.label) continue;
    await voiceLog.attachLabel(shopId, id, labelFromFinalBill(record, finalLines, meta));
  }
}

/**
 * Logs each line the owner corrected against the parser's first proposal. Event ids are
 * `${draftId}:${lineIndex}:${kind}`, so running it twice leaves one event per correction.
 */
export async function logDraftCorrections(
  correctionLog: CorrectionLogStore | undefined,
  shopId: string,
  draft: DraftBillRecord,
  invoiceId: string | undefined,
  confirmedLines: ConfirmedDraftLine[],
  /** Event time; a job passes its own creation time so a retry writes to the same month file. */
  at?: string,
): Promise<void> {
  if (!draft.mediaRef) return;
  const diff = diffConfirmedLines(draft.aiLines, confirmedLines);
  const context = { draftId: draft.id, mediaRef: draft.mediaRef, invoiceId: invoiceId ?? null };
  for (const c of diff.corrected) {
    await recordCorrection({ correctionLog }, {
      id: `${draft.id}:${c.lineIndex}:LINE_CORRECTED`,
      ...(at ? { at } : {}),
      shopId,
      kind: 'LINE_CORRECTED',
      entity: { type: 'draft_line', id: `${draft.id}:${c.lineIndex}` },
      before: c.before,
      after: c.after,
      context,
    });
  }
  for (const t of diff.pakkaToggled) {
    await recordCorrection({ correctionLog }, {
      id: `${draft.id}:${t.lineIndex}:LINE_PAKKA_TOGGLED`,
      ...(at ? { at } : {}),
      shopId,
      kind: 'LINE_PAKKA_TOGGLED',
      entity: { type: 'draft_line', id: `${draft.id}:${t.lineIndex}` },
      before: t.before,
      after: t.after,
      context,
    });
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
