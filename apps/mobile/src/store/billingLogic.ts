// Barrel for the offline billing logic. The code lives in store/billing/ (Phase 4 refactor);
// this file keeps the old import path working for every caller and test.
// Pure logic only: no React Native imports, so it is testable under vitest.

export { ReadOnlyStaffError, canWrite, assertCanWrite } from './billing/permissions';
export { makeClientId } from './billing/ids';
export type { BuildCartLineOptions } from './billing/cartLines';
export { buildCartLineFromItem, upsertCartLine, invoiceLineToCartLine, setCartLineRate, setCartLineQty, setCartLineTotal, setCartLineGst, cartLinesMissingPrice, addMissingItemsForBill, updateCartLineQty, removeCartLine, setCartLineOnPakkaBill, cartLineAmount, cartPakkaLines, cartKachaLines, cartKachaTotal, cartLinesToInvoiceInputs, computeCartTotals } from './billing/cartLines';
export { cartToVoiceContext, applyVoiceLinesToCart, applyLateVoiceResult } from './billing/voiceCart';
export type { VoiceCartChange } from './billing/voiceCart';
export { chooseCatalogItemForLine, newProductForCartLine } from './billing/productPicker';
export { formatInrAmount, lineMathText, formatWhatsAppBillText, formatRecordingTime } from './billing/format';
export { unitWord, UNIT_DIFFERS_CHECK_REASON, changeLineUnit, unitChipsForItem } from './billing/units';
export type { UnitEditableLine } from './billing/units';
export { verifyCartLine, aliasToTeach, cartLinesNeedingVerification, canMakeBill, draftGstSourceKey, approveDraftLineGstLocally, draftVerificationChecks } from './billing/verification';
export type { DraftCheck, DraftGstSource, DraftLineGstFields } from './billing/verification';
export type { BarcodeMatchResult } from './billing/barcode';
export { findItemByBarcode } from './billing/barcode';
export { newCustomerChipName, needsCustomerChoice, walkInAllowed } from './billing/customer';
export type { TodayTotals } from './billing/todayTotals';
export { todayTotals } from './billing/todayTotals';

export type { QuickOrderParseResult, QuickOrderResult } from './billing/quickOrder/types';
export { AUTO_PARTY_SCORE, PARTY_CUE_RE, isItemLikeText, partyNameFromClause, resolveQuickOrderParty } from './billing/quickOrder/partyDecision';
export type { QuickPartyDecision } from './billing/quickOrder/partyDecision';
export { parseQuickOrderText } from './billing/quickOrder/parseQuickOrderText';
export { applyQuickOrderToCart } from './billing/quickOrder/corrections';

export type { FinalizeInvoiceResult } from './billing/finalize';
export { applyInvoiceStockAndPartyDeltas, applyKachaSlipDeltas, finalizeOfflineInvoice } from './billing/finalize';

export type { ConfirmDraftResult, SaveKachaSlipResult } from './billing/drafts';
export { draftToCartLines, applyKachaHintToDraft, resolveDraftParty, confirmDraftLocally, saveCartAsKachaSlipLocally, reverseKachaStockLocally, buildLocalKachaDraftFromText } from './billing/drafts';

export { createItemLocally, resolveItemGstLocally, applyStockInLocally, addItemAliasLocally, createPartyLocally, addPartyAliasLocally, applyReceiptLocally, applyMergeItemsLocally, applyMergePartiesLocally } from './billing/localMasters';

export { generateOfflineMastersXmlPreview, generateOfflineVouchersXmlPreview } from './billing/tallyPreview';
