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
export { draftToCartLines, applyKachaHintToDraft, resolveDraftParty, confirmDraftLocally, saveCartAsKachaSlipLocally, reverseKachaStockLocally, buildLocalKachaDraftFromText } from './billing/drafts';
export type { ConfirmDraftResult, SaveKachaSlipResult } from './billing/drafts';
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
