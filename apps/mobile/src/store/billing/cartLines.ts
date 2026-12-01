// Cart line build, edit, remove, pakka/kacha split and totals.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { buildStockItemFromLine, calculateGstInvoice, defaultOnPakkaBill, isProvisionalItemId, convertRupeeAmountToQty, resolveUnitPrice, round2, toBaseUnits } from '@kirana/shared';
import type { ProvisionalGstSource, GstInvoiceCalculationResult, InvoiceLineInput, Party, Shop, StockItem } from '@kirana/shared';
import type { CartLine, StockItemWithLive } from '../../types';
import { round3, makeClientId } from './ids';

// ---------------------------------------------------------------------------
// Cart, Multi-Pack UOM & Loose Rupee-to-Weight Billing Logic
// ---------------------------------------------------------------------------

export interface BuildCartLineOptions {
  qty?: number;
  unit?: string;
  /** Loose-item rupee billing (e.g. ₹50 ki cheeni). */
  rupeeAmount?: number;
  rateOverride?: number;
  lineId?: string;
  /** Advisory rate (in rupees) from knowledge recommendations. */
  suggestedRate?: number;
}

/**
 * Builds a `CartLine` from a `StockItem` with exact multi-pack `baseQty` conversion
 * (e.g. 1 Box = 12 Pcs @ ₹220) or loose rupee-to-weight calculation (`₹50 ki cheeni`).
 */
export function buildCartLineFromItem(
  item: StockItem,
  options: BuildCartLineOptions = {},
): CartLine {
  const lineId = options.lineId ?? makeClientId('line');
  const suggestedRatePart =
    options.suggestedRate !== undefined && options.suggestedRate > 0
      ? { suggestedRate: options.suggestedRate }
      : {};

  // Case 1: Loose rupee-amount billing ("₹50 ki cheeni")
  if (options.rupeeAmount !== undefined && options.rupeeAmount > 0) {
    const baseResolved = resolveUnitPrice(item, item.baseUnit);
    const rate = options.rateOverride ?? baseResolved.catalogPrice ?? item.sellingPrice;
    const effectiveRate = rate > 0 ? rate : item.sellingPrice;
    const rupeeCalc = convertRupeeAmountToQty(
      options.rupeeAmount,
      effectiveRate,
      item.baseUnit,
    );

    return {
      lineId,
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName,
      ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
      qty: rupeeCalc.qty,
      unit: item.baseUnit,
      baseUnit: item.baseUnit,
      conversionFactor: 1,
      baseQty: rupeeCalc.qty,
      rate: effectiveRate,
      isTaxInclusive: item.isTaxInclusive,
      gstSlab: item.gstSlab,
      overrideLineTotal: rupeeCalc.lineTotal,
      note: `₹${rupeeCalc.lineTotal} (${rupeeCalc.displayQty})`,
      ...suggestedRatePart,
      onPakkaBill: defaultOnPakkaBill(item),
    };
  }

  // Case 2: Standard base unit OR alternate pack/box unit
  const qty = options.qty ?? 1;
  const requestedUnit = options.unit ?? item.baseUnit;
  const conv = toBaseUnits(qty, requestedUnit, item);
  const resolvedPrice = resolveUnitPrice(item, conv.unit);
  const rate =
    options.rateOverride !== undefined
      ? round2(options.rateOverride)
      : resolvedPrice.catalogPrice > 0
        ? resolvedPrice.catalogPrice
        : resolvedPrice.referencePrice;

  const packNote =
    conv.conversionFactor !== 1
      ? `${conv.qty} ${conv.unit} = ${conv.baseQty} ${conv.baseUnit}`
      : undefined;

  return {
    lineId,
    itemId: item.id,
    itemName: item.name,
    tallyItemName: item.tallyName,
    ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
    qty: conv.qty,
    unit: conv.unit,
    baseUnit: conv.baseUnit,
    conversionFactor: conv.conversionFactor,
    baseQty: conv.baseQty,
    rate,
    isTaxInclusive: item.isTaxInclusive,
    gstSlab: item.gstSlab,
    ...(packNote ? { note: packNote } : {}),
    ...suggestedRatePart,
    onPakkaBill: defaultOnPakkaBill(item),
  };
}

/**
 * Adds a line to the cart, merging quantities when the same `(itemId, unit, rate)`
 * already exists (unless it is a fixed-rupee loose override line).
 */
export function upsertCartLine(cart: readonly CartLine[], incoming: CartLine): CartLine[] {
  if (incoming.overrideLineTotal !== undefined) {
    return [...cart, incoming];
  }

  const idx = cart.findIndex(
    (line) =>
      line.itemId === incoming.itemId &&
      line.unit.toLowerCase() === incoming.unit.toLowerCase() &&
      line.overrideLineTotal === undefined &&
      line.rate === incoming.rate,
  );

  if (idx === -1) {
    return [...cart, incoming];
  }

  const existing = cart[idx];
  const nextQty = round3(existing.qty + incoming.qty);
  const nextBaseQty = round3(nextQty * existing.conversionFactor);
  const updated: CartLine = {
    ...existing,
    qty: nextQty,
    baseQty: nextBaseQty,
    ...(existing.suggestedRate === undefined && incoming.suggestedRate !== undefined
      ? {
          suggestedRate: incoming.suggestedRate,
          ...(incoming.recommendationSource ? { recommendationSource: incoming.recommendationSource } : {}),
          ...(incoming.recommendationReason ? { recommendationReason: incoming.recommendationReason } : {}),
        }
      : {}),
    ...(existing.conversionFactor !== 1
      ? { note: `${nextQty} ${existing.unit} = ${nextBaseQty} ${existing.baseUnit}` }
      : {}),
  };

  return [...cart.slice(0, idx), updated, ...cart.slice(idx + 1)];
}

// ---------------------------------------------------------------------------
// Voice results -> cart (new items, best guesses, spoken corrections)
// ---------------------------------------------------------------------------

export function invoiceLineToCartLine(
  line: InvoiceLineInput & { gstSource?: ProvisionalGstSource },
  flags: {
    isNewItem?: boolean;
    needsCheck?: boolean;
    lineId?: string;
    spokenText?: string;
    suggestedRate?: number;
    recommendationSource?: 'SHOP' | 'GLOBAL';
    recommendationReason?: string;
    /** Defaults to true (pakka); pass `defaultOnPakkaBill(item)` for catalog items. */
    onPakkaBill?: boolean;
    /** The phrase as heard (voice). Shown under the line so the shopkeeper can see what was understood. */
    heardText?: string;
    /** Why the line is flagged for a check (voice). Shown with the Check badge. */
    checkReason?: string;
  } = {},
): CartLine {
  const factor = line.conversionFactor ?? 1;
  const baseQty = line.baseQty ?? round3(line.qty * factor);
  const baseUnit = line.baseUnit ?? line.unit;
  return {
    lineId: flags.lineId ?? makeClientId('line'),
    itemId: line.itemId,
    itemName: line.itemName,
    tallyItemName: line.tallyItemName ?? line.itemName,
    ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
    qty: line.qty,
    unit: line.unit,
    baseUnit,
    conversionFactor: factor,
    baseQty,
    rate: line.rate,
    isTaxInclusive: line.isTaxInclusive,
    gstSlab: line.gstSlab,
    ...(line.overrideLineTotal !== undefined ? { overrideLineTotal: line.overrideLineTotal } : {}),
    ...(factor !== 1 ? { note: `${line.qty} ${line.unit} = ${baseQty} ${baseUnit}` } : {}),
    ...(flags.isNewItem || isProvisionalItemId(line.itemId) ? { isNewItem: true } : {}),
    // A new item's GST is asked at the counter unless it was spoken or passed in (GIVEN).
    ...(flags.isNewItem || isProvisionalItemId(line.itemId)
      ? line.gstSource === 'GIVEN'
        ? {}
        : { gstNeedsPick: true }
      : {}),
    ...(flags.needsCheck ? { needsCheck: true } : {}),
    ...(flags.spokenText?.trim() ? { spokenText: flags.spokenText.trim() } : {}),
    ...(flags.heardText?.trim() ? { heardText: flags.heardText.trim() } : {}),
    ...(flags.checkReason?.trim() ? { checkReason: flags.checkReason.trim() } : {}),
    ...(flags.suggestedRate !== undefined && flags.suggestedRate > 0
      ? { suggestedRate: flags.suggestedRate }
      : {}),
    ...(flags.recommendationSource ? { recommendationSource: flags.recommendationSource } : {}),
    ...(flags.recommendationReason ? { recommendationReason: flags.recommendationReason } : {}),
    onPakkaBill: flags.onPakkaBill ?? true,
  };
}

/** Shopkeeper typed a price for a line (new items arrive at ₹0 if no price was spoken). */
export function setCartLineRate(
  cart: readonly CartLine[],
  lineId: string,
  rate: number,
): CartLine[] {
  if (!Number.isFinite(rate) || rate < 0) return [...cart];
  return cart.map((l) =>
    l.lineId === lineId
      ? { ...l, rate: round2(rate), overrideLineTotal: undefined, needsCheck: false, verified: true }
      : l,
  );
}

/** Shopkeeper typed a quantity for a line. Zero or negative is ignored (use the − button or remove). */
export function setCartLineQty(
  cart: readonly CartLine[],
  lineId: string,
  qty: number,
): CartLine[] {
  if (!Number.isFinite(qty) || qty <= 0) return [...cart];
  const nextQty = round3(qty);
  if (nextQty <= 0) return [...cart];
  return cart.map((line) => {
    // Same quantity: leave the line alone, so a typed total is not thrown away.
    if (line.lineId !== lineId || line.qty === nextQty) return line;
    const nextBaseQty = round3(nextQty * line.conversionFactor);
    return {
      ...line,
      qty: nextQty,
      baseQty: nextBaseQty,
      overrideLineTotal: undefined,
      note:
        line.conversionFactor !== 1
          ? `${nextQty} ${line.unit} = ${nextBaseQty} ${line.baseUnit}`
          : undefined,
    };
  });
}

/**
 * Shopkeeper typed the total for a line. The quantity is kept and the rate becomes total / qty
 * rounded to paise; when that rounding would change the amount, the typed total is kept as is.
 */
export function setCartLineTotal(
  cart: readonly CartLine[],
  lineId: string,
  total: number,
): CartLine[] {
  if (!Number.isFinite(total) || total <= 0) return [...cart];
  const line = cart.find((l) => l.lineId === lineId);
  if (!line || line.qty <= 0) return [...cart];
  const rate = round2(total / line.qty);
  if (rate <= 0) return [...cart];
  const exact = round2(total);
  return setCartLineRate(cart, lineId, rate).map((l) =>
    l.lineId === lineId && round2(l.qty * l.rate) !== exact ? { ...l, overrideLineTotal: exact } : l,
  );
}

/** Shopkeeper picked a GST rate for one line. Does not count as verifying the line. */
export function setCartLineGst(
  cart: readonly CartLine[],
  lineId: string,
  gstSlab: CartLine['gstSlab'],
  hsnCode?: string,
): CartLine[] {
  return cart.map((l) =>
    l.lineId === lineId ? { ...l, gstSlab, gstNeedsPick: false, ...(l.gstGuessed ? { gstGuessed: false } : {}), ...(hsnCode ? { hsnCode } : {}) } : l,
  );
}

/** Lines that would print as ₹0 — the bill cannot be finalized until they have a price. */
export function cartLinesMissingPrice(cart: readonly CartLine[]): CartLine[] {
  return cart.filter((l) => (l.overrideLineTotal ?? l.qty * l.rate) <= 0);
}

/**
 * Adds inventory records for new (provisional) items on a bill being finalized. They are saved
 * with gstPending so the Tally screen asks for their GST rate before export.
 */
export function addMissingItemsForBill(
  shopId: string,
  cart: readonly CartLine[],
  items: readonly StockItemWithLive[],
): StockItemWithLive[] {
  const known = new Set(items.map((i) => i.id));
  const added: StockItemWithLive[] = [];
  for (const line of cart) {
    if (known.has(line.itemId) || !isProvisionalItemId(line.itemId)) continue;
    known.add(line.itemId);
    added.push({ ...buildStockItemFromLine(shopId, line), liveStock: 0 });
  }
  return added.length > 0 ? [...items, ...added] : [...items];
}

export function updateCartLineQty(
  cart: readonly CartLine[],
  lineId: string,
  delta: number,
): CartLine[] {
  const result: CartLine[] = [];
  for (const line of cart) {
    if (line.lineId !== lineId) {
      result.push(line);
      continue;
    }
    const nextQty = round3(line.qty + delta);
    if (nextQty <= 0) continue;
    const nextBaseQty = round3(nextQty * line.conversionFactor);
    result.push({
      ...line,
      qty: nextQty,
      baseQty: nextBaseQty,
      overrideLineTotal: undefined,
      ...(line.conversionFactor !== 1
        ? { note: `${nextQty} ${line.unit} = ${nextBaseQty} ${line.baseUnit}` }
        : { note: undefined }),
    });
  }
  return result;
}

export function removeCartLine(cart: readonly CartLine[], lineId: string): CartLine[] {
  return cart.filter((line) => line.lineId !== lineId);
}

/** Moves one cart line to the pakka (GST) side or to the kacha side. */
export function setCartLineOnPakkaBill(
  cart: readonly CartLine[],
  lineId: string,
  onPakkaBill: boolean,
): CartLine[] {
  return cart.map((line) => (line.lineId === lineId ? { ...line, onPakkaBill } : line));
}

/** Amount the shopkeeper charges for a line before any GST (what kacha lines are billed at). */
export function cartLineAmount(line: CartLine): number {
  return line.overrideLineTotal !== undefined
    ? line.overrideLineTotal
    : round2(line.qty * line.rate);
}

// A cart line saved before the flag existed has no `onPakkaBill`: treat it as pakka (the old behaviour).
export function cartPakkaLines(cart: readonly CartLine[]): CartLine[] {
  return cart.filter((line) => line.onPakkaBill !== false);
}

export function cartKachaLines(cart: readonly CartLine[]): CartLine[] {
  return cart.filter((line) => line.onPakkaBill === false);
}

/** Total of the kacha (not on GST bill) lines. */
export function cartKachaTotal(cart: readonly CartLine[]): number {
  return round2(cartKachaLines(cart).reduce((sum, line) => sum + cartLineAmount(line), 0));
}

export function cartLinesToInvoiceInputs(cart: readonly CartLine[]): InvoiceLineInput[] {
  return cart.map((line) => ({
    itemId: line.itemId,
    itemName: line.itemName,
    tallyItemName: line.tallyItemName,
    ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
    qty: line.qty,
    unit: line.unit,
    conversionFactor: line.conversionFactor,
    baseUnit: line.baseUnit,
    baseQty: line.baseQty,
    rate: line.rate,
    isTaxInclusive: line.isTaxInclusive,
    gstSlab: line.gstSlab,
    ...(line.overrideLineTotal !== undefined
      ? { overrideLineTotal: line.overrideLineTotal }
      : {}),
  }));
}

/**
 * Computes full on-device GST breakup (CGST/SGST vs IGST, Composition/Non-GST,
 * HSN summary, and +/-₹0.50 round-off) 100% offline via `@kirana/shared`.
 */
export function computeCartTotals(
  cart: readonly CartLine[],
  shop: Shop,
  party?: Pick<Party, 'stateCode' | 'gstin'> | null,
): GstInvoiceCalculationResult {
  // Only the pakka (GST) lines are on the GST bill; kacha lines are totalled separately.
  return calculateGstInvoice(cartLinesToInvoiceInputs(cartPakkaLines(cart)), {
    gstMode: shop.gstMode,
    shopStateCode: shop.stateCode,
    partyStateCode: party?.stateCode,
    partyGstin: party?.gstin,
    enableRoundOff: true,
  });
}
