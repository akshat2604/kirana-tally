import { analyzeSpokenPack, buildProvisionalInvoiceLine, cleanSpokenItemName, extractSpokenRate, isProvisionalItemId, getIndianFinancialYear, inferPricingFromSpokenAmount, matchCatalogItem, matchParty, mergeParties, mergeStockItems, nextInvoiceNumber, parseIndianQuantity, reconcileKachaBillLines, round2, toBaseUnits } from '@kirana/shared';
import type { FinalizedInvoice, InvoiceChannel, InvoiceLineInput, KachaBillPriceHint, MergeRecord, Party, PaymentMode, ReceiptVoucher, Shop, StockItem, TallySyncEvent } from '@kirana/shared';
import type { BillingFinalizeOptions, CartLine, ClarificationRequest, CreateItemPayload, CreatePartyPayload, DeviceRole, KachaSlip, LocalCounterSequence, MobileDraft, PartyWithLive, PendingSyncInvoice, PendingSyncReceipt, RecordReceiptPayload, StockItemWithLive } from '../types';
import { assertCanWrite } from './billing/permissions';
import { round3, makeClientId, getTodayIso } from './billing/ids';
import { buildCartLineFromItem, invoiceLineToCartLine, addMissingItemsForBill, cartPakkaLines, cartKachaLines, cartKachaTotal, cartLinesToInvoiceInputs, computeCartTotals } from './billing/cartLines';
import { aliasToTeach, draftVerificationChecks } from './billing/verification';
import { normalizePartyText, isItemLikeText, partyNameFromClause, resolveQuickOrderParty } from './billing/quickOrder/partyDecision';
import { CREDIT_MODE_RE, UPI_MODE_RE, PAYMENT_ONLY_WORD_RE, OFFLINE_DIMENSION_RE, OFFLINE_WEIGHT_OR_PACK_RE, movePackCountFirst } from './billing/quickOrder/clauseText';
import type { QuickOrderParseResult } from './billing/quickOrder/types';
import { finalizeOfflineInvoice } from './billing/finalize';
import type { FinalizeInvoiceResult } from './billing/finalize';
export { applyInvoiceStockAndPartyDeltas, applyKachaSlipDeltas, finalizeOfflineInvoice } from './billing/finalize';
export type { FinalizeInvoiceResult } from './billing/finalize';
export { parseQuickOrderText } from './billing/quickOrder/parseQuickOrderText';
export type { QuickOrderParseResult, QuickOrderResult } from './billing/quickOrder/types';
export { AUTO_PARTY_SCORE, PARTY_CUE_RE, isItemLikeText, partyNameFromClause, resolveQuickOrderParty } from './billing/quickOrder/partyDecision';
export type { QuickPartyDecision } from './billing/quickOrder/partyDecision';

export { ReadOnlyStaffError, canWrite, assertCanWrite } from './billing/permissions';
export { makeClientId } from './billing/ids';
export type { BuildCartLineOptions } from './billing/cartLines';
export { buildCartLineFromItem, upsertCartLine, invoiceLineToCartLine, setCartLineRate, setCartLineQty, setCartLineTotal, setCartLineGst, cartLinesMissingPrice, addMissingItemsForBill, updateCartLineQty, removeCartLine, setCartLineOnPakkaBill, cartLineAmount, cartPakkaLines, cartKachaLines, cartKachaTotal, cartLinesToInvoiceInputs, computeCartTotals } from './billing/cartLines';
export { cartToVoiceContext, applyVoiceLinesToCart, applyLateVoiceResult } from './billing/voiceCart';
export type { VoiceCartChange } from './billing/voiceCart';
export { chooseCatalogItemForLine, newProductForCartLine } from './billing/productPicker';
export { formatInrAmount, lineMathText, formatWhatsAppBillText, formatRecordingTime } from './billing/format';
export { unitWord, UNIT_DIFFERS_CHECK_REASON, changeLineUnit, unitChipsForItem } from './billing/units';
export { verifyCartLine, aliasToTeach, cartLinesNeedingVerification, canMakeBill, draftGstSourceKey, approveDraftLineGstLocally, draftVerificationChecks } from './billing/verification';
export type { DraftCheck, DraftGstSource, DraftLineGstFields } from './billing/verification';
export type { UnitEditableLine } from './billing/units';
export type { BarcodeMatchResult } from './billing/barcode';
export { findItemByBarcode } from './billing/barcode';
export { newCustomerChipName, needsCustomerChoice, walkInAllowed } from './billing/customer';
export type { TodayTotals } from './billing/todayTotals';
export { todayTotals } from './billing/todayTotals';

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
