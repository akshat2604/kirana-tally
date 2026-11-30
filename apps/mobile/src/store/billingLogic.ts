import {
  analyzeSpokenPack,
  buildProvisionalInvoiceLine,
  buildStockItemFromLine,
  calculateGstInvoice,
  type GstSlab,
  type ProvisionalGstSource,
  cleanSpokenItemName,
  defaultOnPakkaBill,
  extractSpokenRate,
  isProvisionalItemId,
  linesNeedingVerification,
  convertRupeeAmountToQty,
  getIndianFinancialYear,
  inferPricingFromSpokenAmount,
  matchCatalogItem,
  matchParty,
  mergeParties,
  mergeStockItems,
  nextInvoiceNumber,
  parseIndianQuantity,
  reconcileKachaBillLines,
  resolveUnitPrice,
  round2,
  toBaseUnits,
  type FinalizedInvoice,
  type GstInvoiceCalculationResult,
  type InvoiceChannel,
  type InvoiceLineInput,
  type KachaBillPriceHint,
  type MergeRecord,
  type Party,
  type PaymentMode,
  type ReceiptVoucher,
  type Shop,
  type StockItem,
  type TallySyncEvent,
  COMMON_UNITS,
  canonicalUnitSpelling,
  sameUnit,
} from '@kirana/shared';
import type {
  BillingFinalizeOptions,
  CartLine,
  ClarificationRequest,
  CreateItemPayload,
  CreatePartyPayload,
  DeviceRole,
  KachaSlip,
  Language,
  LocalCounterSequence,
  MobileDraft,
  PartyWithLive,
  PendingSyncInvoice,
  PendingSyncReceipt,
  RecordReceiptPayload,
  StockItemWithLive,
  UnreadNote,
} from '../types';
import type { ParseAiResponse, VoiceCartContextLine, VoiceLineResult } from '../services/api';

// ---------------------------------------------------------------------------
// Read-Only Staff Role Guard
// ---------------------------------------------------------------------------

export class ReadOnlyStaffError extends Error {
  readonly code = 'READ_ONLY_FORBIDDEN';

  constructor(
    message = 'Read-Only Staff devices cannot create or modify bills, stock, drafts, or khata.',
  ) {
    super(message);
    this.name = 'ReadOnlyStaffError';
  }
}

/**
 * Returns true only for the shop's single Primary Counter device.
 * Unlimited Read-Only Staff devices may search stock, prices, and udhaar balances
 * but are strictly prevented from writing or confirming bills.
 */
export function canWrite(role: DeviceRole | null | undefined): boolean {
  return role === 'PRIMARY_COUNTER';
}

export function assertCanWrite(role: DeviceRole | null | undefined): void {
  if (!canWrite(role)) {
    throw new ReadOnlyStaffError();
  }
}

// ---------------------------------------------------------------------------
// ID & Rounding Utilities
// ---------------------------------------------------------------------------

function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export function makeClientId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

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

export function cartToVoiceContext(cart: readonly CartLine[]): VoiceCartContextLine[] {
  return cart.map((l) => ({ itemId: l.itemId, itemName: l.itemName, qty: l.qty, unit: l.unit }));
}

function normName(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/** Finds the cart lines a spoken correction refers to (by item id, else by name). */
function cartLinesForTarget(cart: readonly CartLine[], v: VoiceLineResult): CartLine[] {
  const id = v.targetItemId ?? v.line?.itemId;
  const byId = id ? cart.filter((l) => l.itemId === id) : [];
  if (byId.length > 0 || !v.itemText) return byId;
  const spoken = normName(v.itemText);
  if (!spoken) return [];
  return cart.filter((l) => {
    const name = normName(l.itemName);
    return name.includes(spoken) || spoken.includes(name);
  });
}

export interface VoiceCartChange {
  cart: CartLine[];
  added: number;
  updated: number;
  removed: number;
  newItems: number;
}

/**
 * Applies one recording's lines to the counter cart, in order:
 * ADD appends (merging qty like a tap would), SET replaces the item's existing line(s) with the
 * corrected one, REMOVE deletes the item's line(s).
 */
export function applyVoiceLinesToCart(
  cart: readonly CartLine[],
  voiceLines: readonly VoiceLineResult[],
  items: readonly StockItem[] = [],
): VoiceCartChange {
  let next = [...cart];
  let added = 0;
  let updated = 0;
  let removed = 0;
  let newItems = 0;

  for (const v of voiceLines) {
    if (v.action === 'REMOVE') {
      const targets = cartLinesForTarget(next, v);
      if (targets.length > 0) {
        next = next.filter((l) => !targets.includes(l));
        removed += 1;
      }
      continue;
    }
    if (!v.line) continue;
    const catalogItem = items.find((i) => i.id === v.line?.itemId);
    const cartLine = invoiceLineToCartLine(v.line, {
      isNewItem: v.isNewItem,
      needsCheck: v.guessed,
      spokenText: v.itemText,
      heardText: v.rawText,
      ...(v.guessed && v.reason ? { checkReason: v.reason } : {}),
      ...(catalogItem ? { onPakkaBill: defaultOnPakkaBill(catalogItem) } : {}),
      ...(v.suggestedRate !== undefined && v.suggestedRate > 0
        ? { suggestedRate: v.suggestedRate }
        : {}),
      ...(v.recommendationSource ? { recommendationSource: v.recommendationSource } : {}),
      ...(v.recommendationReason ? { recommendationReason: v.recommendationReason } : {}),
    });
    if (cartLine.isNewItem) newItems += 1;

    if (v.action === 'SET') {
      const targets = cartLinesForTarget(next, v);
      if (targets.length > 0) {
        const at = next.indexOf(targets[0]!);
        const keepFlags = targets[0]!;
        const replacement: CartLine = {
          ...cartLine,
          // A corrected qty without a new price keeps the price already agreed for this line.
          ...(cartLine.rate === 0 && keepFlags.rate > 0 ? { rate: keepFlags.rate } : {}),
        };
        next = next.filter((l) => !targets.includes(l));
        next.splice(at, 0, replacement);
        updated += 1;
        continue;
      }
    }
    next = upsertCartLine(next, cartLine);
    added += 1;
  }
  return { cart: next, added, updated, removed, newItems };
}

/**
 * A queued recording that was replayed after its bill had moved on can still join the open bill.
 * Added lines arrive as checks (`needsCheck`). Corrections (SET / REMOVE) and unused words are not
 * applied; they become "Not understood" notes so the shopkeeper decides.
 */
export function applyLateVoiceResult(
  cart: readonly CartLine[],
  notes: readonly UnreadNote[],
  result: ParseAiResponse,
  items: readonly StockItem[] = [],
): { cart: CartLine[]; notes: UnreadNote[] } {
  const voiceLines = result.voiceLines ?? [];
  const adds = voiceLines.filter((v) => v.action === 'ADD');
  const applied = applyVoiceLinesToCart(cart, adds, items).cart;
  const nextCart = applied.map((line) => {
    const prev = cart.find((c) => c.lineId === line.lineId);
    return prev === line ? line : { ...line, needsCheck: true };
  });

  const correctionTexts = voiceLines
    .filter((v) => v.action !== 'ADD')
    .map((v) => v.rawText ?? v.itemText)
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '');
  const unusedTexts = (result.unreadText ?? []).filter((text) => text.trim() !== '');
  const newNotes: UnreadNote[] = [...correctionTexts, ...unusedTexts].map((text) => ({
    id: makeClientId('unread'),
    text,
  }));
  return { cart: nextCart, notes: [...notes, ...newNotes] };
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
    l.lineId === lineId ? { ...l, gstSlab, gstNeedsPick: false, ...(hsnCode ? { hsnCode } : {}) } : l,
  );
}

/**
 * Points a cart line at a catalog item the shopkeeper picked in the product search (a voice line
 * that was a new item or a guess). Qty, and any price already on the line, stay. The item brings
 * its GST, HSN and base unit (or the matching alternate pack unit). The line counts as verified:
 * the shopkeeper chose it.
 */
export function chooseCatalogItemForLine(
  cart: readonly CartLine[],
  lineId: string,
  item: StockItem,
): CartLine[] {
  return cart.map((l) => {
    if (l.lineId !== lineId) return l;
    const alt =
      l.unit.toLowerCase() !== item.baseUnit.toLowerCase()
        ? item.alternateUnits?.find((a) => a.unit.toLowerCase() === l.unit.toLowerCase())
        : undefined;
    const factor = alt ? alt.conversionFactor : 1;
    const priceFromItem = alt ? alt.sellingPrice : item.sellingPrice;
    const next: CartLine = {
      ...l,
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName ?? item.name,
      gstSlab: item.gstSlab,
      unit: alt ? alt.unit : item.baseUnit,
      baseUnit: item.baseUnit,
      conversionFactor: factor,
      baseQty: round3(l.qty * factor),
      rate: l.rate > 0 ? l.rate : priceFromItem,
      verified: true,
      needsCheck: false,
      gstNeedsPick: false,
    };
    delete next.isNewItem;
    delete next.checkReason;
    delete next.note;
    if (item.hsnCode) next.hsnCode = item.hsnCode;
    else delete next.hsnCode;
    return next;
  });
}

/**
 * Turns a cart line into a new product with the name the shopkeeper typed. Qty and price stay. The
 * line counts as verified (the shopkeeper made it), but its GST is still asked before the bill.
 */
export function newProductForCartLine(
  cart: readonly CartLine[],
  lineId: string,
  name: string,
): CartLine[] {
  const spoken = name.trim().replace(/\s+/g, ' ');
  if (!spoken) return [...cart];
  return cart.map((l) => {
    if (l.lineId !== lineId) return l;
    const built = buildProvisionalInvoiceLine({ spokenName: spoken, qty: l.qty, unit: l.unit });
    const fresh = invoiceLineToCartLine(
      {
        ...built,
        rate: l.rate,
        ...(l.overrideLineTotal !== undefined ? { overrideLineTotal: l.overrideLineTotal } : {}),
      },
      {
        lineId: l.lineId,
        isNewItem: true,
        onPakkaBill: l.onPakkaBill,
        ...(l.spokenText ? { spokenText: l.spokenText } : {}),
        ...(l.heardText ? { heardText: l.heardText } : {}),
      },
    );
    return { ...fresh, verified: true };
  });
}

/** Indian digit grouping for whole rupees: 1000 -> 1,000; 100000 -> 1,00,000. */
function groupIndianDigits(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const head = intPart.slice(0, -3);
  const tail = intPart.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** `₹10,000`, `₹1,00,000`, `₹49.5` -> `₹49.50`. Two decimals only when there are paise. */
export function formatInrAmount(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(round2(safe));
  const whole = Math.floor(abs);
  const paise = Math.round((abs - whole) * 100);
  const wholeText = groupIndianDigits(String(whole));
  const paiseText = paise === 0 ? '' : `.${String(paise).padStart(2, '0')}`;
  return `${sign}₹${wholeText}${paiseText}`;
}

const UNIT_WORDS: Record<string, { en: string; hi: string }> = {
  kg: { en: 'kg', hi: 'किलो' },
  kgs: { en: 'kg', hi: 'किलो' },
  l: { en: 'L', hi: 'लीटर' },
  ltr: { en: 'L', hi: 'लीटर' },
  litre: { en: 'L', hi: 'लीटर' },
  liter: { en: 'L', hi: 'लीटर' },
  pcs: { en: 'pcs', hi: 'नग' },
  pc: { en: 'pcs', hi: 'नग' },
  nos: { en: 'pcs', hi: 'नग' },
  pkt: { en: 'pkt', hi: 'पैकेट' },
  packet: { en: 'pkt', hi: 'पैकेट' },
};

/** Unit as the shopkeeper reads it: kg / L / pcs / pkt (Hindi: किलो / लीटर / नग / पैकेट). */
export function unitWord(unit: string, lang: Language): string {
  const known = UNIT_WORDS[unit.trim().toLowerCase()];
  return known ? known[lang === 'hi' ? 'hi' : 'en'] : unit;
}

/**
 * The line's sum in one row, e.g. `2 kg × ₹5,000/kg = ₹10,000`. Quantity keeps up to three
 * decimals; the amount is the line's own amount (so a loose rupee line shows its typed total).
 */
export function lineMathText(line: CartLine, lang: Language = 'en'): string {
  const unit = unitWord(line.unit, lang);
  const qty = String(round3(line.qty));
  const rate = formatInrAmount(line.rate);
  const amount = formatInrAmount(cartLineAmount(line));
  return `${qty} ${unit} × ${rate}/${unit} = ${amount}`;
}

/** Shopkeeper looked at a New / Check line and accepts it as it is. */
export function verifyCartLine(cart: readonly CartLine[], lineId: string): CartLine[] {
  return cart.map((l) => (l.lineId === lineId ? { ...l, needsCheck: false, verified: true } : l));
}

/**
 * The word the shopkeeper spoke, to save as an alias of the catalog item a best guess was
 * verified as, so the next "tea" matches directly. Undefined when nothing should be taught:
 * no spoken name, a provisional (new) item, a different item, more than 3 words, a pure number,
 * or a word the item already answers to.
 */
export function aliasToTeach(line: CartLine, item: StockItem | undefined): string | undefined {
  if (!line.spokenText || !item) return undefined;
  if (line.itemId !== item.id || isProvisionalItemId(item.id)) return undefined;
  const spoken = normName(line.spokenText);
  const words = spoken.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > 3) return undefined;
  if (!/\p{L}/u.test(spoken)) return undefined;
  if (words.every((w) => /^\d+$/.test(w))) return undefined;
  const known = [item.name, item.tallyName ?? '', ...item.aliases].map(normName);
  if (known.includes(spoken)) return undefined;
  return spoken;
}

/**
 * Lines that block "Make bill": new items and AI guesses nobody has verified yet, and any line
 * that would print as ₹0 (verified or not).
 */
export function cartLinesNeedingVerification(cart: readonly CartLine[]): CartLine[] {
  return cart.filter(
    (l) =>
      (l.overrideLineTotal ?? l.qty * l.rate) <= 0 ||
      ((l.isNewItem || l.needsCheck) && !l.verified) ||
      Boolean(l.gstNeedsPick),
  );
}

/**
 * "Make bill" is allowed only when no line needs a check and no "Not understood" note is open.
 */
export function canMakeBill(cart: readonly CartLine[], notes: readonly UnreadNote[]): boolean {
  return cartLinesNeedingVerification(cart).length === 0 && notes.length === 0;
}

export type DraftCheck =
  | { kind: 'KACHA_UNTAGGED'; count: number }
  | { kind: 'UNCLEAR_ITEMS'; count: number }
  | { kind: 'CUSTOMER' }
  | { kind: 'NEW_ITEM'; name: string }
  | { kind: 'NO_PRICE'; name: string }
  | { kind: 'GST_NOT_APPROVED'; name: string };

/** Where a draft line's GST rate came from (set by the server on the drafts routes). */
export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';

/** GST fields the drafts routes add to each line (absent on offline cart-built drafts). */
export interface DraftLineGstFields {
  gstSource?: DraftGstSource;
  gstApproved?: boolean;
}

/** Translation key for the small source word shown next to a draft line's GST rate. */
export function draftGstSourceKey(
  source: DraftGstSource | undefined,
): 'draftGstSourceTally' | 'draftGstSourceKnowledge' | 'draftGstSourceSuggested' | 'draftGstSourceUnknown' {
  switch (source) {
    case 'KNOWLEDGE':
      return 'draftGstSourceKnowledge';
    case 'SUGGESTED':
      return 'draftGstSourceSuggested';
    case 'UNKNOWN':
      return 'draftGstSourceUnknown';
    default:
      return 'draftGstSourceTally';
  }
}

/**
 * Local mirror of the server's approve-GST action: the line takes the chosen slab and is approved.
 * Other lines and the rest of the draft are unchanged.
 */
export function approveDraftLineGstLocally(
  draft: MobileDraft,
  lineIndex: number,
  gstSlab: number,
): MobileDraft {
  return {
    ...draft,
    lines: draft.lines.map((l, i) =>
      i === lineIndex
        ? ({ ...l, gstSlab, gstApproved: true } as MobileDraft['lines'][number])
        : l,
    ),
  };
}

/**
 * What still needs a person's check before a draft can become a bill (same rule as the server's
 * `draftVerificationChecks`). New items in a draft are verified by "Edit in Cart". A line whose GST
 * came from knowledge or a suggestion must be approved by the owner first.
 */
export function draftVerificationChecks(draft: MobileDraft): DraftCheck[] {
  const checks: DraftCheck[] = [];
  const kacha = draft.kachaBillResult;
  if (kacha && !kacha.isGstReady) {
    const count = kacha.lines.filter((l) => l.status !== 'AUTO_RESOLVED').length;
    checks.push({ kind: 'KACHA_UNTAGGED', count });
  } else if (!kacha && draft.lineClarifications?.length) {
    checks.push({ kind: 'UNCLEAR_ITEMS', count: draft.lineClarifications.length });
  }
  if (draft.partyCandidateIds?.length) checks.push({ kind: 'CUSTOMER' });
  for (const issue of linesNeedingVerification(draft.lines)) {
    checks.push(
      issue.reason === 'NEW_ITEM'
        ? { kind: 'NEW_ITEM', name: issue.itemName }
        : { kind: 'NO_PRICE', name: issue.itemName },
    );
  }
  for (const line of draft.lines as Array<MobileDraft['lines'][number] & DraftLineGstFields>) {
    // DEFAULT/HINT/GIVEN are the shared provisional-item GST sources (counter ask), not draft sources.
    const provisionalSource = (['DEFAULT', 'HINT', 'GIVEN'] as string[]).includes(String(line.gstSource));
    if (line.gstSource && !provisionalSource && line.gstSource !== 'ITEM' && line.gstApproved !== true) {
      checks.push({ kind: 'GST_NOT_APPROVED', name: line.itemName });
    }
  }
  return checks;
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

/** Check reason set when a line's unit is not the item's own unit or an alternate unit of it. */
export const UNIT_DIFFERS_CHECK_REASON = "Unit differs from the item's unit";

/** The fields of a bill line (cart or kacha draft) that a unit change touches. */
export interface UnitEditableLine {
  qty: number;
  rate: number;
  unit: string;
  baseUnit?: string;
  conversionFactor?: number;
  baseQty?: number;
  overrideLineTotal?: number;
  needsCheck?: boolean;
  checkReason?: string;
  note?: string;
}

/**
 * Shopkeeper names the unit of a line ("bag", "kg", "dozen", or any typed word). The quantity is
 * never converted: a bag is written as bag. An item's own alternate unit (e.g. 1 Bag = 30 Kg)
 * takes that unit's price and pack conversion. Any other unit is kept as typed and flagged to check.
 */
export function changeLineUnit<T extends UnitEditableLine>(
  line: T,
  unitText: string,
  item?: { baseUnit: string; alternateUnits?: readonly { unit: string; conversionFactor: number; sellingPrice: number }[] },
): T {
  const typed = unitText.trim();
  if (!typed) return line;
  const baseUnit = line.baseUnit ?? item?.baseUnit ?? line.unit;
  const alt = item?.alternateUnits?.find((a) => sameUnit(a.unit, typed));
  const unit = alt ? alt.unit : (canonicalUnitSpelling(typed) ?? typed);
  // A unit mismatch flag set by an earlier unit change is re-decided here; any other check stays.
  const ownFlag = line.checkReason === UNIT_DIFFERS_CHECK_REASON;
  const { checkReason: _reason, needsCheck: _check, ...rest } = line;
  const keptCheck = ownFlag ? {} : { needsCheck: line.needsCheck, checkReason: line.checkReason };
  const base = { ...rest, ...keptCheck, unit, baseUnit, overrideLineTotal: undefined, note: undefined };

  if (alt) {
    const baseQty = round3(line.qty * alt.conversionFactor);
    return {
      ...base,
      rate: alt.sellingPrice,
      conversionFactor: alt.conversionFactor,
      baseQty,
      note: `${line.qty} ${unit} = ${baseQty} ${baseUnit}`,
    } as T;
  }
  if (sameUnit(unit, baseUnit)) {
    return { ...base, conversionFactor: 1, baseQty: line.qty } as T;
  }
  return {
    ...base,
    conversionFactor: 1,
    baseQty: line.qty,
    needsCheck: true,
    checkReason: UNIT_DIFFERS_CHECK_REASON,
  } as T;
}

/**
 * Unit choices for a line's Unit row: the item's own base unit and alternate units first, then
 * the common units. Synonyms are shown once (sameUnit).
 */
export function unitChipsForItem(
  item?: { baseUnit: string; alternateUnits?: readonly { unit: string }[] },
): string[] {
  const own = item ? [item.baseUnit, ...(item.alternateUnits ?? []).map((a) => a.unit)] : [];
  const chips: string[] = [];
  for (const unit of [...own, ...COMMON_UNITS]) {
    if (!chips.some((c) => sameUnit(c, unit))) chips.push(unit);
  }
  return chips;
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

// ---------------------------------------------------------------------------
// Barcode Matching (Primary + Alternate Pack Barcodes)
// ---------------------------------------------------------------------------

export interface BarcodeMatchResult {
  item: StockItemWithLive;
  unit: string;
  conversionFactor: number;
  rate: number;
}

export function findItemByBarcode(
  rawCode: string,
  items: readonly StockItemWithLive[],
): BarcodeMatchResult | null {
  const code = rawCode.trim().toLowerCase();
  if (!code) return null;

  for (const item of items) {
    if (item.barcode && item.barcode.trim().toLowerCase() === code) {
      return {
        item,
        unit: item.baseUnit,
        conversionFactor: 1,
        rate: item.sellingPrice,
      };
    }

    const matchedAlt = item.alternateUnits?.find(
      (alt) => alt.barcode && alt.barcode.trim().toLowerCase() === code,
    );
    if (matchedAlt) {
      return {
        item,
        unit: matchedAlt.unit,
        conversionFactor: matchedAlt.conversionFactor,
        rate: matchedAlt.sellingPrice,
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// On-Device Hindi / Mewari Voice & Quick Text Parser (Offline Capable!)
// ---------------------------------------------------------------------------

export interface QuickOrderParseResult {
  lines: CartLine[];
  /** Customer set automatically: a cue word ("khata", "ji", ...) or an exact name, and a strong match. */
  matchedParty?: PartyWithLive;
  /** Customers the speaker may mean (max 2). Shown as tappable chips; never set automatically. */
  partySuggestions: PartyWithLive[];
  /** Clean customer name extracted from an explicit party cue when no existing party matched. */
  unknownPartyName?: string;
  /** Payment mode detected from utterance keywords (CREDIT or UPI). */
  paymentMode?: PaymentMode;
  clarifications: ClarificationRequest[];
  unmatchedClauses: string[];
}

export type QuickOrderResult = QuickOrderParseResult;

/** Same strength the server uses for an automatic customer (see gemini.ts AUTO_PARTY_SCORE). */
export const AUTO_PARTY_SCORE = 0.85;
/** Same bar the server uses to call a spoken word "an item" (see gemini.ts looksLikeCatalogItem). */
const ITEM_LIKE_SCORE = 0.7;

/** Cue words that say "this is a customer / khata" (Latin and Devanagari). Mirrors gemini.ts. */
export const PARTY_CUE_RE =
  /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी)(?![\p{L}\p{M}])/iu;

/** Words that carry no name when a customer clause is reduced to the name ("Ramesh ji ke khate mein"). */
const PARTY_FILLER_RE =
  /^(?:ke|ka|ki|ko|mein|me|men|par|pe|liye|likho|likh|lo|do|dena|bill|khata|khate|khaate|udhaar|udhar|naam|ji|bhai|bhaiya|seth|account|for|party|customer|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी|में|के|का|की|को)$/iu;

const CREDIT_MODE_RE =
  /\b(?:udhaar|udhar|khata|khate|baaki|baki|credit)\b|उधार|खाता|खाते|बाकी/i;
const UPI_MODE_RE = /\b(?:upi|phonepe|gpay|google\s*pay|paytm)\b/i;
const PAYMENT_ONLY_WORD_RE =
  /^(?:udhaar|udhar|khata|khate|khaate|baaki|baki|credit|upi|phonepe|gpay|google|pay|paytm|cash|nakad|mein|me|men|par|pe|se|ko|ka|ki|ke|likho|likh|karo|kardo|kar|do|de|dena|lo|mode|payment|उधार|खाता|खाते|बाकी|में|पर|से|नकद)$/iu;

function normalizePartyText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** True when the spoken words are plausibly a catalog item (an item always wins over a customer). */
export function isItemLikeText(text: string, items: readonly StockItem[]): boolean {
  if (items.length === 0) return false;
  const match = matchCatalogItem(text, items);
  return match.decision === 'AUTO_MATCH' || match.candidates.some((c) => c.score >= ITEM_LIKE_SCORE);
}

/**
 * The customer name a clause speaks, or undefined when the clause is not a customer reference.
 * "for Ramesh", "party Sharma" and any cue-word clause without digits ("Ramesh ji ke khate mein")
 * name a customer, unless the words could be a catalog item (then they stay an item).
 */
export function partyNameFromClause(clause: string, items: readonly StockItem[]): string | undefined {
  const prefix = clause.match(/^(?:for|party|customer|grahak|ग्राहक)\s+(.+)$/i);
  let name: string | undefined;
  if (prefix) {
    name = prefix[1]
      .trim()
      .split(/\s+/)
      .filter((w) => w && !PARTY_FILLER_RE.test(w))
      .join(' ');
  } else {
    if (!PARTY_CUE_RE.test(clause) || /\d/.test(clause)) return undefined;
    name = clause
      .split(/\s+/)
      .filter((w) => w && !PARTY_FILLER_RE.test(w))
      .join(' ');
  }
  if (!name || /\d/.test(name) || !/\p{L}/u.test(name)) return undefined;
  if (isItemLikeText(name, items)) return undefined;
  return name;
}

export type QuickPartyDecision =
  | { kind: 'AUTO'; party: PartyWithLive }
  | { kind: 'SUGGEST'; parties: PartyWithLive[] }
  | { kind: 'NONE' };

/**
 * Customer rule for the phone's offline parser: set the customer automatically only when the
 * match is AUTO_MATCH with a strong score AND the clause has a cue word or the spoken name is
 * exactly the party's name or alias. Otherwise the candidates are suggestions.
 */
export function resolveQuickOrderParty(
  clause: string,
  spokenName: string,
  parties: readonly PartyWithLive[],
): QuickPartyDecision {
  const match = matchParty(spokenName, parties, { clarifyThreshold: 0.65 });
  if (match.candidates.length === 0) return { kind: 'NONE' };
  const best = match.bestMatch as PartyWithLive | undefined;
  const score = best ? (match.candidates.find((c) => c.item === best)?.score ?? 0) : 0;
  const strong = match.decision === 'AUTO_MATCH' && best !== undefined && score >= AUTO_PARTY_SCORE;
  const key = normalizePartyText(spokenName);
  const exactName =
    best !== undefined &&
    [best.name, best.tallyName, ...best.aliases].some((n) => Boolean(n) && normalizePartyText(n) === key);
  if (best && strong && (PARTY_CUE_RE.test(clause) || exactName)) {
    return { kind: 'AUTO', party: best };
  }
  return {
    kind: 'SUGGEST',
    parties: match.candidates.slice(0, 2).map((c) => c.item as PartyWithLive),
  };
}

/** A size such as "16 mm area" keeps its number in the name. Mirrors DIMENSION_RE in apps/api gemini.ts. */
const OFFLINE_DIMENSION_RE = /\b\d+(?:\.\d+)?\s*(?:mm|cm|inch|inches|ft|feet|m)\b/i;
/** Weight or pack words: a number next to one of these is a quantity, not a size. Mirrors the server. */
const OFFLINE_WEIGHT_OR_PACK_RE =
  /\b(?:kg|kilo|gram|gm|g|ml|ltr|l|litre|liter|pcs|pc|packet|pkt|box|bag|bottle|dozen|darjan)\b/i;
/** "fortune tel 2 peti": a count right after a pack word at the end of the clause. */
const TRAILING_PACK_COUNT_RE =
  /^(?:(?:ek|ik|एक)\s+)?(.*\S)\s+(\d+(?:\.\d+)?)\s+(peti|pet|box|dabba|pkt|packet|pack|bag|bori|carton|dozen|darjan|bottle)\s*$/i;

/**
 * Moves a count after a pack word to the front, dropping a leading "ek" (one), which the count replaces:
 * "ek fortune tel 2 peti" -> "2 peti fortune tel".
 */
function movePackCountFirst(clause: string): string {
  const m = TRAILING_PACK_COUNT_RE.exec(clause);
  return m ? `${m[2]} ${m[3]} ${m[1]}` : clause;
}

export function parseQuickOrderText(
  text: string,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[] = [],
): QuickOrderParseResult {
  const lines: CartLine[] = [];
  const clarifications: ClarificationRequest[] = [];
  const unmatchedClauses: string[] = [];
  const partySuggestions: PartyWithLive[] = [];
  let matchedParty: PartyWithLive | undefined;
  let unknownPartyName: string | undefined;

  const paymentMode: PaymentMode | undefined = CREDIT_MODE_RE.test(text)
    ? 'CREDIT'
    : UPI_MODE_RE.test(text)
      ? 'UPI'
      : undefined;

  const splitClauses = text
    .split(/(?:,|\n|\band\b|\baur\b|और)+/i)
    .map((c) => c.trim())
    .filter(Boolean);
  // A rate-only clause ("60 rupees per kg" after "chawal 3 kilo,") prices the clause before it.
  const clauses: string[] = [];
  for (const c of splitClauses) {
    const rateOnly = extractSpokenRate(c);
    if (rateOnly && !rateOnly.remainingText && clauses.length > 0) {
      clauses[clauses.length - 1] = `${clauses[clauses.length - 1]} ${c}`;
    } else {
      clauses.push(c);
    }
  }

  // The spoken item words of the clause being parsed. Saved on each line as spokenText so that
  // Verify can teach the shop's word as an alias (aliasToTeach), as it does for voice lines.
  let spokenItem: string | undefined;
  const pushLine = (line: CartLine) => {
    lines.push(spokenItem && !line.spokenText ? { ...line, spokenText: spokenItem } : line);
  };

  for (const rawClause of clauses) {
    const clause = movePackCountFirst(rawClause);
    spokenItem = undefined;
    const hasDigitsOrQty =
      /\d/.test(clause) ||
      Boolean(parseIndianQuantity(clause)) ||
      Boolean(extractSpokenRate(clause)) ||
      analyzeSpokenPack(clause).hasMeasure;

    // A pure payment-mode clause ("udhaar", "khata mein", "upi") sets paymentMode without
    // creating a bogus provisional item.
    if (!hasDigitsOrQty && (CREDIT_MODE_RE.test(clause) || UPI_MODE_RE.test(clause))) {
      const words = normalizePartyText(clause).split(' ').filter(Boolean);
      if (words.length > 0 && words.every((w) => PAYMENT_ONLY_WORD_RE.test(w))) {
        continue;
      }
    }

    // A customer clause ("for Ramesh", "customer Rahul", "Sharma ji ke naam") is never an item.
    const partyName = !hasDigitsOrQty ? partyNameFromClause(clause, items) : undefined;
    if (partyName) {
      const decision =
        parties.length > 0
          ? resolveQuickOrderParty(clause, partyName, parties)
          : { kind: 'NONE' as const };
      if (decision.kind === 'AUTO') {
        matchedParty ??= decision.party;
        continue;
      }
      if (decision.kind === 'SUGGEST') {
        for (const p of decision.parties) {
          if (partySuggestions.length < 2 && !partySuggestions.some((s) => s.id === p.id)) {
            partySuggestions.push(p);
          }
        }
        continue;
      }
      // Explicit party cue with no matching existing party: offer as unknownPartyName for 1-tap add
      // and do NOT turn it into a provisional new item.
      unknownPartyName ??= partyName;
      continue;
    }

    // Bare customer name without cue ("2 maggi, Ramesh"): if it matches an existing party and
    // does not strongly match a catalog item, suggest the party instead of creating `new_ramesh`.
    if (!hasDigitsOrQty && parties.length > 0 && !isItemLikeText(clause, items)) {
      const barePartyMatch = matchParty(clause, parties, { clarifyThreshold: 0.65 });
      if (barePartyMatch.candidates.length > 0) {
        for (const c of barePartyMatch.candidates.slice(0, 2)) {
          const p = c.item as PartyWithLive;
          if (partySuggestions.length < 2 && !partySuggestions.some((s) => s.id === p.id)) {
            partySuggestions.push(p);
          }
        }
        continue;
      }
    }

    // "one sugar ₹500" / "one sugar bag 5000 rupees": match the item without "one"/"bag" and
    // price it by the amount (or as the item's own Bag/Box pack).
    // A per-unit rate ("kaju 250 gram 1000 rupaye kilo", "cheeni 44 ke bhav se") is a price per
    // unit, not an amount, and is kept out of the item name. The rest of the clause is matched as usual.
    const rate = extractSpokenRate(clause);
    const workClause = rate ? rate.remainingText : clause;
    const amountMatch = rate
      ? null
      : clause.match(
          /(?:₹|rs\.?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:rupees?|rupaye|rupay|rs|₹|रुपये|रुपए)|\s(\d{2,}(?:\.\d+)?)\s*$/i,
        );
    const pack = analyzeSpokenPack(clause);
    if (amountMatch && !pack.hasMeasure) {
      const amount = Number(amountMatch[1] ?? amountMatch[2] ?? amountMatch[3]);
      const name = analyzeSpokenPack(clause.replace(amountMatch[0], ' ')).withoutPack;
      spokenItem = name;
      const found = name && amount > 0 ? matchCatalogItem(name, items) : undefined;
      const item = found?.decision === 'AUTO_MATCH' ? (found.bestMatch as StockItemWithLive) : undefined;
      const ownPack = pack.packUnit
        ? item?.alternateUnits?.find((a) => a.unit.toLowerCase() === pack.packUnit!.toLowerCase())
        : undefined;
      if (item && ownPack) {
        pushLine(buildCartLineFromItem(item, { qty: 1, unit: ownPack.unit, rateOverride: amount }));
        continue;
      }
      if (item?.isLooseItem) {
        const line = buildCartLineFromItem(item, { rupeeAmount: amount });
        pushLine(pack.packUnit ? { ...line, needsCheck: true } : line);
        continue;
      }
    }

    // A size ("16 mm area"): the number is part of the name. The quantity is not known, so the line
    // is billed as one and flagged to check.
    if (!amountMatch && !rate && OFFLINE_DIMENSION_RE.test(clause) && !OFFLINE_WEIGHT_OR_PACK_RE.test(clause)) {
      const sizeText = clause.replace(/\s+/g, ' ').trim();
      spokenItem = sizeText;
      const sized = buildProvisionalInvoiceLine({ spokenName: sizeText, qty: 1 });
      pushLine({ ...invoiceLineToCartLine(sized, { isNewItem: true }), needsCheck: true });
      continue;
    }

    const parsedQty = parseIndianQuantity(workClause);
    const itemQuery = parsedQty?.remainingText?.trim() || workClause;
    spokenItem = itemQuery;
    // Match the name as said first ("7 up"); only strip numbers/units/rate words if that fails.
    const asSaid = matchCatalogItem(itemQuery, items);
    const itemMatch =
      asSaid.decision === 'AUTO_MATCH' ? asSaid : matchCatalogItem(cleanSpokenItemName(itemQuery), items);
    const rateOverride = rate?.rate;
    // A rate with no quantity: one unit at that rate, flagged for the owner to check.
    const rateNeedsCheck = Boolean(rate) && !(parsedQty && parsedQty.qty > 0);

    if (itemMatch.decision === 'UNKNOWN') {
      // A bare trailing amount ("kaju 200") is a rupee total, as the server reads a spoken amount.
      const bareAmount =
        amountMatch && !pack.hasMeasure && amountMatch[3] ? Number(amountMatch[3]) : undefined;
      const amountOnly = bareAmount ? clause.replace(amountMatch![0], ' ') : undefined;
      const spokenName = cleanSpokenItemName(
        (amountOnly ?? (parsedQty?.rupeeAmount ? parsedQty.remainingText : itemQuery)).trim(),
      );
      if (!/[\p{L}]/u.test(spokenName)) {
        unmatchedClauses.push(clause);
        continue;
      }
      spokenItem = spokenName;
      const spokenAmount = bareAmount ?? parsedQty?.rupeeAmount;
      // Never drop a heard item: bill it as a new item and let the owner fix it later.
      const provisional = buildProvisionalInvoiceLine({
        spokenName,
        ...(spokenAmount
          ? { spokenAmount }
          : parsedQty && parsedQty.qty > 0
            ? { qty: parsedQty.qty, unit: parsedQty.rawUnit ? parsedQty.unit : undefined }
            : {}),
        ...(rateOverride !== undefined
          ? { unitRate: rateOverride, unit: rate?.perUnit ?? (parsedQty?.rawUnit ? parsedQty.unit : undefined) }
          : {}),
      });
      pushLine(invoiceLineToCartLine(provisional, { isNewItem: true }));
      continue;
    }

    if (itemMatch.decision === 'CLARIFY' && itemMatch.candidates.length > 0) {
      clarifications.push({
        kind: 'ITEM',
        spokenQuery: itemQuery,
        choices: itemMatch.candidates.map((c) => ({
          id: c.item.id,
          title: c.item.name,
          subtitle: `₹${c.item.sellingPrice}/${c.item.baseUnit}`,
        })),
      });
      continue;
    }

    const matchedItem = itemMatch.bestMatch as StockItemWithLive;

    // Rupee-based order ("₹50 ki cheeni", "220 rs lux")
    if (parsedQty?.rupeeAmount && parsedQty.rupeeAmount > 0) {
      if (matchedItem.isLooseItem) {
        pushLine(
          buildCartLineFromItem(matchedItem, { rupeeAmount: parsedQty.rupeeAmount }),
        );
      } else {
        const inferred = inferPricingFromSpokenAmount({
          item: matchedItem,
          spokenAmount: parsedQty.rupeeAmount,
        });
        if (inferred.selected) {
          pushLine(
            buildCartLineFromItem(matchedItem, {
              qty: inferred.selected.qty,
              unit: inferred.selected.unit,
              rateOverride: inferred.selected.effectiveRate,
            }),
          );
        } else {
          pushLine(
            buildCartLineFromItem(matchedItem, {
              qty: 1,
              unit: matchedItem.baseUnit,
              rateOverride: parsedQty.rupeeAmount,
            }),
          );
        }
      }
      continue;
    }

    // Quantity + optional unit ("2 forchun tel", "1 box lux", "500 gm cheeni")
    const qty = parsedQty && parsedQty.qty > 0 ? parsedQty.qty : 1;
    const candidateUnit = parsedQty?.rawUnit ?? parsedQty?.unit;

    if (candidateUnit) {
      try {
        const line = buildCartLineFromItem(matchedItem, {
          qty: parsedQty?.rawQty ?? qty,
          unit: candidateUnit,
          ...(rateOverride !== undefined ? { rateOverride } : {}),
        });
        pushLine(rateNeedsCheck ? { ...line, needsCheck: true } : line);
        continue;
      } catch {
        // Fallback to item's base unit with canonical converted qty
      }
    }

    const fallbackLine = buildCartLineFromItem(matchedItem, {
      qty,
      unit: matchedItem.baseUnit,
      ...(rateOverride !== undefined ? { rateOverride } : {}),
    });
    pushLine(rateNeedsCheck ? { ...fallbackLine, needsCheck: true } : fallbackLine);
  }

  return {
    lines,
    matchedParty,
    partySuggestions,
    ...(unknownPartyName && !matchedParty && partySuggestions.length === 0
      ? { unknownPartyName }
      : {}),
    ...(paymentMode ? { paymentMode } : {}),
    clarifications,
    unmatchedClauses,
  };
}

// ---------------------------------------------------------------------------
// Offline Bill Finalization & Local Stock/Party Ledger Updates
// ---------------------------------------------------------------------------

export interface FinalizeInvoiceResult {
  /** The GST invoice. Absent when every cart line is kacha (no GST bill is created). */
  invoice?: FinalizedInvoice;
  /** The kacha lines of the bill (not on the GST bill). Absent when every line is pakka. */
  kachaSlip?: KachaSlip;
  nextCounterSequence: LocalCounterSequence;
  updatedItems: StockItemWithLive[];
  updatedParties: PartyWithLive[];
  pendingSync: PendingSyncInvoice;
  /** Tally outbox event for the GST invoice. Kacha slips get none (Tally treatment is a CA decision). */
  outboxEvent?: TallySyncEvent;
}

export function applyInvoiceStockAndPartyDeltas(
  invoice: FinalizedInvoice,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
): { updatedItems: StockItemWithLive[]; updatedParties: PartyWithLive[] } {
  const stockDeltaByItem = new Map<string, number>();
  const sign = invoice.voucherType === 'SALES' ? -1 : 1;

  for (const line of invoice.lines) {
    const baseDelta = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    stockDeltaByItem.set(
      line.itemId,
      round3((stockDeltaByItem.get(line.itemId) ?? 0) + sign * baseDelta),
    );
  }

  const updatedItems = items.map((item) => {
    const delta = stockDeltaByItem.get(item.id);
    if (!delta) return item;
    return {
      ...item,
      liveStock: round3(item.liveStock + delta),
    };
  });

  let updatedParties = [...parties];
  if (invoice.partyId && invoice.paymentMode === 'CREDIT') {
    const balanceDelta =
      invoice.voucherType === 'SALES' ? invoice.grandTotal : -invoice.grandTotal;
    updatedParties = parties.map((p) =>
      p.id === invoice.partyId
        ? { ...p, liveBalance: round2(p.liveBalance + balanceDelta) }
        : p,
    );
  }

  return { updatedItems, updatedParties };
}

/** Local mirror of the server's kacha handling: stock in base units, udhaar on CREDIT. */
export function applyKachaSlipDeltas(
  slip: KachaSlip,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
  voucherType: 'SALES' | 'PURCHASE' = 'SALES',
): { updatedItems: StockItemWithLive[]; updatedParties: PartyWithLive[] } {
  const sign = voucherType === 'SALES' ? -1 : 1;
  const stockDeltaByItem = new Map<string, number>();
  for (const line of slip.lines) {
    const baseDelta = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    stockDeltaByItem.set(
      line.itemId,
      round3((stockDeltaByItem.get(line.itemId) ?? 0) + sign * baseDelta),
    );
  }
  const updatedItems = items.map((item) => {
    const delta = stockDeltaByItem.get(item.id);
    return delta ? { ...item, liveStock: round3(item.liveStock + delta) } : item;
  });

  let updatedParties = [...parties];
  if (slip.partyId && slip.paymentMode === 'CREDIT') {
    const balanceDelta = voucherType === 'SALES' ? slip.total : -slip.total;
    updatedParties = parties.map((p) =>
      p.id === slip.partyId ? { ...p, liveBalance: round2(p.liveBalance + balanceDelta) } : p,
    );
  }
  return { updatedItems, updatedParties };
}

/**
 * Finalizes a bill completely on-device (offline-first!):
 * - Guards against Read-Only Staff writes (`assertCanWrite`).
 * - Pakka lines (`onPakkaBill`) go on a GST invoice with a GST Rule 46 counter number (`FY/C-XXXX`).
 * - Kacha lines (not on the GST bill) become a `KachaSlip`: no invoice number, no Tally outbox row.
 *   If every line is kacha, no GST invoice is created at all.
 * - Deducts exact `baseQty` from `liveStock` for both kinds (e.g. 1 Box Lux = -12 Pcs!).
 * - Updates party Udhaar balance on CREDIT for both kinds.
 * - Enqueues an idempotent `PendingSyncInvoice` (carrying the invoice and/or kacha lines).
 *
 * Open CA decision (AGENTS.md section 6): whether kacha sales are exported to Tally, e.g. as a
 * daily cash summary. Until then turnover from kacha sales is not in the Tally export.
 */
export function finalizeOfflineInvoice(params: {
  role: DeviceRole;
  shop: Shop;
  cart: readonly CartLine[];
  items: readonly StockItemWithLive[];
  parties: readonly PartyWithLive[];
  counterSequence: LocalCounterSequence;
  options: BillingFinalizeOptions;
  now?: string;
}): FinalizeInvoiceResult {
  assertCanWrite(params.role);

  if (params.cart.length === 0) {
    throw new Error('Cannot finalize an empty bill');
  }

  const now = params.now ?? new Date().toISOString();
  const invoiceDate = params.options.invoiceDate ?? getTodayIso();
  const voucherType = params.options.voucherType ?? 'SALES';
  const channel: InvoiceChannel = params.options.channel ?? 'COUNTER_APP';
  const party = params.options.party;
  const clientEventId = makeClientId('evt_counter');

  const pakkaCart = cartPakkaLines(params.cart);
  const kachaCart = cartKachaLines(params.cart);

  const itemsWithNew = addMissingItemsForBill(params.shop.id, params.cart, params.items);
  let stockItems: StockItemWithLive[] = itemsWithNew;
  let updatedParties: PartyWithLive[] = [...params.parties];

  let invoice: FinalizedInvoice | undefined;
  let nextCounterSequence = params.counterSequence;
  let outboxEvent: TallySyncEvent | undefined;

  if (pakkaCart.length > 0) {
    const fy = getIndianFinancialYear(invoiceDate);
    const currentLastSeq =
      params.counterSequence.financialYear === fy ? params.counterSequence.lastSequence : 0;
    const seqInfo = nextInvoiceNumber({
      date: invoiceDate,
      channel,
      lastSequence: currentLastSeq,
    });
    const gstCalc = computeCartTotals(pakkaCart, params.shop, party);
    const invoiceId = makeClientId('inv');
    const tallyGuid = `kiran-inv-${invoiceId}`;

    invoice = {
      id: invoiceId,
      shopId: params.shop.id,
      channel,
      invoiceSeries: seqInfo.invoiceSeries,
      invoiceNumber: seqInfo.invoiceNumber,
      financialYear: seqInfo.financialYear,
      voucherType,
      invoiceDate,
      ...(party ? { partyId: party.id } : {}),
      partyName: party?.name ?? 'Cash Walk-in Customer',
      tallyPartyName: party?.tallyName ?? 'Cash',
      ...(party?.gstin ? { partyGstin: party.gstin } : {}),
      ...(party?.stateCode ? { partyStateCode: party.stateCode } : {}),
      paymentMode: params.options.paymentMode,
      lines: gstCalc.lines,
      gstSummary: gstCalc.gstSummary,
      hsnSummary: gstCalc.hsnSummary,
      totalTaxableValue: gstCalc.totalTaxableValue,
      totalCgst: gstCalc.totalCgst,
      totalSgst: gstCalc.totalSgst,
      totalIgst: gstCalc.totalIgst,
      roundOff: gstCalc.roundOff,
      grandTotal: gstCalc.grandTotal,
      ...(params.options.narration ? { narration: params.options.narration } : {}),
      clientEventId,
      tallyGuid,
      createdAt: now,
    };

    const invoiceDeltas = applyInvoiceStockAndPartyDeltas(invoice, stockItems, updatedParties);
    stockItems = invoiceDeltas.updatedItems;
    updatedParties = invoiceDeltas.updatedParties;

    nextCounterSequence = {
      financialYear: fy,
      lastSequence: seqInfo.sequence,
    };

    outboxEvent = {
      eventId: makeClientId('outbox'),
      shopId: params.shop.id,
      entityType: 'INVOICE',
      entityId: invoice.id,
      tallyGuid,
      status: 'PENDING',
      payload: {
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        partyName: invoice.partyName,
      },
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  let kachaSlip: KachaSlip | undefined;
  if (kachaCart.length > 0) {
    kachaSlip = {
      id: makeClientId('kacha'),
      clientEventId,
      date: invoiceDate,
      lines: cartLinesToInvoiceInputs(kachaCart),
      total: cartKachaTotal(kachaCart),
      ...(party ? { partyId: party.id, partyName: party.name } : {}),
      paymentMode: params.options.paymentMode,
      createdAt: now,
    };
    const kachaDeltas = applyKachaSlipDeltas(kachaSlip, stockItems, updatedParties, voucherType);
    stockItems = kachaDeltas.updatedItems;
    updatedParties = kachaDeltas.updatedParties;
  }

  // Skipping stock deduction means a kacha draft already took its stock (see saveCartAsKachaSlipLocally).
  const updatedItems = params.options.skipStockDeduction ? itemsWithNew : stockItems;

  const pendingSync: PendingSyncInvoice = {
    clientEventId,
    ...(invoice ? { invoice } : {}),
    ...(kachaSlip ? { kachaSlip } : {}),
    queuedAt: now,
    attempts: 0,
    ...(params.options.voiceLogIds?.length ? { voiceLogIds: [...params.options.voiceLogIds] } : {}),
  };

  return {
    ...(invoice ? { invoice } : {}),
    ...(kachaSlip ? { kachaSlip } : {}),
    nextCounterSequence,
    updatedItems,
    updatedParties,
    pendingSync,
    ...(outboxEvent ? { outboxEvent } : {}),
  };
}

// ---------------------------------------------------------------------------
// Draft Reconciliation, Kacha 1-Tap Tagging & Draft Confirmation
// ---------------------------------------------------------------------------

export function draftToCartLines(draft: MobileDraft): CartLine[] {
  return draft.lines.map((line, idx) => {
    const factor = line.conversionFactor ?? 1;
    const baseQty = line.baseQty ?? round3(line.qty * factor);
    const baseUnit = line.baseUnit ?? line.unit;
    return {
      lineId: `draft_${draft.id}_${idx}`,
      ...(isProvisionalItemId(line.itemId) ? { isNewItem: true } : {}),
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
      ...(line.overrideLineTotal !== undefined
        ? { overrideLineTotal: line.overrideLineTotal }
        : {}),
      ...(factor !== 1 ? { note: `${line.qty} ${line.unit} = ${baseQty} ${baseUnit}` } : {}),
      // Drafts are GST bills already; the kacha split only applies to the counter cart.
      onPakkaBill: true,
    };
  });
}

/**
 * Applies a 1-tap `KachaBillPriceHint` to a price-only or needs-clarification line
 * on a kacha draft, adding the resolved `InvoiceLineInput` and updating `isGstReady`.
 */
export function applyKachaHintToDraft(
  draft: MobileDraft,
  lineIndex: number,
  hint: KachaBillPriceHint,
  items: readonly StockItemWithLive[],
): MobileDraft {
  if (!draft.kachaBillResult) return draft;
  const item = items.find((i) => i.id === hint.itemId);
  if (!item) return draft;

  const updatedKachaLines = draft.kachaBillResult.lines.map((line) => {
    if (line.lineIndex !== lineIndex) return line;
    return {
      ...line,
      status: 'AUTO_RESOLVED' as const,
      matchedItemId: item.id,
      matchedItemName: item.name,
      qty: hint.qty,
      unit: hint.unit,
      baseQty: hint.baseQty,
      conversionFactor: hint.conversionFactor,
      effectiveRate: hint.effectiveRate,
      candidateItemIds: [item.id],
      priceHints: [],
      reason: `Tagged: ${hint.reason}`,
    };
  });

  const resolvedCount = updatedKachaLines.filter((l) => l.status === 'AUTO_RESOLVED').length;
  const needsClarificationCount = updatedKachaLines.filter(
    (l) => l.status === 'NEEDS_CLARIFICATION',
  ).length;
  const priceOnlyCount = updatedKachaLines.filter((l) => l.status === 'PRICE_ONLY').length;
  const unknownItemCount = updatedKachaLines.filter((l) => l.status === 'UNKNOWN_ITEM').length;
  const isGstReady =
    updatedKachaLines.length > 0 && resolvedCount === updatedKachaLines.length;

  const rebuiltInvoiceLines: InvoiceLineInput[] = [];
  for (const kl of updatedKachaLines) {
    if (kl.status !== 'AUTO_RESOLVED' || !kl.matchedItemId) continue;
    const matched = items.find((i) => i.id === kl.matchedItemId);
    if (!matched) continue;
    rebuiltInvoiceLines.push({
      itemId: matched.id,
      itemName: matched.name,
      tallyItemName: matched.tallyName,
      ...(matched.hsnCode ? { hsnCode: matched.hsnCode } : {}),
      qty: kl.qty ?? 1,
      unit: kl.unit ?? matched.baseUnit,
      conversionFactor: kl.conversionFactor ?? 1,
      baseUnit: matched.baseUnit,
      baseQty: kl.baseQty ?? kl.qty ?? 1,
      rate: kl.effectiveRate ?? matched.sellingPrice,
      isTaxInclusive: matched.isTaxInclusive,
      gstSlab: matched.gstSlab,
      ...(matched.isLooseItem ? { overrideLineTotal: kl.amount } : {}),
    });
  }

  return {
    ...draft,
    lines: rebuiltInvoiceLines,
    kachaBillResult: {
      ...draft.kachaBillResult,
      resolvedCount,
      needsClarificationCount,
      priceOnlyCount,
      unknownItemCount,
      isGstReady,
      lines: updatedKachaLines,
    },
    status:
      isGstReady && !draft.partyCandidateIds?.length ? 'READY' : 'PENDING_CLARIFICATION',
    updatedAt: new Date().toISOString(),
  };
}

export function resolveDraftParty(
  draft: MobileDraft,
  party: PartyWithLive,
): MobileDraft {
  const kachaReady = draft.kachaBillResult ? draft.kachaBillResult.isGstReady : true;
  return {
    ...draft,
    partyId: party.id,
    partyName: party.name,
    ...(party.gstin ? { partyGstin: party.gstin } : {}),
    ...(party.stateCode ? { partyStateCode: party.stateCode } : {}),
    partyClarificationQuery: undefined,
    partyCandidateIds: undefined,
    status: kachaReady && draft.lines.length > 0 ? 'READY' : 'PENDING_CLARIFICATION',
    updatedAt: new Date().toISOString(),
  };
}

export interface ConfirmDraftResult extends FinalizeInvoiceResult {
  updatedDrafts: MobileDraft[];
}

export function confirmDraftLocally(params: {
  role: DeviceRole;
  shop: Shop;
  draft: MobileDraft;
  drafts: readonly MobileDraft[];
  items: readonly StockItemWithLive[];
  parties: readonly PartyWithLive[];
  counterSequence: LocalCounterSequence;
  paymentModeOverride?: PaymentMode;
  now?: string;
}): ConfirmDraftResult {
  assertCanWrite(params.role);

  if (params.draft.status === 'FINALIZED') {
    throw new Error(`Draft ${params.draft.id} is already finalized`);
  }
  if (params.draft.status === 'CANCELLED') {
    throw new Error(`Draft ${params.draft.id} has been cancelled`);
  }
  if (params.draft.kachaBillResult && !params.draft.kachaBillResult.isGstReady) {
    throw new Error(
      'All price-only kacha lines must be tagged with an item before confirming as a GST pakka bill',
    );
  }
  if (params.draft.lines.length === 0) {
    throw new Error('Draft has no billable lines');
  }
  if (draftVerificationChecks(params.draft).length > 0) {
    throw new Error('Draft has lines to verify before billing');
  }

  const cart = draftToCartLines(params.draft);
  const party = params.draft.partyId
    ? params.parties.find((p) => p.id === params.draft.partyId)
    : undefined;

  const finalized = finalizeOfflineInvoice({
    role: params.role,
    shop: params.shop,
    cart,
    items: params.items,
    parties: params.parties,
    counterSequence: params.counterSequence,
    options: {
      party,
      paymentMode: params.paymentModeOverride ?? params.draft.paymentMode ?? 'CASH',
      voucherType: params.draft.voucherType,
      invoiceDate: params.draft.invoiceDate,
      narration: params.draft.narration,
      channel: params.draft.channel,
      draftId: params.draft.id,
      skipStockDeduction: Boolean(params.draft.stockDeductedOnKacha),
    },
    now: params.now,
  });

  const now = params.now ?? new Date().toISOString();
  const updatedDrafts = params.drafts.map((d) =>
    d.id === params.draft.id
      ? { ...d, status: 'FINALIZED' as const, updatedAt: now }
      : d,
  );

  return {
    ...finalized,
    updatedDrafts,
  };
}

export interface SaveKachaSlipResult {
  draft: MobileDraft;
  updatedItems: StockItemWithLive[];
}

/**
 * Saves the counter cart as a Kacha Slip (`documentKind: 'KACHA_SLIP'`).
 * Never allocates a GST invoice number and never creates a Tally outbox event.
 * Optionally deducts internal shop stock in base units (tracked via `stockDeductedOnKacha`
 * so converting to Pakka later will not double-deduct stock).
 */
export function saveCartAsKachaSlipLocally(params: {
  role: DeviceRole;
  shop: Shop;
  cart: readonly CartLine[];
  items: readonly StockItemWithLive[];
  party?: PartyWithLive | null;
  paymentMode: PaymentMode;
  deductStock?: boolean;
  narration?: string;
  now?: string;
}): SaveKachaSlipResult {
  assertCanWrite(params.role);
  if (params.cart.length === 0) {
    throw new Error('Cart is empty');
  }

  const now = params.now ?? new Date().toISOString();
  const deductStock = params.deductStock ?? true;
  const lines = cartLinesToInvoiceInputs(params.cart);

  let updatedItems: StockItemWithLive[] = [...params.items];
  if (deductStock) {
    const deltaByItem = new Map<string, number>();
    for (const line of params.cart) {
      deltaByItem.set(
        line.itemId,
        round3((deltaByItem.get(line.itemId) ?? 0) - line.baseQty),
      );
    }
    updatedItems = params.items.map((item) => {
      const delta = deltaByItem.get(item.id);
      return delta !== undefined
        ? { ...item, liveStock: round3(item.liveStock + delta) }
        : item;
    });
  }

  const draft: MobileDraft = {
    id: makeClientId('kacha'),
    shopId: params.shop.id,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: getTodayIso(),
    ...(params.party ? { partyId: params.party.id, partyName: params.party.name } : {}),
    ...(params.party?.gstin ? { partyGstin: params.party.gstin } : {}),
    ...(params.party?.stateCode ? { partyStateCode: params.party.stateCode } : {}),
    paymentMode: params.paymentMode,
    lines,
    ...(params.narration?.trim() ? { narration: params.narration.trim() } : {}),
    status: 'READY',
    documentKind: 'KACHA_SLIP',
    deductStockOnKacha: deductStock,
    ...(deductStock ? { stockDeductedOnKacha: true } : {}),
    sourceLabel: 'KACHA_SLIP',
    createdAt: now,
    updatedAt: now,
  };

  return { draft, updatedItems };
}

export function reverseKachaStockLocally(
  draft: MobileDraft,
  items: readonly StockItemWithLive[],
): StockItemWithLive[] {
  if (!draft.stockDeductedOnKacha || draft.lines.length === 0) {
    return [...items];
  }
  const deltaByItem = new Map<string, number>();
  for (const line of draft.lines) {
    const baseQty = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    const reverseDelta = draft.voucherType === 'SALES' ? baseQty : -baseQty;
    deltaByItem.set(
      line.itemId,
      round3((deltaByItem.get(line.itemId) ?? 0) + reverseDelta),
    );
  }
  return items.map((item) => {
    const delta = deltaByItem.get(item.id);
    return delta !== undefined
      ? { ...item, liveStock: round3(item.liveStock + delta) }
      : item;
  });
}

// ---------------------------------------------------------------------------
// Inventory, Party Khata, Receipts & Smart Merge Local Mutations
// ---------------------------------------------------------------------------

export function createItemLocally(
  role: DeviceRole,
  shopId: string,
  payload: CreateItemPayload,
): StockItemWithLive {
  assertCanWrite(role);
  const openingStock = payload.openingStock ?? 0;
  return {
    id: makeClientId('item'),
    shopId,
    name: payload.name.trim(),
    tallyName: (payload.tallyName ?? payload.name).trim(),
    ...(payload.barcode?.trim() ? { barcode: payload.barcode.trim() } : {}),
    ...(payload.hsnCode?.trim() ? { hsnCode: payload.hsnCode.trim() } : {}),
    gstSlab: payload.gstSlab,
    baseUnit: payload.baseUnit.trim() || 'Pcs',
    ...(payload.mrp !== undefined ? { mrp: payload.mrp } : {}),
    sellingPrice: round2(payload.sellingPrice),
    isTaxInclusive: payload.isTaxInclusive,
    isQuickItem: payload.isQuickItem ?? false,
    isLooseItem: payload.isLooseItem ?? false,
    ...(payload.gstPending ? { gstPending: true } : {}),
    ...(payload.alternateUnits?.length ? { alternateUnits: payload.alternateUnits } : {}),
    aliases: (payload.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    openingStock,
    liveStock: openingStock,
  };
}

export function resolveItemGstLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  gstSlab: StockItem['gstSlab'],
  hsnCode?: string,
): StockItemWithLive[] {
  assertCanWrite(role);
  return items.map((item) =>
    item.id === itemId
      ? {
          ...item,
          gstSlab,
          gstPending: false,
          ...(hsnCode?.trim() ? { hsnCode: hsnCode.trim() } : {}),
        }
      : item,
  );
}

export function applyStockInLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  qty: number,
  unit?: string,
): { updatedItems: StockItemWithLive[]; addedBaseQty: number } {
  assertCanWrite(role);
  const target = items.find((i) => i.id === itemId);
  if (!target) {
    throw new Error(`Stock item ${itemId} not found`);
  }
  const conv = toBaseUnits(qty, unit ?? target.baseUnit, target);
  const updatedItems = items.map((item) =>
    item.id === itemId
      ? { ...item, liveStock: round3(item.liveStock + conv.baseQty) }
      : item,
  );
  return { updatedItems, addedBaseQty: conv.baseQty };
}

export function addItemAliasLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  alias: string,
): StockItemWithLive[] {
  assertCanWrite(role);
  const clean = alias.trim();
  if (!clean) return [...items];
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const exists = item.aliases.some((a) => a.toLowerCase() === clean.toLowerCase());
    if (exists) return item;
    return { ...item, aliases: [...item.aliases, clean] };
  });
}

export function createPartyLocally(
  role: DeviceRole,
  shopId: string,
  payload: CreatePartyPayload,
): PartyWithLive {
  assertCanWrite(role);
  const openingBalance = round2(payload.openingBalance ?? 0);
  return {
    id: makeClientId('party'),
    shopId,
    name: payload.name.trim(),
    tallyName: (payload.tallyName ?? payload.name).trim(),
    role: payload.role,
    ...(payload.phone?.trim() ? { phone: payload.phone.trim() } : {}),
    ...(payload.gstin?.trim() ? { gstin: payload.gstin.trim().toUpperCase() } : {}),
    ...(payload.stateCode?.trim() ? { stateCode: payload.stateCode.trim() } : {}),
    aliases: (payload.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    openingBalance,
    liveBalance: openingBalance,
  };
}

export function addPartyAliasLocally(
  role: DeviceRole,
  parties: readonly PartyWithLive[],
  partyId: string,
  alias: string,
): PartyWithLive[] {
  assertCanWrite(role);
  const clean = alias.trim();
  if (!clean) return [...parties];
  return parties.map((party) => {
    if (party.id !== partyId) return party;
    const exists = party.aliases.some((a) => a.toLowerCase() === clean.toLowerCase());
    if (exists) return party;
    return { ...party, aliases: [...party.aliases, clean] };
  });
}

export function applyReceiptLocally(params: {
  role: DeviceRole;
  shop: Shop;
  parties: readonly PartyWithLive[];
  existingReceiptsCount: number;
  payload: RecordReceiptPayload;
  now?: string;
}): {
  receipt: ReceiptVoucher;
  updatedParties: PartyWithLive[];
  pendingReceipt: PendingSyncReceipt;
  outboxEvent: TallySyncEvent;
} {
  assertCanWrite(params.role);
  const party = params.parties.find((p) => p.id === params.payload.partyId);
  if (!party) {
    throw new Error(`Party ${params.payload.partyId} not found`);
  }
  if (!Number.isFinite(params.payload.amount) || params.payload.amount <= 0) {
    throw new Error('Receipt/Payment amount must be positive');
  }

  const now = params.now ?? new Date().toISOString();
  const voucherDate = params.payload.voucherDate ?? getTodayIso();
  const fy = getIndianFinancialYear(voucherDate);
  const prefix = params.payload.voucherType === 'RECEIPT' ? 'R' : 'P';
  const voucherNumber = `${fy}/${prefix}-${String(params.existingReceiptsCount + 1).padStart(4, '0')}`;
  const id = makeClientId('rcpt');
  const clientEventId = makeClientId('evt_rcpt');
  const tallyGuid = `kiran-rcpt-${id}`;
  const amount = round2(params.payload.amount);

  const receipt: ReceiptVoucher = {
    id,
    shopId: params.shop.id,
    voucherNumber,
    voucherDate,
    voucherType: params.payload.voucherType,
    partyId: party.id,
    partyName: party.name,
    tallyPartyName: party.tallyName,
    amount,
    paymentMode: params.payload.paymentMode,
    ...(params.payload.narration?.trim() ? { narration: params.payload.narration.trim() } : {}),
    clientEventId,
    tallyGuid,
  };

  // RECEIPT reduces customer receivable (Dr -> lower); PAYMENT settles supplier payable (Cr -> closer to 0)
  const delta = params.payload.voucherType === 'RECEIPT' ? -amount : amount;
  const updatedParties = params.parties.map((p) =>
    p.id === party.id ? { ...p, liveBalance: round2(p.liveBalance + delta) } : p,
  );

  const pendingReceipt: PendingSyncReceipt = {
    clientEventId,
    receipt,
    queuedAt: now,
    attempts: 0,
  };

  const outboxEvent: TallySyncEvent = {
    eventId: makeClientId('outbox'),
    shopId: params.shop.id,
    entityType: params.payload.voucherType,
    entityId: receipt.id,
    tallyGuid,
    status: 'PENDING',
    payload: {
      voucherNumber: receipt.voucherNumber,
      amount: receipt.amount,
      partyName: receipt.partyName,
    },
    attemptCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  return { receipt, updatedParties, pendingReceipt, outboxEvent };
}

export function applyMergeItemsLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  primaryId: string,
  duplicateId: string,
): { updatedItems: StockItemWithLive[]; mergeRecord: MergeRecord } {
  assertCanWrite(role);
  const primary = items.find((i) => i.id === primaryId);
  const duplicate = items.find((i) => i.id === duplicateId);
  if (!primary || !duplicate) {
    throw new Error('Both primary and duplicate items must exist');
  }

  const { merged, mergeRecord } = mergeStockItems(primary, duplicate);
  const mergedWithLive: StockItemWithLive = {
    ...merged,
    liveStock: round3(primary.liveStock + duplicate.liveStock),
  };

  const updatedItems = items
    .filter((i) => i.id !== duplicateId)
    .map((i) => (i.id === primaryId ? mergedWithLive : i));

  return { updatedItems, mergeRecord };
}

export function applyMergePartiesLocally(
  role: DeviceRole,
  parties: readonly PartyWithLive[],
  primaryId: string,
  duplicateId: string,
): { updatedParties: PartyWithLive[]; mergeRecord: MergeRecord } {
  assertCanWrite(role);
  const primary = parties.find((p) => p.id === primaryId);
  const duplicate = parties.find((p) => p.id === duplicateId);
  if (!primary || !duplicate) {
    throw new Error('Both primary and duplicate parties must exist');
  }

  const { merged, mergeRecord } = mergeParties(primary, duplicate);
  const mergedWithLive: PartyWithLive = {
    ...merged,
    liveBalance: round2(primary.liveBalance + duplicate.liveBalance),
  };

  const updatedParties = parties
    .filter((p) => p.id !== duplicateId)
    .map((p) => (p.id === primaryId ? mergedWithLive : p));

  return { updatedParties, mergeRecord };
}

// ---------------------------------------------------------------------------
// Offline Demo Tally XML Generator & WhatsApp Text Share Builder
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateOfflineMastersXmlPreview(
  shop: Shop,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
): string {
  const partyNodes = parties
    .map(
      (p) =>
        `        <TALLYMESSAGE><LEDGER NAME="${escapeXml(p.tallyName)}" ACTION="Create"><NAME>${escapeXml(p.tallyName)}</NAME><PARENT>${p.role === 'SUPPLIER' ? 'Sundry Creditors' : 'Sundry Debtors'}</PARENT></LEDGER></TALLYMESSAGE>`,
    )
    .join('\n');

  const itemNodes = items
    .map(
      (item) =>
        `        <TALLYMESSAGE><STOCKITEM NAME="${escapeXml(item.tallyName)}" ACTION="Create"><NAME>${escapeXml(item.tallyName)}</NAME><BASEUNITS>${escapeXml(item.baseUnit)}</BASEUNITS></STOCKITEM></TALLYMESSAGE>`,
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    `      <REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    '      <REQUESTDATA>',
    partyNodes,
    itemNodes,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}

export function generateOfflineVouchersXmlPreview(
  shop: Shop,
  invoices: readonly FinalizedInvoice[],
): string {
  const voucherNodes = invoices
    .map((inv) => {
      const tallyDate = inv.invoiceDate.replace(/-/g, '');
      return `        <TALLYMESSAGE><VOUCHER VCHTYPE="${inv.voucherType === 'SALES' ? 'Sales' : 'Purchase'}" ACTION="Create"><GUID>${escapeXml(inv.tallyGuid)}</GUID><DATE>${tallyDate}</DATE><VOUCHERNUMBER>${escapeXml(inv.invoiceNumber)}</VOUCHERNUMBER><PARTYLEDGERNAME>${escapeXml(inv.tallyPartyName)}</PARTYLEDGERNAME></VOUCHER></TALLYMESSAGE>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    `      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    '      <REQUESTDATA>',
    voucherNodes,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}

export function formatWhatsAppBillText(
  shop: Shop,
  invoice: FinalizedInvoice,
  language: Language,
): string {
  const header =
    language === 'hi'
      ? `*${shop.name}*\nबिल नं.: ${invoice.invoiceNumber} | दिनांक: ${invoice.invoiceDate}`
      : `*${shop.name}*\nBill No: ${invoice.invoiceNumber} | Date: ${invoice.invoiceDate}`;

  const gstLine = shop.gstin ? `GSTIN: ${shop.gstin}` : '';
  const partyLine =
    language === 'hi'
      ? `ग्राहक: ${invoice.partyName} (${invoice.paymentMode})`
      : `Customer: ${invoice.partyName} (${invoice.paymentMode})`;

  const itemLines = invoice.lines
    .map(
      (l, idx) =>
        `${idx + 1}. ${l.itemName} — ${l.qty} ${l.unit} × ₹${l.rate} = ₹${l.lineTotal.toFixed(2)}`,
    )
    .join('\n');

  const taxSummary =
    invoice.totalIgst > 0
      ? `IGST: ₹${invoice.totalIgst.toFixed(2)}`
      : invoice.totalCgst + invoice.totalSgst > 0
        ? `CGST: ₹${invoice.totalCgst.toFixed(2)} | SGST: ₹${invoice.totalSgst.toFixed(2)}`
        : '';

  const totalLine =
    language === 'hi'
      ? `*कुल राशि: ₹${invoice.grandTotal.toFixed(2)}*`
      : `*Grand Total: ₹${invoice.grandTotal.toFixed(2)}*`;

  return [header, gstLine, partyLine, '---', itemLines, '---', taxSummary, totalLine, '_Powered by Kiran_']
    .filter(Boolean)
    .join('\n');
}

export function buildLocalKachaDraftFromText(
  shopId: string,
  rawText: string,
  items: readonly StockItemWithLive[],
): MobileDraft {
  const rawLines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const amountMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:\/-|rs\.?|₹)?\s*$/i);
      const amount = amountMatch ? Number(amountMatch[1]) : 0;
      return amount > 0 ? { rawText: line, amount } : null;
    })
    .filter((entry): entry is { rawText: string; amount: number } => entry !== null);

  const kachaBillResult =
    rawLines.length > 0 ? reconcileKachaBillLines(rawLines, items) : undefined;
  const now = new Date().toISOString();

  const resolvedLines: InvoiceLineInput[] = [];
  if (kachaBillResult) {
    for (const line of kachaBillResult.lines) {
      if (line.status !== 'AUTO_RESOLVED' || !line.matchedItemId) continue;
      const item = items.find((i) => i.id === line.matchedItemId);
      if (!item) continue;
      resolvedLines.push({
        itemId: item.id,
        itemName: item.name,
        tallyItemName: item.tallyName,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        qty: line.qty ?? 1,
        unit: line.unit ?? item.baseUnit,
        conversionFactor: line.conversionFactor ?? 1,
        baseUnit: item.baseUnit,
        baseQty: line.baseQty ?? line.qty ?? 1,
        rate: line.effectiveRate ?? item.sellingPrice,
        isTaxInclusive: item.isTaxInclusive,
        gstSlab: item.gstSlab,
        ...(item.isLooseItem ? { overrideLineTotal: line.amount } : {}),
      });
    }
  }

  return {
    id: makeClientId('draft_kacha'),
    shopId,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: getTodayIso(),
    partyName: 'Walk-in Cash Customer',
    paymentMode: 'CASH',
    lines: resolvedLines,
    rawInputText: rawText,
    narration: 'Kacha Bill Capture',
    status: kachaBillResult?.isGstReady ? 'READY' : 'PENDING_CLARIFICATION',
    createdAt: now,
    updatedAt: now,
    kachaBillResult,
    sourceLabel: 'KACHA_PHOTO',
  };
}

/**
 * The "+ New customer" chip name to show next to the candidate chips: the spoken name, unless it is
 * blank or equals (case-insensitive) one of the candidate names already offered as chips.
 */
export function newCustomerChipName(
  spokenName: string | null | undefined,
  candidateNames: readonly string[],
): string | null {
  const name = spokenName?.trim();
  if (!name) return null;
  const key = name.toLowerCase();
  return candidateNames.some((c) => c.trim().toLowerCase() === key) ? null : name;
}

/**
 * Make bill asks for a customer first: true when no customer is picked and the shopkeeper
 * has not chosen "Cash (walk-in)". The payment mode does not change the answer; see walkInAllowed.
 */
export function needsCustomerChoice({
  party,
  walkInChosen,
}: {
  party: { id: string } | null;
  walkInChosen: boolean;
  paymentMode: PaymentMode;
}): boolean {
  return party === null && !walkInChosen;
}

/** Udhaar (CREDIT) always needs a named customer, so the walk-in option is not offered for it. */
export function walkInAllowed(paymentMode: PaymentMode): boolean {
  return paymentMode !== 'CREDIT';
}

/** "0:07" style timer for the recording banner. */
export function formatRecordingTime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface TodayTotals {
  /** Sum of today's finalized GST invoices (pakka). */
  pakka: number;
  /** Sum of today's kacha slips (not on the GST bill, not in Tally). */
  kacha: number;
  pakkaCount: number;
  kachaCount: number;
}

/**
 * Today's turnover split into pakka (invoices) and kacha (kacha slips). Rupee sums are rounded to
 * paise so float noise never shows up on the screen.
 */
export function todayTotals(
  invoices: readonly { invoiceDate: string; grandTotal: number }[],
  kachaSlips: readonly { date: string; total: number }[] | undefined,
  todayIso: string,
): TodayTotals {
  const todayInvoices = invoices.filter((inv) => inv.invoiceDate === todayIso);
  const todaySlips = (kachaSlips ?? []).filter((slip) => slip.date === todayIso);
  const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    pakka: sum(todayInvoices.map((inv) => inv.grandTotal)),
    kacha: sum(todaySlips.map((slip) => slip.total)),
    pakkaCount: todayInvoices.length,
    kachaCount: todaySlips.length,
  };
}
