import { type GstSlab, type StockItem, type InvoiceLineInput, round2, type GlobalPriceBenchmark, canonicalPriceKey } from '@kirana/shared';
import { type LineRecommendation, type ItemKnowledge, type GlobalItemKnowledge, recommendForLine } from '@kirana/knowledge';
import { type ParsedLineResolution } from './types.js';

export function normalizeExtractedHsn(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/[^0-9A-Za-z]/g, '');
  return cleaned.length >= 2 ? cleaned : undefined;
}

export function normalizeExtractedGstSlab(raw?: number | null): GstSlab | undefined {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return undefined;
  const rounded = Math.round(raw);
  if (rounded === 0 || rounded === 5 || rounded === 12 || rounded === 18 || rounded === 28 || rounded === 40) {
    return rounded;
  }
  return undefined;
}

export function buildInvoiceLineInputFromItem(params: {
  item: StockItem;
  qty: number;
  unit: string;
  conversionFactor: number;
  baseQty: number;
  rate: number;
  overrideLineTotal?: number;
  extractedHsnCode?: string;
  extractedGstSlab?: GstSlab;
}): InvoiceLineInput {
  const {
    item,
    qty,
    unit,
    conversionFactor,
    baseQty,
    rate,
    overrideLineTotal,
    extractedHsnCode,
    extractedGstSlab,
  } = params;
  const hsnCode = extractedHsnCode ?? item.hsnCode;
  const gstSlab = extractedGstSlab ?? item.gstSlab;
  return {
    itemId: item.id,
    itemName: item.name,
    tallyItemName: item.tallyName,
    ...(hsnCode ? { hsnCode } : {}),
    qty,
    unit,
    conversionFactor,
    baseUnit: item.baseUnit,
    baseQty,
    rate: round2(rate),
    isTaxInclusive: item.isTaxInclusive,
    gstSlab,
    ...(overrideLineTotal !== undefined ? { overrideLineTotal: round2(overrideLineTotal) } : {}),
  };
}

/** Lowest match score (alias/phonetic level) at which the counter app bills its best guess. */
export const MIN_GUESS_SCORE = 0.8;

/** Score at which a loose item beats a packet item for a spoken weight or volume. */
export const LOOSE_WINS_OVER_PACKET_SCORE = 0.72;

export interface LineRecommendationResult {
  reco: LineRecommendation;
  suggestedRate?: number;
  recoGstSlab?: GstSlab;
  effectiveGstSlab?: GstSlab;
}

export function computeLineRecommendation(params: {
  itemId?: string;
  itemName: string;
  baseUnit: string;
  convFactor: number;
  spokenRatePaise?: number;
  extractedGstSlab?: GstSlab;
  applyRecoGstToLine: boolean;
  shopKnowledge?: readonly ItemKnowledge[];
  globalKnowledge?: readonly GlobalItemKnowledge[];
}): LineRecommendationResult {
  const reco = recommendForLine(
    {
      ...(params.itemId ? { itemId: params.itemId } : {}),
      itemName: params.itemName,
      unit: params.baseUnit,
      ...(params.spokenRatePaise !== undefined ? { spokenRatePaise: params.spokenRatePaise } : {}),
    },
    params.shopKnowledge ?? [],
    params.globalKnowledge ?? [],
  );
  const recoGstSlab =
    params.extractedGstSlab === undefined &&
    reco.suggestedGstSlab !== undefined &&
    reco.confidence !== 'LOW'
      ? normalizeExtractedGstSlab(reco.suggestedGstSlab)
      : undefined;
  const effectiveGstSlab =
    params.extractedGstSlab ?? (params.applyRecoGstToLine ? recoGstSlab : undefined);
  const suggestedRate =
    reco.suggestedRatePaise !== undefined && reco.suggestedRatePaise > 0
      ? round2((reco.suggestedRatePaise / 100) * params.convFactor)
      : undefined;
  return { reco, suggestedRate, recoGstSlab, effectiveGstSlab };
}

export function recoFieldsForResolution(
  res: LineRecommendationResult,
): Partial<ParsedLineResolution> {
  return {
    ...(res.recoGstSlab !== undefined ? { suggestedGstSlab: res.recoGstSlab } : {}),
    ...(res.suggestedRate !== undefined
      ? {
          suggestedRate: res.suggestedRate,
          ...(res.reco.source !== 'NONE' ? { recommendationSource: res.reco.source } : {}),
          recommendationReason: res.reco.reason,
        }
      : {}),
  };
}

export function joinFlags(a: string | undefined, b: string | undefined): string | undefined {
  return [a, b].filter((s): s is string => Boolean(s)).join('; ') || undefined;
}

/** A new item whose rate is far from the usual price (global benchmark) is flagged to check. */
export function newItemPriceFlag(
  spokenName: string,
  unit: string,
  perUnitRate: number | undefined,
  benchmarks: readonly GlobalPriceBenchmark[] = [],
): string | undefined {
  if (perUnitRate === undefined || perUnitRate <= 0 || benchmarks.length === 0) return undefined;
  const key = canonicalPriceKey(spokenName, unit);
  const unitKey = unit.trim().toLowerCase();
  const benchmark = benchmarks.find(
    (b) => b.canonicalKey === key && b.unit.trim().toLowerCase() === unitKey,
  );
  if (!benchmark) return undefined;
  const usual = benchmark.avgSellingPrice;
  if (perUnitRate <= usual * 3 && perUnitRate >= usual / 3) return undefined;
  return `₹${round2(perUnitRate)}/${unit} is far from the usual ~₹${Math.round(usual)}/${unit}`;
}
