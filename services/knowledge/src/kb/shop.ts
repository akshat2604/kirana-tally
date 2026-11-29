import { canonicalPriceKey, robustPriceStats } from '@kirana/shared';
import type {
  ItemKnowledge,
  KbItemInput,
  KiranSaleLine,
  KnowledgeConfidence,
  PakkaCategory,
  ShopKnowledgeInput,
  TallyVoucherLine,
} from './types.js';

/** Sales lines needed before the share of pakka sales is reported. */
export const MIN_SALES_FOR_PAKKA_SHARE = 5;

/** Bills on Tally (pushed Kiran invoices included) at or above this make an item PAKKA. */
export const PAKKA_MIN_TALLY_BILLS = 3;
/** Bills in total needed before an item can be called KACHA. */
export const KACHA_MIN_TOTAL_BILLS = 3;
/** Share of bills on Tally below which an item (with enough bills) is KACHA. */
export const KACHA_MAX_TALLY_SHARE = 0.2;

/**
 * Classifies an item as pakka or kacha from how often it reaches Tally, over the KB window.
 * onTally = Tally bills + Kiran invoices with a pakka line. total = Tally bills + all Kiran invoices.
 * - onTally >= 3 -> 'PAKKA'
 * - else total >= 3 and onTally / total < 0.2 -> 'KACHA'
 * - else undefined (too little evidence, or a mixed history)
 * Returns undefined when the row lacks `kiranPakkaBillCount` (an unknown pakka count must not be
 * read as zero, or an item would be marked kacha by mistake).
 */
export function pakkaCategoryFor(row: ItemKnowledge): PakkaCategory | undefined {
  if (row.kiranPakkaBillCount === undefined) return undefined;
  const onTally = row.tallyBillCount + row.kiranPakkaBillCount;
  const total = row.tallyBillCount + row.kiranBillCount;
  if (onTally >= PAKKA_MIN_TALLY_BILLS) return 'PAKKA';
  if (total >= KACHA_MIN_TOTAL_BILLS && onTally / total < KACHA_MAX_TALLY_SHARE) return 'KACHA';
  return undefined;
}

interface Sample {
  source: 'TALLY' | 'KIRAN';
  billKey: string;
  /** ISO timestamp */
  at: string;
  rateInclusivePaise?: number;
  slab?: number;
  pakka: boolean;
  canonicalKey: string;
  name: string;
  unit: string;
  catalog?: KbItemInput;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function lower(value: string): string {
  return value.trim().toLowerCase();
}

export function confidenceFromBills(bills: number): KnowledgeConfidence {
  if (bills >= 20) return 'HIGH';
  if (bills >= 8) return 'MEDIUM';
  return 'LOW';
}

/**
 * Mode of the slabs seen. Ties go to the item master's slab when it is among the tied slabs,
 * otherwise to the lowest tied slab (deterministic). With no slabs seen, the master slab is used
 * and consistency is undefined.
 */
export function usualSlab(
  slabs: readonly number[],
  masterSlab?: number,
): { slab?: number; consistency?: number } {
  if (slabs.length === 0) return { slab: masterSlab };
  const counts = new Map<number, number>();
  for (const s of slabs) counts.set(s, (counts.get(s) ?? 0) + 1);
  const max = Math.max(...counts.values());
  const tied = [...counts.entries()].filter(([, c]) => c === max).map(([s]) => s);
  const slab = masterSlab !== undefined && tied.includes(masterSlab) ? masterSlab : Math.min(...tied);
  return { slab, consistency: round2(max / slabs.length) };
}

/** Converts a Tally taxable line into a tax-inclusive paise rate per unit (undefined when not usable). */
function tallyRateInclusive(line: TallyVoucherLine, slab: number | undefined): number | undefined {
  if (line.qty <= 0 || line.taxablePaise <= 0 || slab === undefined) return undefined;
  const grossPaise = Math.round((line.taxablePaise * (100 + slab)) / 100);
  return Math.round(grossPaise / line.qty);
}

function tallySamples(input: ShopKnowledgeInput): Sample[] {
  const byTally = new Map<string, KbItemInput>();
  const byName = new Map<string, KbItemInput>();
  for (const item of input.items) {
    if (item.tallyName) byTally.set(lower(item.tallyName), item);
    byName.set(lower(item.name), item);
  }

  return input.tallyVoucherLines.map((line) => {
    const key = lower(line.stockItemName);
    const catalog = byTally.get(key) ?? byName.get(key);
    const unit = catalog?.baseUnit ?? line.unit;
    const slab = line.gstSlab ?? catalog?.gstSlab;
    const unitMatches = lower(line.unit) === lower(unit);
    return {
      source: 'TALLY' as const,
      billKey: line.voucherGuid,
      at: `${line.voucherDate}T00:00:00.000Z`,
      rateInclusivePaise: unitMatches ? tallyRateInclusive(line, slab) : undefined,
      slab,
      pakka: true,
      canonicalKey: catalog
        ? canonicalPriceKey(catalog.name, catalog.baseUnit)
        : canonicalPriceKey(line.stockItemName, line.unit),
      name: catalog?.name ?? line.stockItemName,
      unit,
      catalog,
    };
  });
}

function kiranSamples(input: ShopKnowledgeInput): Sample[] {
  const byId = new Map(input.items.map((i) => [i.id, i]));
  return input.kiranSaleLines.map((line: KiranSaleLine) => {
    const catalog = byId.get(line.itemId);
    return {
      source: 'KIRAN' as const,
      billKey: line.invoiceId,
      at: line.observedAt,
      rateInclusivePaise: line.ratePaise,
      slab: line.gstSlab ?? catalog?.gstSlab,
      pakka: line.pakka,
      canonicalKey: line.canonicalKey,
      name: catalog?.name ?? line.itemName,
      unit: catalog?.baseUnit ?? line.unit,
      catalog,
    };
  });
}

/**
 * Builds the shop's knowledge base: one row per item sold in the input window, combining Tally
 * voucher lines and Kiran sales. Items are grouped by canonical price key, so the same product named
 * differently in Tally and Kiran is one row. Pure: no I/O.
 */
export function buildShopKnowledge(input: ShopKnowledgeInput): ItemKnowledge[] {
  const updatedAt = (input.now ?? new Date()).toISOString();
  const samples = [...tallySamples(input), ...kiranSamples(input)];

  const groups = new Map<string, Sample[]>();
  for (const s of samples) {
    const list = groups.get(s.canonicalKey) ?? [];
    list.push(s);
    groups.set(s.canonicalKey, list);
  }

  const rows: ItemKnowledge[] = [];
  for (const [canonicalKey, group] of groups) {
    const catalog = group.find((s) => s.catalog)?.catalog;
    const first = group[0]!;
    const tallyBills = new Set(group.filter((s) => s.source === 'TALLY').map((s) => s.billKey));
    const kiranBills = new Set(group.filter((s) => s.source === 'KIRAN').map((s) => s.billKey));
    const kiranPakkaBills = new Set(
      group.filter((s) => s.source === 'KIRAN' && s.pakka).map((s) => s.billKey),
    );

    const rates = group.map((s) => s.rateInclusivePaise).filter((r): r is number => r !== undefined);
    const stats = rates.length > 0 ? robustPriceStats(rates) : undefined;

    const slabs = group.map((s) => s.slab).filter((s): s is number => s !== undefined);
    const slab = usualSlab(slabs, catalog?.gstSlab);

    const pakkaCount = group.filter((s) => s.pakka).length;
    const onPakkaShare =
      group.length >= MIN_SALES_FOR_PAKKA_SHARE ? round2(pakkaCount / group.length) : undefined;

    const lastSoldAt = group.map((s) => s.at).sort().at(-1);

    const base: ItemKnowledge = {
      shopId: input.shopId,
      itemKey: catalog?.id ?? canonicalKey,
      canonicalKey,
      itemName: catalog?.name ?? first.name,
      baseUnit: catalog?.baseUnit ?? first.unit,
      tallyBillCount: tallyBills.size,
      kiranBillCount: kiranBills.size,
      kiranPakkaBillCount: kiranPakkaBills.size,
      ...(lastSoldAt ? { lastSoldAt } : {}),
      ...(stats
        ? {
            medianRatePaise: stats.medianPaise,
            p10RatePaise: stats.p10Paise,
            p90RatePaise: stats.p90Paise,
          }
        : {}),
      ...(slab.slab !== undefined ? { usualGstSlab: slab.slab } : {}),
      ...(slab.consistency !== undefined ? { gstConsistency: slab.consistency } : {}),
      ...(onPakkaShare !== undefined ? { onPakkaShare } : {}),
      confidence: confidenceFromBills(tallyBills.size + kiranBills.size),
      updatedAt,
    };
    const pakkaCategory = pakkaCategoryFor(base);
    rows.push(pakkaCategory ? { ...base, pakkaCategory } : base);
  }

  return rows.sort((a, b) => a.itemName.localeCompare(b.itemName));
}
