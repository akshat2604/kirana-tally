import { fromPaise, round2, toPaise } from './gst.js';
import { suggestKiranaHsnGst } from './kirana-hsn.js';
import { matchCatalogItem, phoneticSkeleton } from './matching.js';
import {
  inferPricingFromSpokenAmount,
  resolveUnitPrice,
  toBaseUnits,
} from './pricing.js';
import type {
  GlobalPriceBenchmark,
  KachaBillLineInput,
  KachaBillPriceHint,
  KachaBillReconciledLine,
  KachaBillResult,
  StockItem,
} from './schemas.js';

export interface ReconcileKachaBillOptions {
  /** Maximum number of 1-tap price-tagging hints per price-only line (default: 5). */
  maxPriceHints?: number;
  /** Maximum integer multiple to suggest as a 1-tap hint for price-only lines (default: 10). */
  maxHintMultiple?: number;
}

function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Extracts item text from a raw kacha-bill line when `itemText` was not separately supplied.
 * Strips standalone rupee symbols/amounts like `"₹50"`, `"220/-"`, or trailing price numbers.
 * Returns `undefined` for price-only lines (e.g. `"50"`, `"₹220"`, `"Rs. 1950/-"`).
 */
function extractItemTextFromRaw(rawText?: string): string | undefined {
  if (!rawText) return undefined;
  const cleaned = rawText
    .replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966))
    .replace(/₹/g, ' ')
    .replace(/\b(?:rs\.?|inr|rupaye|rupees?)\b/gi, ' ')
    .replace(/\/-/g, ' ')
    .replace(/(?:^|[\s:=–—-]+)\d[\d,]*(?:\.\d+)?(?=\s*$)/g, ' ')
    .replace(/[-:=–—]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If nothing alphabetic (Latin or Devanagari) remains, treat as price-only
  if (!/[a-zA-Z\u0900-\u097F]/.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

function findBenchmarkForItem(
  item: StockItem,
  benchmarks: readonly GlobalPriceBenchmark[],
): GlobalPriceBenchmark | undefined {
  if (benchmarks.length === 0) return undefined;

  // 1. Exact barcode match
  if (item.barcode) {
    const bc = item.barcode.trim().toLowerCase();
    const byBarcode = benchmarks.find(
      (b) => b.barcode && b.barcode.trim().toLowerCase() === bc,
    );
    if (byBarcode) return byBarcode;
  }

  // 2. Phonetic canonicalKey match (same unit)
  const itemSkel = phoneticSkeleton(item.name);
  const byKey = benchmarks.find(
    (b) =>
      phoneticSkeleton(b.canonicalKey) === itemSkel &&
      b.unit.trim().toLowerCase() === item.baseUnit.trim().toLowerCase(),
  );
  if (byKey) return byKey;

  return undefined;
}

/**
 * Generates non-binding 1-tap tagging hints for a price-only line by finding shop items
 * or alternate packs whose reference price or clean small integer multiple matches `amount`.
 */
function buildPriceOnlyHints(
  amount: number,
  items: readonly StockItem[],
  benchmarks: readonly GlobalPriceBenchmark[],
  maxHints: number,
  maxMultiple: number,
): KachaBillPriceHint[] {
  const hints: KachaBillPriceHint[] = [];
  const amountPaise = toPaise(amount);

  for (const item of items) {
    const benchmark = findBenchmarkForItem(item, benchmarks);
    const baseResolved = resolveUnitPrice(item, undefined, benchmark);
    const basePrice = baseResolved.referencePrice;

    let itemExactPackBaseQty = 0;

    // 1. Check alternate packs first (exact pack or clean small multiple of pack)
    for (const alt of item.alternateUnits ?? []) {
      const altResolved = resolveUnitPrice(item, alt.unit, benchmark);
      const packPrice = altResolved.referencePrice;
      if (packPrice <= 0) continue;

      const packPaise = toPaise(packPrice);
      if (packPaise > 0 && amountPaise % packPaise === 0) {
        const mult = amountPaise / packPaise;
        if (mult >= 1 && mult <= Math.min(maxMultiple, 5)) {
          const baseQty = round3(mult * alt.conversionFactor);
          if (mult === 1) {
            itemExactPackBaseQty = Math.max(itemExactPackBaseQty, baseQty);
          }
          const isExactOne = mult === 1;
          hints.push({
            itemId: item.id,
            itemName: item.name,
            qty: mult,
            unit: alt.unit,
            baseQty,
            conversionFactor: alt.conversionFactor,
            effectiveRate: packPrice,
            total: amount,
            matchQuality: isExactOne ? 'EXACT_PACK' : 'PACK_MULTIPLE',
            confidence: isExactOne ? 0.95 : Number((0.86 - (mult - 1) * 0.02).toFixed(4)),
            reason: `${mult} ${alt.unit} ${item.name} (${baseQty} ${item.baseUnit}) @ ₹${packPrice}/${alt.unit}`,
          });
        }
      }
    }

    // 2. Check base unit exact price or clean small integer multiple
    if (basePrice > 0) {
      const basePaise = toPaise(basePrice);
      if (basePaise > 0 && amountPaise % basePaise === 0) {
        const mult = amountPaise / basePaise;
        if (mult >= 1 && mult <= maxMultiple) {
          // Skip economically dominated loose count when the same item has an exact pack
          // giving strictly more base units for the same rupee amount (e.g. skip 11 Pcs when 1 Box = 12 Pcs @ ₹220)
          if (itemExactPackBaseQty > 0 && mult < itemExactPackBaseQty) {
            continue;
          }
          const isExactOne = mult === 1;
          hints.push({
            itemId: item.id,
            itemName: item.name,
            qty: mult,
            unit: item.baseUnit,
            baseQty: mult,
            conversionFactor: 1,
            effectiveRate: basePrice,
            total: amount,
            matchQuality: isExactOne ? 'EXACT_UNIT' : 'EXACT_MULTIPLE',
            confidence: isExactOne ? 0.92 : Number((0.8 - mult * 0.015).toFixed(4)),
            reason: `${mult} ${item.baseUnit} ${item.name} @ ₹${basePrice}/${item.baseUnit}`,
          });
        }
      }
    }
  }

  return hints
    .sort((a, b) => b.confidence - a.confidence || a.qty - b.qty)
    .slice(0, maxHints);
}

/**
 * Reconciles rough handwritten kacha bill lines into an instant total plus safe
 * catalog/multi-pack inferences.
 *
 * Guarantees:
 * 1. `instantGrandTotal` is ALWAYS computed immediately in exact paise, even for price-only lines.
 * 2. Item + amount lines run `matchCatalogItem` + `inferPricingFromSpokenAmount`.
 * 3. Price-only lines stay `status: 'PRICE_ONLY'` (never silently assigned for GST) while
 *    surfacing optional 1-tap `priceHints` matching shop item/pack prices or clean multiples.
 */
export function reconcileKachaBillLines(
  rawLines: readonly KachaBillLineInput[],
  items: readonly StockItem[],
  benchmarks: readonly GlobalPriceBenchmark[] = [],
  options: ReconcileKachaBillOptions = {},
): KachaBillResult {
  const maxPriceHints = options.maxPriceHints ?? 5;
  const maxHintMultiple = options.maxHintMultiple ?? 10;

  let totalPaise = 0;
  let resolvedCount = 0;
  let needsClarificationCount = 0;
  let priceOnlyCount = 0;
  let unknownItemCount = 0;

  const lines: KachaBillReconciledLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (!Number.isFinite(raw.amount) || raw.amount <= 0) {
      throw new RangeError(
        `Kacha bill line ${i} amount must be a positive finite number, received: ${raw.amount}`,
      );
    }

    const amountPaise = toPaise(raw.amount);
    const amount = fromPaise(amountPaise);
    totalPaise += amountPaise;

    const itemText = raw.itemText?.trim() || extractItemTextFromRaw(raw.rawText);

    // -----------------------------------------------------------------------
    // Path 1: Price-only line (no item description on the rough slip)
    // -----------------------------------------------------------------------
    if (!itemText) {
      priceOnlyCount += 1;
      const hints = buildPriceOnlyHints(
        amount,
        items,
        benchmarks,
        maxPriceHints,
        maxHintMultiple,
      );
      lines.push({
        lineIndex: i,
        ...(raw.lineId ? { lineId: raw.lineId } : {}),
        ...(raw.rawText ? { rawText: raw.rawText } : {}),
        amount,
        status: 'PRICE_ONLY',
        candidateItemIds: [],
        priceHints: hints,
        reason:
          hints.length > 0
            ? `Price-only line (₹${amount}): counted in instant total; ${hints.length} 1-tap item/pack hint(s) available`
            : `Price-only line (₹${amount}): counted in instant total; tap to assign an item for GST billing`,
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // Path 2: Item + Amount line -> match catalog item, then infer qty/pack
    // -----------------------------------------------------------------------
    const match = matchCatalogItem(itemText, items);

    if (match.decision === 'UNKNOWN') {
      unknownItemCount += 1;
      const hints = buildPriceOnlyHints(
        amount,
        items,
        benchmarks,
        maxPriceHints,
        maxHintMultiple,
      );
      const gstSuggestion = suggestKiranaHsnGst(itemText);
      lines.push({
        lineIndex: i,
        ...(raw.lineId ? { lineId: raw.lineId } : {}),
        ...(raw.rawText ? { rawText: raw.rawText } : {}),
        itemText,
        amount,
        status: 'UNKNOWN_ITEM',
        candidateItemIds: [],
        priceHints: hints,
        ...(gstSuggestion
          ? {
              suggestedGstSlab: gstSuggestion.gstSlab,
              suggestedHsnCode: gstSuggestion.hsnCode,
            }
          : {}),
        reason: `Could not match "${itemText}" in shop catalog; counted ₹${amount} in instant total`,
      });
      continue;
    }

    if (match.decision === 'CLARIFY') {
      needsClarificationCount += 1;
      const candidateItemIds = match.candidates.map((c) => c.item.id);
      const clarifyHints: KachaBillPriceHint[] = [];

      for (const cand of match.candidates.slice(0, maxPriceHints)) {
        const bench = findBenchmarkForItem(cand.item, benchmarks);
        const inferred = inferPricingFromSpokenAmount({
          item: cand.item,
          spokenAmount: amount,
          globalBenchmark: bench,
          hintedUnit: raw.unit,
        });
        const top = inferred.selected;
        if (top) {
          clarifyHints.push({
            itemId: cand.item.id,
            itemName: cand.item.name,
            qty: top.qty,
            unit: top.unit,
            baseQty: top.baseQty,
            conversionFactor: top.conversionFactor,
            effectiveRate: top.effectiveRate,
            total: amount,
            matchQuality: 'INFERRED_CANDIDATE',
            confidence: Number((cand.score * top.confidence).toFixed(4)),
            reason: `${cand.item.name}: ${top.reason}`,
          });
        }
      }

      lines.push({
        lineIndex: i,
        ...(raw.lineId ? { lineId: raw.lineId } : {}),
        ...(raw.rawText ? { rawText: raw.rawText } : {}),
        itemText,
        amount,
        status: 'NEEDS_CLARIFICATION',
        candidateItemIds,
        priceHints: clarifyHints.sort((a, b) => b.confidence - a.confidence),
        reason: `Multiple catalog matches for "${itemText}" (₹${amount}); pick item to finalize`,
      });
      continue;
    }

    // match.decision === 'AUTO_MATCH'
    const matched = match.bestMatch!;

    // If slip explicitly provided qty, convert to base units directly
    if (raw.qty !== undefined) {
      try {
        const conv = toBaseUnits(raw.qty, raw.unit ?? matched.baseUnit, matched);
        const effectiveRate = round2(amount / conv.qty);
        resolvedCount += 1;
        lines.push({
          lineIndex: i,
          ...(raw.lineId ? { lineId: raw.lineId } : {}),
          ...(raw.rawText ? { rawText: raw.rawText } : {}),
          itemText,
          amount,
          status: 'AUTO_RESOLVED',
          matchedItemId: matched.id,
          matchedItemName: matched.name,
          qty: conv.qty,
          unit: conv.unit,
          baseQty: conv.baseQty,
          conversionFactor: conv.conversionFactor,
          effectiveRate,
          candidateItemIds: [matched.id],
          priceHints: [],
          reason: `Matched ${matched.name}: ${conv.qty} ${conv.unit} (${conv.baseQty} ${conv.baseUnit}) @ ₹${effectiveRate}/${conv.unit}`,
        });
        continue;
      } catch {
        // Unrecognized explicit unit -> fall through to price inference & clarification
      }
    }

    const benchmark = findBenchmarkForItem(matched, benchmarks);
    const pricing = inferPricingFromSpokenAmount({
      item: matched,
      spokenAmount: amount,
      globalBenchmark: benchmark,
      hintedUnit: raw.unit,
    });

    if (pricing.decision === 'AUTO_INFER' && pricing.selected) {
      const sel = pricing.selected;
      resolvedCount += 1;
      lines.push({
        lineIndex: i,
        ...(raw.lineId ? { lineId: raw.lineId } : {}),
        ...(raw.rawText ? { rawText: raw.rawText } : {}),
        itemText,
        amount,
        status: 'AUTO_RESOLVED',
        matchedItemId: matched.id,
        matchedItemName: matched.name,
        qty: sel.qty,
        unit: sel.unit,
        baseQty: sel.baseQty,
        conversionFactor: sel.conversionFactor,
        effectiveRate: sel.effectiveRate,
        candidateItemIds: [matched.id],
        priceHints: [],
        reason: `Matched ${matched.name}: ${sel.reason}`,
      });
    } else {
      needsClarificationCount += 1;
      const pricingHints: KachaBillPriceHint[] = pricing.candidates
        .slice(0, maxPriceHints)
        .map((c) => ({
          itemId: matched.id,
          itemName: matched.name,
          qty: c.qty,
          unit: c.unit,
          baseQty: c.baseQty,
          conversionFactor: c.conversionFactor,
          effectiveRate: c.effectiveRate,
          total: c.total,
          matchQuality: 'INFERRED_CANDIDATE',
          confidence: c.confidence,
          reason: c.reason,
        }));

      lines.push({
        lineIndex: i,
        ...(raw.lineId ? { lineId: raw.lineId } : {}),
        ...(raw.rawText ? { rawText: raw.rawText } : {}),
        itemText,
        amount,
        status: 'NEEDS_CLARIFICATION',
        matchedItemId: matched.id,
        matchedItemName: matched.name,
        candidateItemIds: [matched.id],
        priceHints: pricingHints,
        reason: `Matched ${matched.name}, but ₹${amount} has multiple possible qty/pack interpretations`,
      });
    }
  }

  return {
    instantGrandTotal: fromPaise(totalPaise),
    lineCount: rawLines.length,
    resolvedCount,
    needsClarificationCount,
    priceOnlyCount,
    unknownItemCount,
    isGstReady: rawLines.length > 0 && resolvedCount === rawLines.length,
    lines,
  };
}
