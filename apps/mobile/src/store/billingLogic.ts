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
export { createItemLocally, resolveItemGstLocally, applyStockInLocally, addItemAliasLocally, createPartyLocally, addPartyAliasLocally, applyReceiptLocally, applyMergeItemsLocally, applyMergePartiesLocally } from './billing/localMasters';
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
