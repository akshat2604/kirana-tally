import { transliterateDevanagari } from './matching.js';

/**
 * Price statistics for the price database. All money is integer paise.
 * Observations are tax-inclusive selling rates per canonical base unit.
 */

/** KACHA = sold but kept off the pakka (GST) bill; a real selling price, and the "not on pakka bill" signal. */
export type PriceObservationSource = 'COUNTER' | 'WHATSAPP' | 'PURCHASE' | 'KACHA' | 'TALLY_SALE';

export interface PriceObservation {
  id: string;
  shopId: string;
  itemId: string;
  canonicalKey: string;
  /** Canonical base unit (e.g. "kg", "pc", "l"). */
  unit: string;
  /** Tax-inclusive selling rate per base unit, in paise. */
  ratePaise: number;
  qtyBase: number;
  source: PriceObservationSource;
  invoiceId: string;
  observedAt: string;
  /** Customer on the sale, when known (Tally import and later sales). */
  partyId?: string;
}

export interface RobustPriceStats {
  count: number;
  medianPaise: number;
  madPaise: number;
  p10Paise: number;
  p90Paise: number;
  trimmedMeanPaise: number;
}

export interface PriceOutlierResult {
  outlier: boolean;
  reason?: string;
  typicalPaise: number;
}

export interface PriceOutlierOptions {
  /** Below this many samples nothing is flagged. Default 5. */
  minSamples?: number;
  /** Multiplier on the scaled MAD. Default 3. */
  madMultiplier?: number;
  /** Minimum relative band around the median. Default 0.25 (25%). */
  minRelativeBand?: number;
}

const UNIT_ALIASES: Record<string, string> = {
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  l: 'l',
  ltr: 'l',
  ltrs: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  ml: 'ml',
  mls: 'ml',
  pc: 'pc',
  pcs: 'pc',
  piece: 'pc',
  pieces: 'pc',
  nos: 'pc',
  no: 'pc',
  pkt: 'pkt',
  packet: 'pkt',
  packets: 'pkt',
};

/** Normalises a unit word ("Kgs", "Ltr", "Pieces") to its canonical short form. */
export function canonicalUnit(unit: string): string {
  const u = unit.trim().toLowerCase().replace(/[^a-z]/g, '');
  return UNIT_ALIASES[u] ?? u;
}

const SIZE_PATTERN =
  /(\d+(?:\.\d+)?)\s*(kgs?|kilos?|kilograms?|kilo|gms?|grams?|g|mls?|ltrs?|litres?|liters?|l|pcs?|pieces?|nos?)(?![a-z])/gi;

function normaliseSize(match: string, num: string, unit: string): string {
  const value = Number(num);
  const u = canonicalUnit(unit);
  if (u === 'g') {
    return value % 1000 === 0 ? `${value / 1000}kg` : `${value}g`;
  }
  if (u === 'kg') return `${value}kg`;
  if (u === 'ml') {
    return value % 1000 === 0 ? `${value / 1000}l` : `${value}ml`;
  }
  if (u === 'l') return `${value}l`;
  if (u === 'pc') return `${value}pc`;
  return match.toLowerCase();
}

/**
 * Builds a stable key for an item so that the same product named differently in
 * different shops or sessions maps to one price series:
 * "Aashirvaad Atta 10Kg" and "aashirvaad atta 10 kg" -> "10kg aashirvaad atta|kg".
 */
export function canonicalPriceKey(name: string, baseUnit: string): string {
  const lowered = transliterateDevanagari(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const sized = lowered.replace(SIZE_PATTERN, normaliseSize);
  const tokens = sized
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  return `${tokens.join(' ')}|${canonicalUnit(baseUnit)}`;
}

function sortedNumbers(values: readonly number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function medianSorted(sorted: readonly number[]): number {
  return percentileSorted(sorted, 0.5);
}

/**
 * Robust summary of a set of paise rates. Median and MAD (median absolute deviation)
 * are not moved by a few typo'd prices; the trimmed mean drops the top and bottom 10%.
 */
export function robustPriceStats(ratesPaise: number[]): RobustPriceStats {
  const count = ratesPaise.length;
  if (count === 0) {
    return {
      count: 0,
      medianPaise: 0,
      madPaise: 0,
      p10Paise: 0,
      p90Paise: 0,
      trimmedMeanPaise: 0,
    };
  }
  const sorted = sortedNumbers(ratesPaise);
  const median = medianSorted(sorted);
  const mad = medianSorted(sortedNumbers(sorted.map((r) => Math.abs(r - median))));
  const trim = Math.floor(count * 0.1);
  const kept = sorted.slice(trim, count - trim);
  const trimmedMean = kept.reduce((sum, r) => sum + r, 0) / kept.length;
  return {
    count,
    medianPaise: Math.round(median),
    madPaise: Math.round(mad),
    p10Paise: Math.round(percentileSorted(sorted, 0.1)),
    p90Paise: Math.round(percentileSorted(sorted, 0.9)),
    trimmedMeanPaise: Math.round(trimmedMean),
  };
}

/**
 * Flags a rate that is far from the typical price. The allowed band is
 * max(3 * 1.4826 * MAD, 25% of median) around the median, so ordinary day-to-day
 * movement passes while a 10x typo or a voice guess of ₹5000 for 1 Kg sugar does not.
 */
export function checkPriceOutlier(
  ratePaise: number,
  stats: RobustPriceStats,
  opts: PriceOutlierOptions = {},
): PriceOutlierResult {
  const minSamples = opts.minSamples ?? 5;
  const madMultiplier = opts.madMultiplier ?? 3;
  const minRelativeBand = opts.minRelativeBand ?? 0.25;
  const typicalPaise = stats.medianPaise;

  if (stats.count < minSamples || typicalPaise <= 0) {
    return { outlier: false, typicalPaise };
  }

  const band = Math.max(madMultiplier * 1.4826 * stats.madPaise, minRelativeBand * typicalPaise);
  const deviation = ratePaise - typicalPaise;
  if (Math.abs(deviation) <= band) {
    return { outlier: false, typicalPaise };
  }

  const direction = deviation > 0 ? 'above' : 'below';
  const reason = `₹${(ratePaise / 100).toFixed(2)} is far ${direction} the usual ₹${(typicalPaise / 100).toFixed(2)} (based on ${stats.count} recent prices)`;
  return { outlier: true, reason, typicalPaise };
}
