import type {
  FinalizedInvoice,
  GstInvoiceCalculationResult,
  GstSlab,
  KachaBillPriceHint,
  PaymentMode,
  ReceiptVoucher,
  Shop,
  TallySyncEvent,
} from '@kirana/shared';
import type { UnsentWork } from '../unsentWork';
import type { Language, TranslationKey } from '../../i18n';
import type { PendingCapture } from '../kachaBatch';
import type {
  DraftEdit,
  AppTab,
  AuthSession,
  CartLine,
  ClarificationRequest,
  CreateItemPayload,
  CreatePartyPayload,
  DeviceRole,
  KnowledgeItemSummary,
  MobileDraft,
  PartyWithLive,
  RecordReceiptPayload,
  KachaSlip,
  StockItemWithLive,
  SyncStatus,
  UnreadNote,
  UpdateShopSettingsPayload,
} from '../../types';
import type { VoiceNoItemsOutcome } from '../voiceNoItemsOutcome';

/** Result of confirming a draft. `invoice` is absent when every line was kacha. */
export interface ConfirmedDraft {
  invoice?: FinalizedInvoice;
}

export interface KiranStoreValue {
  // Hydration & Navigation
  isReady: boolean;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;

  // Auth & Role
  session: AuthSession | null;
  shop: Shop | null;
  role: DeviceRole;
  isWritable: boolean;
  requestOtp: (phone: string, apiBaseUrl: string) => Promise<{ devOtp?: string }>;
  verifyOtp: (params: {
    phone: string;
    otp: string;
    role: DeviceRole;
    apiBaseUrl: string;
  }) => Promise<void>;
  startOfflineDemo: (role?: DeviceRole) => Promise<void>;
  logout: () => Promise<void>;

  // Language / i18n
  language: Language;
  toggleLanguage: () => void;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;

  // Domain Data
  items: StockItemWithLive[];
  parties: PartyWithLive[];
  drafts: MobileDraft[];
  invoices: FinalizedInvoice[];
  kachaSlips: KachaSlip[];
  receipts: ReceiptVoucher[];
  tallyOutbox: TallySyncEvent[];
  knowledgeItems: KnowledgeItemSummary[];
  getItemSuggestedRate: (item: StockItemWithLive) => number | undefined;
  pendingDraftsCount: number;

  // Cart & Billing
  cart: CartLine[];
  selectedParty: PartyWithLive | null;
  setSelectedParty: (party: PartyWithLive | null) => void;
  /** Customers the speaker may mean (max 2). Never set without a tap; cleared once a customer is set or the cart is cleared. */
  suggestedParties: PartyWithLive[];
  /** Spoken/typed customer name that didn't match an existing party (for 1-tap "+ Add <name>"). */
  suggestedCustomerName: string | null;
  dismissSuggestedCustomerName: () => void;
  quickAddCustomer: (name: string) => Promise<PartyWithLive | null>;
  paymentMode: PaymentMode;
  setPaymentMode: (mode: PaymentMode) => void;
  cartTotals: GstInvoiceCalculationResult | null;
  lastFinalizedInvoice: FinalizedInvoice | null;
  clearLastFinalizedInvoice: () => void;
  /** "Not understood" rows from voice orders that still block "Make bill". */
  unreadNotes: UnreadNote[];
  dismissUnreadNote: (id: string) => void;
  /** Turns a note into a new item line (opens for pricing) and removes the note. Returns the line id. */
  addUnreadNoteAsItem: (id: string) => string | undefined;
  /**
   * "Use as customer" for a Not-understood row or a first-phrase line: removes it and selects the
   * matching customer, or adds the name as a new customer (queued for upload).
   */
  useUnreadAsCustomer: (id: string) => Promise<void>;
  addItemToCart: (
    item: StockItemWithLive,
    options?: { qty?: number; unit?: string; rupeeAmount?: number; rateOverride?: number },
  ) => boolean;
  scanBarcodeToCart: (code: string) => { matched: boolean; message: string };
  applyVoiceOrQuickText: (
    text: string,
    options?: { audioUri?: string; queueOffline?: boolean; /** Caller shows its own "didn't catch that" card. */ quietNoItems?: boolean },
  ) => Promise<{
    addedCount: number;
    queuedOffline: boolean;
    skipped?: 'DUPLICATE';
    customerOrPaymentApplied?: boolean;
    /** Set when a recording was processed but no item reached the cart. */
    outcome?: VoiceNoItemsOutcome;
    transcript?: string;
  }>;
  updateCartQty: (lineId: string, delta: number) => void;
  /** Sets the price of a cart line (new items arrive at ₹0 when no price was spoken). */
  updateCartRate: (lineId: string, rate: number) => void;
  updateCartQtyTo: (lineId: string, qty: number) => void;
  updateCartTotal: (lineId: string, total: number) => void;
  /** Shopkeeper names the line's unit (qty is kept; an alternate unit takes its price). */
  updateCartUnit: (lineId: string, unitText: string) => void;
  updateCartGst: (lineId: string, gstSlab: CartLine['gstSlab'], hsnCode?: string) => void;
  /** Shopkeeper accepts a New / Check line as it is. */
  verifyCartItem: (lineId: string) => void;
  /** Shopkeeper picks the catalog item a voice line should be (product search in the item editor). */
  pickCatalogItemForCartLine: (lineId: string, item: StockItemWithLive) => void;
  /** Shopkeeper makes a voice line a new product with the name typed in the item editor. */
  makeCartLineNewProduct: (lineId: string, name: string) => void;
  /** Moves a cart line to the GST (pakka) bill (true) or to the not-on-bill section (false). */
  setLineOnPakkaBill: (lineId: string, onPakkaBill: boolean) => void;
  removeCartItem: (lineId: string) => void;
  clearCart: () => void;
  /** `invoiceDate`: today or one of the last 7 days (else today). */
  finalizeBill: (narration?: string, invoiceDate?: string) => Promise<FinalizedInvoice | null>;
  saveCartAsKachaSlip: (options?: {
    deductStock?: boolean;
    narration?: string;
  }) => Promise<MobileDraft | null>;

  // Smart Clarification
  activeClarification: ClarificationRequest | null;
  openClarification: (req: ClarificationRequest) => void;
  resolveClarification: (choiceId: string) => Promise<void>;
  dismissClarification: () => void;

  // Drafts & Kacha Bills
  /** Null when not confirmed. `invoice` is absent when every line was kacha (no GST invoice). */
  confirmDraft: (draftId: string) => Promise<ConfirmedDraft | null>;
  approveDrafts: (draftIds: string[]) => Promise<number>;
  /** Edits a draft's own fields (lines, customer, payment, date) on this phone and on the server. */
  updateDraftFields: (draftId: string, patch: DraftFieldsPatch) => void;
  /** Batch of the current kacha to pakka sitting (undefined until the first capture). */
  kachaBatchId?: string;
  startNewKachaBatch: () => void;
  pendingCaptures: PendingCapture[];
  addPendingCapture: (input: { kind: PendingCapture['kind']; uri: string; capturedAt?: string }) => PendingCapture;
  removePendingCapture: (captureId: string) => void;
  retryPendingCapture: (captureId: string) => void;
  tagKachaHint: (draftId: string, lineIndex: number, hint: KachaBillPriceHint) => void;
  resolveDraftCustomer: (draftId: string, partyId: string, saveAlias?: string) => Promise<void>;
  approveDraftGst: (draftId: string, lineIndex: number, gstSlab: number) => Promise<void>;
  loadDraftIntoCart: (draftId: string) => void;
  discardDraft: (draftId: string) => Promise<void>;
  captureKachaPhotoDraft: (params: {
    fileUri?: string;
    rawText?: string;
  }) => Promise<MobileDraft | null>;
  addDemoKachaSlip: () => void;

  // Inventory & Dukaan Dictionary
  createItem: (payload: CreateItemPayload) => Promise<StockItemWithLive | null>;
  resolveItemGst: (itemId: string, gstSlab: GstSlab, hsnCode?: string) => Promise<boolean>;
  recordStockIn: (itemId: string, qty: number, unit?: string) => Promise<boolean>;
  addItemAlias: (itemId: string, alias: string) => Promise<boolean>;
  mergeDuplicateItems: (primaryId: string, duplicateId: string) => Promise<boolean>;
  /** Remembers "Not the same" for two stock items so the finder stops suggesting them (this phone only). */
  dismissDuplicateItemPair: (idA: string, idB: string) => void;
  /** Pair keys the owner marked "Not the same" for stock items (store/itemDuplicates). */
  dismissedDuplicateItemPairs: readonly string[];

  // Parties & Udhaar Khata
  createParty: (payload: CreatePartyPayload) => Promise<PartyWithLive | null>;
  addPartyAlias: (partyId: string, alias: string) => Promise<boolean>;
  recordReceipt: (payload: RecordReceiptPayload) => Promise<ReceiptVoucher | null>;
  mergeDuplicateParties: (primaryId: string, duplicateId: string) => Promise<boolean>;
  /** Pair keys the owner marked "Not the same" (store/duplicates `duplicatePairKey`). */
  dismissedDuplicatePairs: readonly string[];
  /** Remembers "Not the same" for two customers so the finder stops suggesting them. */
  dismissDuplicatePair: (idA: string, idB: string) => void;
  /** Customer page open over the app (from Khata or Orders); null when closed. */
  customerPageId: string | null;
  openCustomerPage: (partyId: string | null) => void;
  /** Merges open drafts of one customer into one draft on the server (null when refused or failed). */
  mergeCustomerDrafts: (draftIds: string[]) => Promise<MobileDraft | null>;

  // TallyPrime & Settings
  updateShopSettings: (patch: UpdateShopSettingsPayload) => Promise<boolean>;
  importTallyMastersXml: (xml: string) => Promise<{ items: number; parties: number } | null>;
  exportTallyMastersXml: () => Promise<string | null>;
  exportTallyVouchersXml: () => Promise<string | null>;
  getInvoicePdfUrl: (invoiceId: string, format: 'thermal' | 'a4') => string | null;
  /** Pulls bills made elsewhere (WhatsApp, other sessions) from the server into Past Bills. */
  refreshInvoices: () => Promise<void>;
  /** clientEventIds of bills saved on this phone but not yet synced. */
  unsyncedInvoiceIds: ReadonlySet<string>;
  getKachaPdfUrl: (draftId: string) => string | null;
  getAuthHeaders: () => Record<string, string>;

  // Sync & Toasts
  syncStatus: SyncStatus;
  syncNow: () => Promise<void>;
  draftEdits: Record<string, DraftEdit>;
  /** What exists only on this phone and a logout would erase. */
  unsent: UnsentWork;
  cartDraftId: string | undefined;
  dismissFailedNotice: (id: string) => void;
  toastMessage: string | null;
  showToast: (message: string) => void;
}

/** Draft fields the phone may change directly (lines carry each line's pakka / not-in-Tally flag). */
export type DraftFieldsPatch = Partial<
  Pick<MobileDraft, 'lines' | 'lineClarifications' | 'partyId' | 'partyName' | 'paymentMode' | 'walkIn' | 'invoiceDate'>
>;
