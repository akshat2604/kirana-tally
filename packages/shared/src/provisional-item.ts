import type { GstSlab, InvoiceLineInput, StockItem } from './schemas.js';
import { suggestKiranaHsnGst } from './kirana-hsn.js';

/**
 * Provisional ("new") items.
 *
 * When a voice/WhatsApp order names something that is not in the shop catalog yet, Kiran still
 * bills it instead of asking the shopkeeper to create the item first. The bill line carries a
 * deterministic provisional id derived from the spoken name, so:
 * - the same spoken name always maps to the same id (phone, server and repeat orders agree);
 * - the item is saved to inventory only when a bill containing it is finalized;
 * - it is saved with `gstPending: true`, so the Tally preflight asks for the GST rate before export,
 *   and the owner can later rename it or merge it into the real Tally item.
 */

export const PROVISIONAL_ITEM_ID_PREFIX = 'new_';

/** GST slab used when the HSN table has no suggestion. Most kirana staples are 5%. */
export const PROVISIONAL_DEFAULT_GST_SLAB: GstSlab = 5;

function slugify(name: string): string {
  return name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
}

export function provisionalItemIdFor(spokenName: string): string {
  const slug = slugify(spokenName);
  return `${PROVISIONAL_ITEM_ID_PREFIX}${slug || 'item'}`;
}

export function isProvisionalItemId(itemId: string): boolean {
  return itemId.startsWith(PROVISIONAL_ITEM_ID_PREFIX);
}

/** "kurkure masala" -> "Kurkure Masala". Devanagari is left as spoken. */
export function displayNameForSpokenItem(spokenName: string): string {
  return spokenName
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (/^[a-z]/.test(w) ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

const UNIT_CANONICAL: Record<string, string> = {
  kg: 'Kg',
  kgs: 'Kg',
  kilo: 'Kg',
  ltr: 'Ltr',
  l: 'Ltr',
  litre: 'Ltr',
  liter: 'Ltr',
  pcs: 'Pcs',
  pc: 'Pcs',
  piece: 'Pcs',
  nag: 'Pcs',
  pkt: 'Pkt',
  packet: 'Pkt',
  pack: 'Pkt',
  box: 'Box',
  dabba: 'Box',
  bag: 'Bag',
  bori: 'Bag',
};

export function canonicalProvisionalUnit(unit?: string | null): string {
  if (!unit) return 'Pcs';
  return UNIT_CANONICAL[unit.trim().toLowerCase()] ?? unit.trim();
}

/**
 * Where a provisional line's GST slab came from. DEFAULT is the placeholder 5% (no hint),
 * HINT is the HSN table suggestion (pre-selected but still needs the shopkeeper's tap),
 * GIVEN is a slab that was spoken or passed in.
 */
export type ProvisionalGstSource = 'DEFAULT' | 'HINT' | 'GIVEN';

export type ProvisionalInvoiceLine = InvoiceLineInput & { gstSource: ProvisionalGstSource };

export interface ProvisionalLineParams {
  spokenName: string;
  qty?: number;
  unit?: string | null;
  /** Per-unit rate if spoken ("20 rupaye wala"). */
  unitRate?: number;
  /** Line total if spoken ("kurkure 40"). */
  spokenAmount?: number;
  /** GST/HSN printed on a purchase bill wins over the HSN table suggestion. */
  hsnCode?: string;
  gstSlab?: GstSlab;
}

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}
function round3(v: number): number {
  return Math.round((v + Number.EPSILON) * 1000) / 1000;
}

/**
 * Builds a billable line for an item that is not in the catalog. Price comes from what was said;
 * if nothing was said the rate is 0 and the counter screen asks for a price before billing.
 */
export function buildProvisionalInvoiceLine(params: ProvisionalLineParams): ProvisionalInvoiceLine {
  const name = displayNameForSpokenItem(params.spokenName);
  const unit = canonicalProvisionalUnit(params.unit);
  const qty = params.qty && params.qty > 0 ? round3(params.qty) : 1;
  const hint = suggestKiranaHsnGst(params.spokenName);
  const gstSlab = params.gstSlab ?? hint?.gstSlab ?? PROVISIONAL_DEFAULT_GST_SLAB;
  const gstSource: ProvisionalGstSource =
    params.gstSlab !== undefined ? 'GIVEN' : hint ? 'HINT' : 'DEFAULT';
  const hsnCode = params.hsnCode ?? hint?.hsnCode;

  let rate = 0;
  let overrideLineTotal: number | undefined;
  if (params.unitRate !== undefined && params.unitRate >= 0) {
    rate = round2(params.unitRate);
  } else if (params.spokenAmount !== undefined && params.spokenAmount > 0) {
    rate = round2(params.spokenAmount / qty);
    if (round2(rate * qty) !== round2(params.spokenAmount)) {
      overrideLineTotal = round2(params.spokenAmount);
    }
  }

  return {
    itemId: provisionalItemIdFor(params.spokenName),
    itemName: name,
    tallyItemName: name,
    ...(hsnCode ? { hsnCode } : {}),
    qty,
    unit,
    conversionFactor: 1,
    baseUnit: unit,
    baseQty: qty,
    rate,
    isTaxInclusive: true,
    gstSlab,
    gstSource,
    ...(overrideLineTotal !== undefined ? { overrideLineTotal } : {}),
  };
}

/**
 * The inventory record saved when a bill containing a provisional line is finalized.
 * Works for any line whose item is missing from the catalog (not only `new_` ids).
 */
export function buildStockItemFromLine(
  shopId: string,
  line: Pick<
    InvoiceLineInput,
    'itemId' | 'itemName' | 'tallyItemName' | 'hsnCode' | 'gstSlab' | 'unit' | 'baseUnit' | 'rate' | 'qty' | 'isTaxInclusive' | 'conversionFactor' | 'overrideLineTotal'
  >,
  spokenAlias?: string,
): StockItem {
  const factor = line.conversionFactor ?? 1;
  const perBaseRate =
    line.overrideLineTotal !== undefined && line.qty > 0
      ? round2(line.overrideLineTotal / (line.qty * factor))
      : round2(line.rate / factor);
  const aliases = [spokenAlias, line.itemName]
    .map((a) => a?.trim())
    .filter((a): a is string => Boolean(a));
  return {
    id: line.itemId,
    shopId,
    name: line.itemName,
    tallyName: line.tallyItemName ?? line.itemName,
    ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
    gstSlab: line.gstSlab,
    gstPending: true,
    baseUnit: line.baseUnit ?? line.unit,
    sellingPrice: perBaseRate,
    isTaxInclusive: line.isTaxInclusive,
    isQuickItem: false,
    aliases: [...new Set(aliases.map((a) => a.toLowerCase()))],
    openingStock: 0,
  };
}

export type LineVerificationReason = 'NEW_ITEM' | 'NO_PRICE';

export interface LineVerificationIssue {
  index: number;
  itemName: string;
  reason: LineVerificationReason;
}

/**
 * Bill lines a person must look at before the bill can be finalized: items not yet in the
 * catalog (provisional `new_` ids) and lines that would print as ₹0. Kiran never finalizes a
 * bill with an unverified line, whether it comes from the counter cart, a draft or WhatsApp.
 */
export function linesNeedingVerification(
  lines: ReadonlyArray<Pick<InvoiceLineInput, 'itemId' | 'itemName' | 'qty' | 'rate' | 'overrideLineTotal'>>,
): LineVerificationIssue[] {
  const issues: LineVerificationIssue[] = [];
  lines.forEach((line, index) => {
    const amount = line.overrideLineTotal ?? line.qty * line.rate;
    if (isProvisionalItemId(line.itemId)) {
      issues.push({ index, itemName: line.itemName, reason: 'NEW_ITEM' });
    } else if (!(amount > 0)) {
      issues.push({ index, itemName: line.itemName, reason: 'NO_PRICE' });
    }
  });
  return issues;
}
