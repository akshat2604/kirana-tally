import type { PendingCapture } from '../store/kachaBatch';
import type { ParseAiResponse } from '../services/api';
import type {
  DraftBill,
  FinalizedInvoice,
  GstMode,
  InvoiceChannel,
  InvoiceLineInput,
  KachaBillResult,
  Party,
  PaymentMode,
  ReceiptPaymentMode,
  ReceiptVoucher,
  Shop,
  StockItem,
  TallyCashMode,
  TallySyncEvent,
} from '@kirana/shared';

export type DeviceRole = 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF';

export type AppTab = 'billing' | 'drafts' | 'parties' | 'inventory' | 'more';

export type Language = 'hi' | 'en';

export interface AuthSession {
  token: string;
  userId: string;
  phone: string;
  deviceId: string;
  role: DeviceRole;
  shopId: string;
  isDemoMode: boolean;
  apiBaseUrl: string;
}

export interface StockItemWithLive extends StockItem {
  /** Current stock computed in baseUnit (openingStock + local/server ledger deltas). */
  liveStock: number;
}

export interface PartyWithLive extends Party {
  /** Signed live balance: > 0 receivable (Dr / Lena), < 0 payable (Cr / Dena). */
  liveBalance: number;
}

/** Heard words that no bill line used (voice order). Blocks "Make bill" until fixed or dismissed. */
export interface UnreadNote {
  id: string;
  text: string;
}

export interface CartLine {
  lineId: string;
  itemId: string;
  itemName: string;
  tallyItemName: string;
  hsnCode?: string;
  qty: number;
  unit: string;
  baseUnit: string;
  conversionFactor: number;
  baseQty: number;
  rate: number;
  isTaxInclusive: boolean;
  gstSlab: StockItem['gstSlab'];
  /** Set when billed by fixed rupee amount for loose items (e.g. Rs 50 ki cheeni). */
  overrideLineTotal?: number;
  /** Optional display hint (e.g. "1 Box = 12 Pcs" or "₹50 loose"). */
  note?: string;
  /** Item heard in a voice order but not in inventory yet; saved to inventory when billed. */
  isNewItem?: boolean;
  /** A new item whose GST rate the shopkeeper has not picked yet (blocks Make bill until picked). */
  gstNeedsPick?: boolean;
  /** Came from a draft whose GST was a guess: shown as "5%?" until approved. */
  gstGuessed?: boolean;
  /** The AI picked the closest item from an unclear name: the shopkeeper should glance at it. */
  needsCheck?: boolean;
  /** The shopkeeper confirmed a new / checked line (tapped Verify or set its price). */
  verified?: boolean;
  /** The item name as spoken (voice order). Verifying a best guess teaches it as an alias. */
  spokenText?: string;
  /** The phrase as heard in a voice order (shown in grey under the line). */
  heardText?: string;
  /** Why a voice line is flagged for a check (shown with the Check badge). */
  checkReason?: string;
  /** New item made from the first phrase of a voice order that no bill line used. "Use as customer" can turn it into the customer. */
  unreadPhrase?: boolean;
  /** Advisory rate (in rupees) from shop/global knowledge recommendations. */
  suggestedRate?: number;
  /** Source of the advisory rate recommendation. */
  recommendationSource?: 'SHOP' | 'GLOBAL';
  /** Human-readable explanation for the recommended rate. */
  recommendationReason?: string;
  /**
   * true = on the GST (pakka) invoice. false = kacha: sold, stock and cash/udhaar recorded,
   * but not on the GST bill (shown in the "Not on pakka bill" section of the cart).
   */
  onPakkaBill: boolean;
}

/** The Bill tab's state for a draft that was opened there and not yet billed. */
export interface DraftEdit {
  cart: CartLine[];
  partyId?: string;
  paymentMode: PaymentMode;
  voiceLogIds: string[];
  unreadNotes: UnreadNote[];
}

export interface KnowledgeItemSummary {
  itemKey: string;
  canonicalKey: string;
  itemName: string;
  baseUnit: string;
  medianRatePaise?: number;
  usualGstSlab?: number;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  recommendation: {
    suggestedRatePaise?: number;
    suggestedGstSlab?: number;
    usuallyOnPakkaBill?: boolean;
    reason: string;
    source: 'SHOP' | 'GLOBAL' | 'NONE';
    confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  };
}

/**
 * A kacha sale: the cart lines the shop does not put on the GST bill. Stock is deducted and
 * cash/udhaar recorded, but it gets no GST invoice number and no Tally outbox row.
 * (Not the same as a KACHA_SLIP *draft*, which is an unbilled rough estimate.)
 */
export interface KachaSlip {
  id: string;
  clientEventId: string;
  /** YYYY-MM-DD */
  date: string;
  lines: InvoiceLineInput[];
  /** Sum of the kacha line amounts (no GST added). */
  total: number;
  partyId?: string;
  partyName?: string;
  paymentMode: PaymentMode;
  createdAt: string;
}

export interface MobileDraft extends DraftBill {
  /** Saved on the phone and not yet on the server; sync uploads it and keeps it until then. */
  pendingUpload?: boolean;
  /** Placeholder for a photo taken offline: the id of the queued image still to be read. */
  awaitingImageId?: string;
  /** Present when draft originated from a Kacha Bill photo or rough slip. */
  kachaBillResult?: KachaBillResult;
  /** Clarification candidates when spoken customer name was ambiguous. */
  partyClarificationQuery?: string;
  partyCandidateIds?: string[];
  /** Item line clarification prompts keyed by line index. */
  lineClarifications?: Array<{
    lineIndex: number;
    spokenText: string;
    candidateItemIds: string[];
  }>;
  /** Source label for UI badge (e.g. 'WHATSAPP_AUDIO', 'KACHA_PHOTO', 'COUNTER_VOICE'). */
  sourceLabel?: string;
  /** True when a KACHA_SLIP already deducted internal stock so Pakka conversion avoids double deduction. */
  stockDeductedOnKacha?: boolean;
}

export interface PendingSyncInvoice {
  clientEventId: string;
  /** The GST invoice. Absent when every line of the bill was kacha. */
  invoice?: FinalizedInvoice;
  /** Kacha lines sold in the same bill (or the whole bill when `invoice` is absent). */
  kachaSlip?: KachaSlip;
  /** Voice-log records that produced this bill; the server labels them with the final lines. */
  voiceLogIds?: string[];
  /** The draft this bill was approved from while offline. */
  draftId?: string;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingSyncReceipt {
  clientEventId: string;
  receipt: ReceiptVoucher;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

/** A customer or supplier added on the phone that the server may not have yet. */
export interface PendingSyncParty {
  id: string;
  payload: CreatePartyPayload;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingAiInput {
  id: string;
  shopId: string;
  kind: 'VOICE' | 'IMAGE';
  /** Raw text transcript or local file URI for audio/image. */
  transcriptText?: string;
  fileUri?: string;
  mimeType?: string;
  mode?: 'KACHA_BILL' | 'PURCHASE_BILL' | 'ORDER';
  /** The open bill when this was recorded. A late result joins that bill only if it is still open. */
  cartSessionId?: string;
  createdAt: string;
  attempts: number;
  lastError?: string;
  /** The server's request id for the last failed try (shown as a short ref on the strip). */
  lastRequestId?: string;
  /** The "could not read" strip for this input was shown and cleared. */
  noticeDismissed?: boolean;
}

export interface LocalCounterSequence {
  financialYear: string;
  lastSequence: number;
}

export interface SyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingInvoicesCount: number;
  pendingReceiptsCount: number;
  pendingAiCount: number;
  /** Queued recordings that failed every retry; shown with their transcript. */
  failedAiInputs?: PendingAiInput[];
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface SyncFlushReport {
  syncedInvoiceIds: string[];
  failedInvoiceIds: string[];
  syncedReceiptIds: string[];
  processedAiIds: string[];
  /** Parse results of replayed voice recordings, so the open bill can take a late result. */
  aiResults?: Array<{ queuedId: string; result: ParseAiResponse }>;
  pulledDraftsCount: number;
  pulledItemsCount: number;
  pulledPartiesCount: number;
  errors: string[];
}

export interface ClarificationChoice {
  id: string;
  title: string;
  subtitle?: string;
}

export interface ClarificationRequest {
  kind: 'PARTY' | 'ITEM';
  spokenQuery: string;
  choices: ClarificationChoice[];
  /** Optional target draft & line index if clarifying an existing draft. */
  draftId?: string;
  lineIndex?: number;
}

export interface AppPersistedSnapshot {
  session: AuthSession | null;
  language: Language;
  shop: Shop | null;
  items: StockItemWithLive[];
  parties: PartyWithLive[];
  drafts: MobileDraft[];
  invoices: FinalizedInvoice[];
  receipts: ReceiptVoucher[];
  pendingInvoices: PendingSyncInvoice[];
  pendingReceipts: PendingSyncReceipt[];
  pendingAiQueue: PendingAiInput[];
  /** Queued AI inputs that failed MAX_AI_ATTEMPTS times; shown with their transcript. Optional for older snapshots. */
  failedAiInputs?: PendingAiInput[];
  /** Optional for older snapshots. */
  pendingParties?: PendingSyncParty[];
  /** "Not the same" customer pairs, as sorted ids joined by `|` (see store/duplicates). Optional for older snapshots. */
  dismissedDuplicatePairs?: string[];
  /** "Not the same" stock item pairs, as sorted ids joined by `|` (see store/itemDuplicates). Optional for older snapshots. */
  dismissedDuplicateItemPairs?: string[];
  /** Kacha sales (not on the GST bill), kept as a local record. Optional for older snapshots. */
  kachaSlips?: KachaSlip[];
  /** Kacha to pakka: photos and recordings waiting to be read by the server. Optional for older snapshots. */
  pendingCaptures?: PendingCapture[];
  /** Batch of the current kacha to pakka sitting. Optional for older snapshots. */
  kachaBatchId?: string;
  counterSequence: LocalCounterSequence;
  tallyOutbox: TallySyncEvent[];
  lastSyncedAt?: string;
  /** In-progress counter bill, kept across app restarts (see store/draftCart.ts). */
  draftCart?: CartLine[];
  /** The draft the in-progress bill was loaded from; billing it closes that draft. */
  draftSourceId?: string;
  /** Unfinished changes to drafts opened on the Bill tab, by draft id (phone only). */
  draftEdits?: Record<string, DraftEdit>;
  draftPartyId?: string;
  draftPaymentMode?: PaymentMode;
  /** Voice-log records behind the in-progress bill (sent with the invoice on sync). */
  draftVoiceLogIds?: string[];
  /** Words from a voice order that no line used, shown as "Not understood" until fixed or dismissed. */
  draftUnreadNotes?: UnreadNote[];
  /** Cached per-shop item knowledge summaries & price recommendations. */
  knowledgeItems?: KnowledgeItemSummary[];
}

export interface CreateItemPayload {
  name: string;
  tallyName?: string;
  baseUnit: string;
  sellingPrice: number;
  mrp?: number;
  gstSlab: StockItem['gstSlab'];
  hsnCode?: string;
  barcode?: string;
  isTaxInclusive: boolean;
  isQuickItem?: boolean;
  isLooseItem?: boolean;
  gstPending?: boolean;
  openingStock?: number;
  aliases?: string[];
  alternateUnits?: StockItem['alternateUnits'];
}

export interface CreatePartyPayload {
  /** The id the phone already uses for this party. */
  id?: string;
  name: string;
  tallyName?: string;
  role: Party['role'];
  phone?: string;
  gstin?: string;
  stateCode?: string;
  openingBalance?: number;
  aliases?: string[];
}

export interface RecordReceiptPayload {
  partyId: string;
  voucherType: 'RECEIPT' | 'PAYMENT';
  amount: number;
  paymentMode: ReceiptPaymentMode;
  voucherDate?: string;
  narration?: string;
}

export interface UpdateShopSettingsPayload {
  gstMode?: GstMode;
  tallyCashMode?: TallyCashMode;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
}

export interface BillingFinalizeOptions {
  party?: PartyWithLive;
  paymentMode: PaymentMode;
  voucherType?: 'SALES' | 'PURCHASE';
  invoiceDate?: string;
  narration?: string;
  channel?: InvoiceChannel;
  draftId?: string;
  skipStockDeduction?: boolean;
  voiceLogIds?: string[];
}

export interface DraftConfirmPayload {
  draftId: string;
  paymentMode?: PaymentMode;
  partyId?: string;
  lines?: InvoiceLineInput[];
}
