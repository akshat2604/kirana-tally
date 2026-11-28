import { round2 } from './gst.js';
import type { AlternateUnit, GlobalPriceBenchmark, StockItem } from './schemas.js';
import { convertRupeeAmountToQty } from './units.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PriceSource =
  | 'SHOP_AVG'
  | 'SHOP_LAST'
  | 'GLOBAL_AVG'
  | 'GLOBAL_BENCHMARK'
  | 'ALTERNATE_PACK'
  | 'CATALOG';

export interface BaseUnitConversion {
  qty: number;
  unit: string;
  baseQty: number;
  baseUnit: string;
  conversionFactor: number;
  alternateUnit?: AlternateUnit;
}

export interface ResolvedUnitPrice {
  unit: string;
  baseUnit: string;
  conversionFactor: number;
  referencePrice: number;
  catalogPrice: number;
  mrp?: number;
  priceSource: PriceSource;
  alternateUnit?: AlternateUnit;
}

export type PricingInferenceDecision = 'AUTO_INFER' | 'CLARIFY';

export type PricingCandidateKind =
  | 'EXACT_UNIT_MULTIPLE'
  | 'NEGOTIATED_UNIT_MULTIPLE'
  | 'EXACT_PACK_MULTIPLE'
  | 'NEGOTIATED_PACK_MULTIPLE'
  | 'SINGLE_UNIT_NEGOTIATED'
  | 'LOOSE_WEIGHT_RUPEE_BILLING'
  | 'CUSTOM_TOTAL_ASSUMING_SINGLE';

export interface PricingCandidate {
  qty: number;
  unit: string;
  baseQty: number;
  conversionFactor: number;
  /** Implied effective rate per `unit`. */
  effectiveRate: number;
  /** Reference unit price used for comparison. */
  referenceRate: number;
  total: number;
  /** Absolute percentage deviation from `qty * referenceRate` (0 = exact). */
  deviationPct: number;
  /** Ranking score in [0, 1]. */
  confidence: number;
  kind: PricingCandidateKind;
  reason: string;
}

export interface InferPricingInput {
  item: StockItem;
  /** Spoken/typed rupee amount (e.g. 1950 for "Item A 1950", 220 for 1 Box, 50 for loose sugar). */
  spokenAmount: number;
  /** Optional cross-shop benchmark fallback when shop has no history for this item. */
  globalBenchmark?: GlobalPriceBenchmark | null;
  /** Optional unit explicitly spoken/selected by the user (e.g. "box", "peti", "pcs"). */
  hintedUnit?: string;
  /** Allowed fractional deviation for negotiated multi-unit/pack totals (default: 0.08 = 8%). */
  negotiationTolerance?: number;
  /** Threshold for exact matches (default: 0.01 = 1%). */
  exactTolerance?: number;
  /** Allowed fractional deviation for single-unit negotiated price (default: 0.15 = 15%). */
  singleUnitTolerance?: number;
  /** Minimum confidence gap between top 2 candidates for AUTO_INFER (default: 0.12). */
  ambiguityMargin?: number;
}

export interface PricingInferenceResult {
  decision: PricingInferenceDecision;
  selected?: PricingCandidate;
  candidates: PricingCandidate[];
  priceSource: PriceSource;
  referenceBasePrice: number;
}

// ---------------------------------------------------------------------------
// Unit Matching & Base-Unit Conversion Helpers
// ---------------------------------------------------------------------------

function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function normUnit(u: string): string {
  return u.trim().toLowerCase().replace(/\.$/, '');
}

const METRIC_SUBUNIT_MAP: Readonly<Record<string, { baseNorms: Set<string>; factor: number }>> = {
  g: { baseNorms: new Set(['kg', 'kgs', 'kilo', 'kilogram']), factor: 0.001 },
  gm: { baseNorms: new Set(['kg', 'kgs', 'kilo', 'kilogram']), factor: 0.001 },
  gms: { baseNorms: new Set(['kg', 'kgs', 'kilo', 'kilogram']), factor: 0.001 },
  gram: { baseNorms: new Set(['kg', 'kgs', 'kilo', 'kilogram']), factor: 0.001 },
  grams: { baseNorms: new Set(['kg', 'kgs', 'kilo', 'kilogram']), factor: 0.001 },
  ml: { baseNorms: new Set(['l', 'lt', 'ltr', 'ltrs', 'litre', 'liter']), factor: 0.001 },
  millilitre: { baseNorms: new Set(['l', 'lt', 'ltr', 'ltrs', 'litre', 'liter']), factor: 0.001 },
  milliliter: { baseNorms: new Set(['l', 'lt', 'ltr', 'ltrs', 'litre', 'liter']), factor: 0.001 },
};

const UNIT_EQUIV_GROUPS: readonly ReadonlySet<string>[] = [
  new Set(['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms']),
  new Set(['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters']),
  new Set(['pc', 'pcs', 'piece', 'pieces', 'nos', 'nag', 'unit']),
  new Set(['pkt', 'pkts', 'packet', 'packets', 'pack', 'packs']),
  new Set(['box', 'boxes', 'dabba', 'carton', 'peti']),
  new Set(['bag', 'bags', 'bori', 'katta']),
];

function unitsMatchDirectly(a: string, b: string): boolean {
  const na = normUnit(a);
  const nb = normUnit(b);
  if (na === nb) return true;
  for (const group of UNIT_EQUIV_GROUPS) {
    if (group.has(na) && group.has(nb)) return true;
  }
  return false;
}

function findAlternateUnit(
  item: Pick<StockItem, 'alternateUnits'>,
  unitQuery: string,
): AlternateUnit | undefined {
  const q = normUnit(unitQuery);
  if (!q || !item.alternateUnits?.length) return undefined;

  // 1. Exact unit / tallyUnitName / alias match first
  for (const alt of item.alternateUnits) {
    if (normUnit(alt.unit) === q) return alt;
    if (alt.tallyUnitName && normUnit(alt.tallyUnitName) === q) return alt;
    if (alt.aliases.some((a) => normUnit(a) === q)) return alt;
  }

  // 2. Equivalence-group match (e.g. "boxes" -> "Box")
  for (const alt of item.alternateUnits) {
    if (unitsMatchDirectly(alt.unit, q)) return alt;
  }

  return undefined;
}

/**
 * Converts a billed quantity in any valid unit of `item` (base unit, alternate pack/box,
 * or metric sub-unit like `gm` -> `Kg`) into exact **base units** so `StockLedgerEntry`
 * always records inventory deltas in `item.baseUnit`.
 */
export function toBaseUnits(
  qty: number,
  unit: string,
  item: Pick<StockItem, 'baseUnit' | 'alternateUnits'>,
): BaseUnitConversion {
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new RangeError(`Quantity must be a positive finite number, received: ${qty}`);
  }
  const cleanUnit = unit.trim();
  if (!cleanUnit) {
    throw new RangeError('Unit must be a non-empty string');
  }

  // 1. Check alternate units first only if not directly matching baseUnit
  if (unitsMatchDirectly(cleanUnit, item.baseUnit)) {
    return {
      qty: round3(qty),
      unit: item.baseUnit,
      baseQty: round3(qty),
      baseUnit: item.baseUnit,
      conversionFactor: 1,
    };
  }

  const alt = findAlternateUnit(item, cleanUnit);
  if (alt) {
    return {
      qty: round3(qty),
      unit: alt.unit,
      baseQty: round3(qty * alt.conversionFactor),
      baseUnit: item.baseUnit,
      conversionFactor: alt.conversionFactor,
      alternateUnit: alt,
    };
  }

  // 2. Check metric sub-units (e.g. 500 gm on a Kg item -> 0.5 Kg)
  const subSpec = METRIC_SUBUNIT_MAP[normUnit(cleanUnit)];
  if (subSpec && subSpec.baseNorms.has(normUnit(item.baseUnit))) {
    return {
      qty: round3(qty),
      unit: cleanUnit,
      baseQty: round3(qty * subSpec.factor),
      baseUnit: item.baseUnit,
      conversionFactor: subSpec.factor,
    };
  }

  throw new RangeError(
    `Unit "${unit}" is not defined on item (baseUnit: "${item.baseUnit}", alternateUnits: [${(item.alternateUnits ?? []).map((u) => u.unit).join(', ')}])`,
  );
}

// ---------------------------------------------------------------------------
// Multi-Shop Price Resolution
// ---------------------------------------------------------------------------

/**
 * Resolves the best reference unit price for an item (base unit or alternate pack/box),
 * using multi-shop price intelligence:
 * - For base unit: prefers `shopAvgSellingPrice` -> `shopLastSellingPrice` ->
 *   `globalAvgSellingPrice` -> `globalBenchmark.avgSellingPrice` -> `item.sellingPrice`.
 * - For alternate unit (e.g. Box/Carton): prefers explicit `alternateUnit.sellingPrice`,
 *   falling back to matching benchmark or `baseReferencePrice * conversionFactor`.
 */
export function resolveUnitPrice(
  item: StockItem,
  unit?: string,
  globalBenchmark?: GlobalPriceBenchmark | null,
): ResolvedUnitPrice {
  const resolveBase = (): { price: number; source: PriceSource } => {
    const stats = item.priceStats;
    if (stats?.shopAvgSellingPrice && stats.shopAvgSellingPrice > 0) {
      return { price: round2(stats.shopAvgSellingPrice), source: 'SHOP_AVG' };
    }
    if (stats?.shopLastSellingPrice && stats.shopLastSellingPrice > 0) {
      return { price: round2(stats.shopLastSellingPrice), source: 'SHOP_LAST' };
    }
    if (stats?.globalAvgSellingPrice && stats.globalAvgSellingPrice > 0) {
      return { price: round2(stats.globalAvgSellingPrice), source: 'GLOBAL_AVG' };
    }
    if (
      globalBenchmark &&
      globalBenchmark.avgSellingPrice > 0 &&
      unitsMatchDirectly(globalBenchmark.unit, item.baseUnit)
    ) {
      return {
        price: round2(globalBenchmark.avgSellingPrice),
        source: 'GLOBAL_BENCHMARK',
      };
    }
    return { price: round2(item.sellingPrice), source: 'CATALOG' };
  };

  const baseInfo = resolveBase();

  if (!unit || unitsMatchDirectly(unit, item.baseUnit)) {
    return {
      unit: item.baseUnit,
      baseUnit: item.baseUnit,
      conversionFactor: 1,
      referencePrice: baseInfo.price,
      catalogPrice: round2(item.sellingPrice),
      ...(item.mrp !== undefined ? { mrp: item.mrp } : {}),
      priceSource: baseInfo.source,
    };
  }

  const alt = findAlternateUnit(item, unit);
  if (!alt) {
    throw new RangeError(
      `Unit "${unit}" not found on item "${item.name}" (baseUnit: "${item.baseUnit}")`,
    );
  }

  let refPrice = round2(alt.sellingPrice);
  let source: PriceSource = 'ALTERNATE_PACK';

  if (refPrice <= 0) {
    if (
      globalBenchmark &&
      globalBenchmark.avgSellingPrice > 0 &&
      unitsMatchDirectly(globalBenchmark.unit, alt.unit)
    ) {
      refPrice = round2(globalBenchmark.avgSellingPrice);
      source = 'GLOBAL_BENCHMARK';
    } else {
      refPrice = round2(baseInfo.price * alt.conversionFactor);
      source = baseInfo.source;
    }
  }

  return {
    unit: alt.unit,
    baseUnit: item.baseUnit,
    conversionFactor: alt.conversionFactor,
    referencePrice: refPrice,
    catalogPrice: round2(alt.sellingPrice),
    ...(alt.mrp !== undefined ? { mrp: alt.mrp } : {}),
    priceSource: source,
    alternateUnit: alt,
  };
}

// ---------------------------------------------------------------------------
// Smart Spoken Price-to-Qty & Ambiguity Engine
// ---------------------------------------------------------------------------

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, Number(val.toFixed(4))));
}

/**
 * Infers `(qty, unit, effectiveRate, baseQty)` when a shopkeeper speaks or types
 * an item with a total rupee amount (e.g. `"Item A 1950"` when avg price is `₹390`,
 * `"Item B 220"` when `1 Box = ₹220`, or `"₹50 ki cheeni"` for loose weight).
 *
 * Returns `decision: 'AUTO_INFER'` only when a single interpretation is unambiguously
 * confident; otherwise returns `decision: 'CLARIFY'` with ranked `candidates[]`.
 */
export function inferPricingFromSpokenAmount(
  input: InferPricingInput,
): PricingInferenceResult {
  const { item, globalBenchmark, hintedUnit } = input;
  if (!Number.isFinite(input.spokenAmount) || input.spokenAmount <= 0) {
    throw new RangeError(
      `spokenAmount must be a positive finite number, received: ${input.spokenAmount}`,
    );
  }

  const total = round2(input.spokenAmount);
  const tol = input.negotiationTolerance ?? 0.08;
  const exactTol = input.exactTolerance ?? 0.01;
  const singleTol = input.singleUnitTolerance ?? 0.15;
  const ambiguityMargin = input.ambiguityMargin ?? 0.12;

  const baseResolved = resolveUnitPrice(item, undefined, globalBenchmark);
  const refBase = baseResolved.referencePrice;

  if (refBase <= 0) {
    const fallback: PricingCandidate = {
      qty: 1,
      unit: item.baseUnit,
      baseQty: 1,
      conversionFactor: 1,
      effectiveRate: total,
      referenceRate: 0,
      total,
      deviationPct: 0,
      confidence: 0.4,
      kind: 'CUSTOM_TOTAL_ASSUMING_SINGLE',
      reason: `No reference price available for ${item.name}; confirm qty and unit for ₹${total}`,
    };
    return {
      decision: 'CLARIFY',
      selected: fallback,
      candidates: [fallback],
      priceSource: baseResolved.priceSource,
      referenceBasePrice: 0,
    };
  }

  const candidates: PricingCandidate[] = [];
  const hintedAlt = hintedUnit ? findAlternateUnit(item, hintedUnit) : undefined;
  const hintedBase = hintedUnit ? unitsMatchDirectly(hintedUnit, item.baseUnit) : false;

  // -------------------------------------------------------------------------
  // 1. Alternate Pack / Box Multiples (e.g. 1 Box = 12 Pcs @ ₹220 -> ₹220 / ₹440)
  // -------------------------------------------------------------------------
  const altPackMatches: PricingCandidate[] = [];
  for (const alt of item.alternateUnits ?? []) {
    if (alt.sellingPrice <= 0) continue;
    const altResolved = resolveUnitPrice(item, alt.unit, globalBenchmark);
    const packPrice = altResolved.referencePrice;
    if (packPrice <= 0) continue;

    const ratio = total / packPrice;
    const nearest = Math.round(ratio);
    if (nearest < 1) continue;

    const fracDiff = Math.abs(ratio - nearest);
    const expected = nearest * packPrice;
    const dev = Math.abs(total - expected) / expected;
    const isHinted = hintedAlt?.unit === alt.unit;

    if (dev <= tol && fracDiff < 0.35) {
      const isExact = dev <= exactTol;
      const baseConf = isExact ? 0.96 : 0.89 - dev * 1.6;
      const conf = clamp01(baseConf + (isHinted ? 0.04 : 0));
      const effectiveRate = round2(total / nearest);
      const baseQty = round3(nearest * alt.conversionFactor);

      const cand: PricingCandidate = {
        qty: nearest,
        unit: alt.unit,
        baseQty,
        conversionFactor: alt.conversionFactor,
        effectiveRate,
        referenceRate: packPrice,
        total,
        deviationPct: round2(dev * 100),
        confidence: conf,
        kind: isExact ? 'EXACT_PACK_MULTIPLE' : 'NEGOTIATED_PACK_MULTIPLE',
        reason: isExact
          ? `${nearest} ${alt.unit} (${baseQty} ${item.baseUnit}) @ ₹${packPrice}/${alt.unit} = ₹${total}`
          : `${nearest} ${alt.unit} (${baseQty} ${item.baseUnit}) @ ₹${effectiveRate}/${alt.unit} (ref ₹${packPrice}, ${round2(dev * 100)}% diff)`,
      };
      altPackMatches.push(cand);
      candidates.push(cand);
    }
  }

  // -------------------------------------------------------------------------
  // 2. Loose-Weight Continuous Rupee Billing (when `item.isLooseItem === true`)
  // -------------------------------------------------------------------------
  if (item.isLooseItem) {
    const loose = convertRupeeAmountToQty(total, refBase, item.baseUnit);
    const nearestInt = Math.round(loose.exactQty);
    const isExactInt =
      nearestInt >= 1 && Math.abs(loose.exactQty - nearestInt) / nearestInt <= 0.002;

    // If user explicitly hinted an alternate pack (e.g. "1 bag"), slightly lower loose confidence
    const looseConf = hintedAlt ? 0.65 : isExactInt ? 0.96 : 0.94;
    candidates.push({
      qty: isExactInt ? nearestInt : loose.qty,
      unit: item.baseUnit,
      baseQty: isExactInt ? nearestInt : loose.qty,
      conversionFactor: 1,
      effectiveRate: refBase,
      referenceRate: refBase,
      total: loose.lineTotal,
      deviationPct: 0,
      confidence: looseConf,
      kind: isExactInt ? 'EXACT_UNIT_MULTIPLE' : 'LOOSE_WEIGHT_RUPEE_BILLING',
      reason: isExactInt
        ? `${nearestInt} ${item.baseUnit} @ ₹${refBase}/${item.baseUnit} = ₹${total}`
        : `Loose ₹${total} ÷ ₹${refBase}/${item.baseUnit} = ${loose.qty} ${item.baseUnit}`,
    });
  }

  // -------------------------------------------------------------------------
  // 3. Discrete Base-Unit Multiples & Single-Unit Negotiated Price
  // -------------------------------------------------------------------------
  const baseRatio = total / refBase;
  const nearestBaseQty = Math.round(baseRatio);

  if (!item.isLooseItem) {
    if (nearestBaseQty >= 2) {
      const fracDiff = Math.abs(baseRatio - nearestBaseQty);
      const expected = nearestBaseQty * refBase;
      const dev = Math.abs(total - expected) / expected;

      if (dev <= tol && fracDiff < 0.35) {
        const isExact = dev <= exactTol;
        let conf = isExact ? 0.95 : 0.88 - dev * 1.6;
        if (hintedBase) conf += 0.04;

        // Economic pack dominance rule:
        // If an exact alternate pack (e.g. 1 Box = 12 Pcs @ ₹220) yields STRICTLY MORE
        // base units for the exact same total than a loose multiple (e.g. 11 Pcs @ ₹20 = ₹220),
        // demote the economically irrational loose multiple unless base unit was explicitly hinted.
        if (!hintedBase) {
          const dominatedByPack = altPackMatches.some(
            (p) =>
              p.kind === 'EXACT_PACK_MULTIPLE' &&
              p.baseQty > nearestBaseQty &&
              p.deviationPct <= exactTol * 100,
          );
          if (dominatedByPack) {
            conf = Math.min(conf, 0.72);
          }
        }

        const effectiveRate = round2(total / nearestBaseQty);
        candidates.push({
          qty: nearestBaseQty,
          unit: item.baseUnit,
          baseQty: nearestBaseQty,
          conversionFactor: 1,
          effectiveRate,
          referenceRate: refBase,
          total,
          deviationPct: round2(dev * 100),
          confidence: clamp01(conf),
          kind: isExact ? 'EXACT_UNIT_MULTIPLE' : 'NEGOTIATED_UNIT_MULTIPLE',
          reason: isExact
            ? `${nearestBaseQty} ${item.baseUnit} @ ₹${refBase}/${item.baseUnit} = ₹${total}`
            : `${nearestBaseQty} ${item.baseUnit} @ ₹${effectiveRate}/${item.baseUnit} (avg ₹${refBase}, ${round2(dev * 100)}% diff)`,
        });
      } else {
        // Ambiguous fractional multiple (e.g., 4.5x avg price) -> surface floor & ceil for CLARIFY
        const lowQty = Math.max(1, Math.floor(baseRatio));
        const highQty = lowQty + 1;
        for (const q of [lowQty, highQty]) {
          const exp = q * refBase;
          const d = Math.abs(total - exp) / exp;
          const eff = round2(total / q);
          candidates.push({
            qty: q,
            unit: item.baseUnit,
            baseQty: q,
            conversionFactor: 1,
            effectiveRate: eff,
            referenceRate: refBase,
            total,
            deviationPct: round2(d * 100),
            confidence: clamp01(0.62 - d * 0.8),
            kind: 'NEGOTIATED_UNIT_MULTIPLE',
            reason: `Ambiguous multiple: ${q} ${item.baseUnit} @ ₹${eff}/${item.baseUnit} (avg ₹${refBase}, ${round2(d * 100)}% diff)`,
          });
        }
      }
    } else {
      // Around 1 unit (or below 1.5x refBase)
      const dev = Math.abs(total - refBase) / refBase;
      if (dev <= exactTol) {
        candidates.push({
          qty: 1,
          unit: item.baseUnit,
          baseQty: 1,
          conversionFactor: 1,
          effectiveRate: total,
          referenceRate: refBase,
          total,
          deviationPct: round2(dev * 100),
          confidence: clamp01(0.96 + (hintedBase ? 0.03 : 0)),
          kind: 'EXACT_UNIT_MULTIPLE',
          reason: `1 ${item.baseUnit} @ ₹${total}/${item.baseUnit} (matches ref ₹${refBase})`,
        });
      } else if (dev <= singleTol) {
        candidates.push({
          qty: 1,
          unit: item.baseUnit,
          baseQty: 1,
          conversionFactor: 1,
          effectiveRate: total,
          referenceRate: refBase,
          total,
          deviationPct: round2(dev * 100),
          confidence: clamp01(0.9 - dev * 1.1 + (hintedBase ? 0.04 : 0)),
          kind: 'SINGLE_UNIT_NEGOTIATED',
          reason: `1 ${item.baseUnit} negotiated @ ₹${total} (avg ₹${refBase}, ${round2(dev * 100)}% diff)`,
        });
      } else {
        // Large outlier (e.g. ₹150 when avg is ₹390, or ₹540 when avg is ₹390) -> CLARIFY
        candidates.push({
          qty: 1,
          unit: item.baseUnit,
          baseQty: 1,
          conversionFactor: 1,
          effectiveRate: total,
          referenceRate: refBase,
          total,
          deviationPct: round2(dev * 100),
          confidence: clamp01(Math.max(0.25, 0.58 - dev * 0.5)),
          kind: 'CUSTOM_TOTAL_ASSUMING_SINGLE',
          reason: `Large price deviation (${round2(dev * 100)}% vs avg ₹${refBase}): confirm if 1 ${item.baseUnit} @ ₹${total}`,
        });
        // If total > refBase (e.g. 1.35x - 1.49x), also offer qty=2 as a clarification option
        if (baseRatio > 1.2) {
          const eff2 = round2(total / 2);
          const dev2 = Math.abs(total - 2 * refBase) / (2 * refBase);
          candidates.push({
            qty: 2,
            unit: item.baseUnit,
            baseQty: 2,
            conversionFactor: 1,
            effectiveRate: eff2,
            referenceRate: refBase,
            total,
            deviationPct: round2(dev2 * 100),
            confidence: clamp01(Math.max(0.2, 0.56 - dev2 * 0.5)),
            kind: 'NEGOTIATED_UNIT_MULTIPLE',
            reason: `Or 2 ${item.baseUnit} @ ₹${eff2}/${item.baseUnit} (${round2(dev2 * 100)}% diff vs avg ₹${refBase})`,
          });
        }
      }
    }
  }

  // Deduplicate identical (unit, qty) keeping higher confidence
  const dedupedMap = new Map<string, PricingCandidate>();
  for (const c of candidates) {
    const key = `${c.unit.toLowerCase()}|${c.qty}`;
    const existing = dedupedMap.get(key);
    if (!existing || c.confidence > existing.confidence) {
      dedupedMap.set(key, c);
    }
  }

  const ranked = Array.from(dedupedMap.values()).sort(
    (a, b) => b.confidence - a.confidence || a.deviationPct - b.deviationPct,
  );

  if (ranked.length === 0) {
    return {
      decision: 'CLARIFY',
      candidates: [],
      priceSource: baseResolved.priceSource,
      referenceBasePrice: refBase,
    };
  }

  const top = ranked[0];
  const second = ranked[1];

  const isAutoEligibleKind =
    top.kind !== 'CUSTOM_TOTAL_ASSUMING_SINGLE' && top.confidence >= 0.72;
  const withinAllowedDev =
    top.kind === 'SINGLE_UNIT_NEGOTIATED'
      ? top.deviationPct <= singleTol * 100 + 0.01
      : top.deviationPct <= tol * 100 + 0.01;
  const hasClearMargin = !second || top.confidence - second.confidence >= ambiguityMargin;

  if (isAutoEligibleKind && withinAllowedDev && hasClearMargin) {
    return {
      decision: 'AUTO_INFER',
      selected: top,
      candidates: ranked,
      priceSource: baseResolved.priceSource,
      referenceBasePrice: refBase,
    };
  }

  return {
    decision: 'CLARIFY',
    selected: top,
    candidates: ranked,
    priceSource: baseResolved.priceSource,
    referenceBasePrice: refBase,
  };
}
