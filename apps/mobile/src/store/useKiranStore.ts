import {
  audioMimeTypeForUri,
  imageMimeTypeForUri,
  readFileBase64,
} from '../services/audioFile';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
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
import {
  createDemoSnapshot,
  createSampleKachaDraft,
} from '../data/demoShop';
import {
  createDefaultStorage,
  createEmptySnapshot,
  type KiranStorage,
} from '../db/storage';
import {
  getNextLanguage,
  translate,
  type Language,
  type TranslationKey,
} from '../i18n';
import { KiranApiClient } from '../services/api';
import type { PendingCapture } from './kachaBatch';
import { mergeInvoicesById, mergeSyncedSnapshot, runOfflineSync } from '../services/sync';
import type {
  AppPersistedSnapshot,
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
  PendingAiInput,
  RecordReceiptPayload,
  KachaSlip,
  StockItemWithLive,
  SyncStatus,
  UnreadNote,
  UpdateShopSettingsPayload,
} from '../types';
import {
  addItemAliasLocally,
  addPartyAliasLocally,
  applyKachaHintToDraft,
  applyMergeItemsLocally,
  applyMergePartiesLocally,
  applyReceiptLocally,
  applyStockInLocally,
  applyLateVoiceResult,
  applyVoiceLinesToCart,
  assertCanWrite,
  buildCartLineFromItem,
  buildLocalKachaDraftFromText,
  canWrite,
  canMakeBill,
  cartLinesNeedingVerification,
  invoiceLineToCartLine,
  approveDraftLineGstLocally,
  draftVerificationChecks,
  verifyCartLine,
  aliasToTeach,
  chooseCatalogItemForLine,
  newProductForCartLine,
  cartToVoiceContext,
  computeCartTotals,
  confirmDraftLocally,
  createItemLocally,
  createPartyLocally,
  draftToCartLines,
  finalizeOfflineInvoice,
  findItemByBarcode,
  generateOfflineMastersXmlPreview,
  generateOfflineVouchersXmlPreview,
  makeClientId,
  parseQuickOrderText,
  removeCartLine,
  resolveDraftParty,
  resolveItemGstLocally,
  reverseKachaStockLocally,
  saveCartAsKachaSlipLocally,
  setCartLineOnPakkaBill,
  setCartLineGst,
  setCartLineRate,
  setCartLineQty,
  setCartLineTotal,
  changeLineUnit,
  updateCartLineQty,
  upsertCartLine,
  newCustomerChipName,
} from './billingLogic';
import { draftSnapshotMatches, restoreDraftCart } from './draftCart';
import { duplicatePairKey } from './duplicates';
import {
  applyUseAsCustomer,
  firstUnreadPhrase,
  firstUnreadPhraseLine,
  strongPartyForName,
} from './unreadFirst';
import { createVoiceSubmitGuard } from './voiceSubmitGuard';
import { decideVoiceNoItemsOutcome, type VoiceNoItemsOutcome } from './voiceNoItemsOutcome';
import Constants from 'expo-constants';
import { refreshSavedApiUrl } from '../services/defaultApiUrl';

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
  finalizeBill: (narration?: string) => Promise<FinalizedInvoice | null>;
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

  // Parties & Udhaar Khata
  createParty: (payload: CreatePartyPayload) => Promise<PartyWithLive | null>;
  addPartyAlias: (partyId: string, alias: string) => Promise<boolean>;
  recordReceipt: (payload: RecordReceiptPayload) => Promise<ReceiptVoucher | null>;
  mergeDuplicateParties: (primaryId: string, duplicateId: string) => Promise<boolean>;
  /** Pair keys the owner marked "Not the same" (store/duplicates `duplicatePairKey`). */
  dismissedDuplicatePairs: readonly string[];
  /** Remembers "Not the same" for two customers so the finder stops suggesting them. */
  dismissDuplicatePair: (idA: string, idB: string) => void;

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
  toastMessage: string | null;
  showToast: (message: string) => void;
}

/** Draft fields the phone may change directly (lines carry each line's pakka / not-in-Tally flag). */
export type DraftFieldsPatch = Partial<
  Pick<MobileDraft, 'lines' | 'lineClarifications' | 'partyId' | 'partyName' | 'paymentMode' | 'walkIn' | 'invoiceDate'>
>;

const EMPTY_PAIR_KEYS: readonly string[] = [];

const KiranStoreContext = createContext<KiranStoreValue | null>(null);

export interface KiranProviderProps {
  children: React.ReactNode;
  storage?: KiranStorage;
}

export function KiranProvider({ children, storage }: KiranProviderProps) {
  const storageRef = useRef<KiranStorage>(storage ?? createDefaultStorage());
  const apiRef = useRef<KiranApiClient>(
    new KiranApiClient({ baseUrl: 'http://localhost:4000' }),
  );

  const [isReady, setIsReady] = useState(false);
  const [snapshot, setSnapshot] = useState<AppPersistedSnapshot>(createEmptySnapshot);
  // Latest snapshot for actions that run several writes in a row (approveDrafts).
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [activeTab, setActiveTab] = useState<AppTab>('billing');
  const [cart, setCart] = useState<CartLine[]>([]);
  // Identifies the bill being built. A recording queued now carries it; a late result joins only while this bill is still open.
  const billSessionRef = useRef<string>(makeClientId('bill'));
  const [voiceLogIds, setVoiceLogIds] = useState<string[]>([]);
  // Heard words no bill line used; they block "Make bill" until fixed or dismissed.
  const [unreadNotes, setUnreadNotes] = useState<UnreadNote[]>([]);
  const [selectedParty, setSelectedPartyState] = useState<PartyWithLive | null>(null);
  const [suggestedParties, setSuggestedParties] = useState<PartyWithLive[]>([]);
  const [suggestedCustomerName, setSuggestedCustomerName] = useState<string | null>(null);
  const selectedPartyRef = useRef<PartyWithLive | null>(null);
  const setSelectedParty = useCallback((party: PartyWithLive | null) => {
    selectedPartyRef.current = party;
    setSelectedPartyState(party);
    if (party) {
      setSuggestedParties((prev) => (prev.length > 0 ? [] : prev));
      setSuggestedCustomerName(null);
    }
  }, []);
  const dismissSuggestedCustomerName = useCallback(() => {
    setSuggestedCustomerName(null);
  }, []);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  // Latest committed cart, for reads that happen after an await (voice results).
  const cartRef = useRef<CartLine[]>(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [lastFinalizedInvoice, setLastFinalizedInvoice] =
    useState<FinalizedInvoice | null>(null);
  const [activeClarification, setActiveClarification] =
    useState<ClarificationRequest | null>(null);
  const [isOnline, setIsOnline] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | undefined>(undefined);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  }, []);

  const persistSnapshot = useCallback((next: AppPersistedSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
    void storageRef.current.saveSnapshot(next);
  }, []);

  // Hydrate persisted SQLite/Memory state on app boot
  useEffect(() => {
    let active = true;
    (async () => {
      await storageRef.current.init();
      const loaded = await storageRef.current.loadSnapshot();
      if (!active) return;
      if (loaded.session) {
        // The Mac's Wi-Fi IP may have changed since login (development only).
        const apiBaseUrl = refreshSavedApiUrl(
          loaded.session.apiBaseUrl,
          Constants.expoConfig?.hostUri,
        );
        if (apiBaseUrl !== loaded.session.apiBaseUrl) {
          loaded.session = { ...loaded.session, apiBaseUrl };
          void storageRef.current.saveSnapshot(loaded);
        }
        apiRef.current.setBaseUrl(loaded.session.apiBaseUrl);
        apiRef.current.setAuthToken(loaded.session.token);
      }
      const restored = restoreDraftCart(loaded);
      setSnapshot(loaded);
      setCart(restored.cart);
      setVoiceLogIds(restored.voiceLogIds);
      setUnreadNotes(restored.unreadNotes);
      setSelectedParty(restored.party);
      setPaymentMode(restored.paymentMode);
      setIsReady(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Keep the in-progress bill in the persisted snapshot so an app restart resumes it.
  // Runs only after hydration (so the empty initial cart cannot overwrite the saved one).
  // The functional setter keeps any other snapshot fields that changed meanwhile. The
  // draft fields are compared with the snapshot, so a snapshot written by another path
  // (sync, finalize) that carries an older draft is corrected to the current cart.
  const draftPartyId = selectedParty?.id;
  useEffect(() => {
    if (!isReady) return;
    setSnapshot((prev) => {
      if (draftSnapshotMatches(prev, cart, draftPartyId, paymentMode, voiceLogIds, unreadNotes)) {
        return prev;
      }
      const next: AppPersistedSnapshot = {
        ...prev,
        draftCart: cart,
        draftPartyId,
        draftPaymentMode: paymentMode,
        draftVoiceLogIds: voiceLogIds,
        draftUnreadNotes: unreadNotes,
      };
      void storageRef.current.saveSnapshot(next);
      return next;
    });
  }, [
    cart,
    draftPartyId,
    paymentMode,
    voiceLogIds,
    unreadNotes,
    isReady,
    snapshot.draftCart,
    snapshot.draftVoiceLogIds,
    snapshot.draftPartyId,
    snapshot.draftPaymentMode,
  ]);

  const role: DeviceRole = snapshot.session?.role ?? 'READ_ONLY_STAFF';
  const isWritable = canWrite(role);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(snapshot.language, key, params),
    [snapshot.language],
  );

  const guardWrite = useCallback((): boolean => {
    try {
      assertCanWrite(role);
      return true;
    } catch {
      showToast(translate(snapshot.language, 'readOnlyBlockedAction'));
      return false;
    }
  }, [role, showToast, snapshot.language]);

  // --- Language ---
  const setLanguage = useCallback(
    (lang: Language) => {
      const next: AppPersistedSnapshot = { ...snapshot, language: lang };
      persistSnapshot(next);
    },
    [persistSnapshot, snapshot],
  );

  const toggleLanguage = useCallback(() => {
    setLanguage(getNextLanguage(snapshot.language));
  }, [setLanguage, snapshot.language]);

  // --- Sync Engine ---
  const syncNow = useCallback(async () => {
    // Start from the current state, not this render's copy: a stale copy written back after the
    // sync used to restore removed captures and resend them in a loop.
    const base = snapshotRef.current;
    if (!base.session || base.session.isDemoMode) {
      setIsOnline(false);
      return;
    }
    setIsSyncing(true);
    setLastSyncError(undefined);
    try {
      apiRef.current.setBaseUrl(base.session.apiBaseUrl);
      apiRef.current.setAuthToken(base.session.token);
      const res = await runOfflineSync({
        snapshot: base,
        apiClient: apiRef.current,
        storage: storageRef.current,
        readFileBase64,
      });
      // Changes made while the sync ran (captures sent, bills queued) are kept.
      persistSnapshot(mergeSyncedSnapshot(base, res.snapshot, snapshotRef.current));
      setIsOnline(res.isOnline);
      // Replayed recordings from the bill that is still open join it as checks; other late results stay in Orders.
      const openSession = billSessionRef.current;
      const joining = (res.report.aiResults ?? []).filter(
        (entry) =>
          base.pendingAiQueue.find((q) => q.id === entry.queuedId)?.cartSessionId ===
          openSession,
      );
      if (joining.length > 0) {
        for (const entry of joining) {
          setCart((prev) => applyLateVoiceResult(prev, [], entry.result).cart);
          setUnreadNotes((prev) => applyLateVoiceResult([], prev, entry.result).notes);
        }
        showToast(t('lateVoiceJoinedToast'));
      }
      if (res.report.errors.length > 0) {
        setLastSyncError(res.report.errors[0]);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [persistSnapshot]);

  // --- Auth ---
  const requestOtp = useCallback(async (phone: string, apiBaseUrl: string) => {
    apiRef.current.setBaseUrl(apiBaseUrl);
    const res = await apiRef.current.requestOtp(phone);
    return { devOtp: res.devOtp };
  }, []);

  const verifyOtp = useCallback(
    async (params: {
      phone: string;
      otp: string;
      role: DeviceRole;
      apiBaseUrl: string;
    }) => {
      apiRef.current.setBaseUrl(params.apiBaseUrl);
      const deviceId = makeClientId('dev');
      const res = await apiRef.current.verifyOtp({
        phone: params.phone,
        otp: params.otp,
        role: params.role,
        deviceId,
        deviceName: 'Kiran Mobile App',
      });

      apiRef.current.setAuthToken(res.token);

      const session: AuthSession = {
        token: res.token,
        userId: res.user.id,
        phone: res.user.phone,
        deviceId: res.deviceId || deviceId,
        role: res.role,
        shopId: res.shopId,
        isDemoMode: false,
        apiBaseUrl: params.apiBaseUrl,
      };

      const initial: AppPersistedSnapshot = {
        ...createEmptySnapshot(),
        language: snapshot.language,
        session,
        shop: res.shop,
      };

      const synced = await runOfflineSync({
        snapshot: initial,
        apiClient: apiRef.current,
        storage: storageRef.current,
        readFileBase64,
      });

      setSnapshot(synced.snapshot);
      setIsOnline(synced.isOnline);
      setCart([]);
      setVoiceLogIds([]);
      setSelectedParty(null);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode('CASH');
      setActiveTab('billing');
    },
    [setSelectedParty, snapshot.language],
  );

  const startOfflineDemo = useCallback(
    async (demoRole: DeviceRole = 'PRIMARY_COUNTER') => {
      const demo = createDemoSnapshot(demoRole);
      demo.language = snapshot.language;
      persistSnapshot(demo);
      setIsOnline(false);
      setCart([]);
      setVoiceLogIds([]);
      setSelectedParty(null);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode('CASH');
      setActiveTab('billing');
    },
    [persistSnapshot, setSelectedParty, snapshot.language],
  );

  const logout = useCallback(async () => {
    await storageRef.current.clear();
    const empty = createEmptySnapshot();
    empty.language = snapshot.language;
    setSnapshot(empty);
    setCart([]);
    setVoiceLogIds([]);
    setSelectedParty(null);
    setSuggestedParties([]);
    setSuggestedCustomerName(null);
    setPaymentMode('CASH');
    setLastFinalizedInvoice(null);
    setActiveClarification(null);
    setIsOnline(false);
    apiRef.current.setAuthToken(undefined);
  }, [setSelectedParty, snapshot.language]);

  // --- Knowledge Recommendations ---
  const knowledgeItems = useMemo(
    () => snapshot.knowledgeItems ?? [],
    [snapshot.knowledgeItems],
  );

  const getItemSuggestedRate = useCallback(
    (item: StockItemWithLive): number | undefined => {
      const lowerName = item.name.trim().toLowerCase();
      const match = knowledgeItems.find(
        (k) => k.itemKey === item.id || k.itemName.trim().toLowerCase() === lowerName,
      );
      const paise = match?.recommendation?.suggestedRatePaise;
      if (paise !== undefined && paise > 0) {
        return Math.round(paise) / 100;
      }
      return undefined;
    },
    [knowledgeItems],
  );

  // --- Cart & Billing ---
  const cartTotals = useMemo(() => {
    if (!snapshot.shop || cart.length === 0) return null;
    return computeCartTotals(cart, snapshot.shop, selectedParty);
  }, [cart, selectedParty, snapshot.shop]);

  const addItemToCart = useCallback(
    (
      item: StockItemWithLive,
      options?: { qty?: number; unit?: string; rupeeAmount?: number; rateOverride?: number },
    ) => {
      if (!guardWrite()) return false;
      const suggestedRate = getItemSuggestedRate(item);
      const line = buildCartLineFromItem(item, {
        ...options,
        ...(suggestedRate !== undefined ? { suggestedRate } : {}),
      });
      setCart((prev) => upsertCartLine(prev, line));
      return true;
    },
    [getItemSuggestedRate, guardWrite],
  );

  const scanBarcodeToCart = useCallback(
    (code: string): { matched: boolean; message: string } => {
      if (!guardWrite()) {
        return { matched: false, message: t('readOnlyBlockedAction') };
      }
      const match = findItemByBarcode(code, snapshot.items);
      if (!match) {
        return { matched: false, message: t('barcodeNotFound', { code }) };
      }
      const line = buildCartLineFromItem(match.item, {
        qty: 1,
        unit: match.unit,
        rateOverride: match.rate,
      });
      setCart((prev) => upsertCartLine(prev, line));
      const msg = t('barcodeMatchedPack', { item: match.item.name, unit: match.unit });
      showToast(msg);
      return { matched: true, message: msg };
    },
    [guardWrite, showToast, snapshot.items, t],
  );

  // Recordings already in flight or already applied/queued (by audio file URI). See voiceSubmitGuard.ts.
  const voiceGuardRef = useRef(createVoiceSubmitGuard());

  const runVoiceOrQuickText = useCallback(
    async (
      text: string,
      options?: { audioUri?: string; queueOffline?: boolean; /** Caller shows its own "didn't catch that" card. */ quietNoItems?: boolean },
    ): Promise<{
      addedCount: number;
      queuedOffline: boolean;
      notSent?: boolean;
      customerOrPaymentApplied?: boolean;
      transcript?: string;
      unreadAdded?: number;
    }> => {
      if (!guardWrite()) return { addedCount: 0, queuedOffline: false };

      const audioUri = options?.audioUri;
      const session = snapshot.session;
      const serverSession = session && !session.isDemoMode ? session : null;
      const sendAudioNow = Boolean(audioUri && serverSession && isOnline && !options?.queueOffline);

      // A customer is suggested (never set) unless one is already chosen.
      // The heard name also gets its "+ New customer" chip, shown next to the candidate chips.
      const offerPartySuggestions = (
        suggestions: Array<{ partyId: string }> | undefined,
        spokenName?: string,
      ) => {
        if (!suggestions || suggestions.length === 0 || selectedPartyRef.current) return false;
        const found = suggestions
          .map((s) => snapshot.parties.find((p) => p.id === s.partyId))
          .filter((p): p is PartyWithLive => Boolean(p))
          .slice(0, 2);
        if (found.length > 0) {
          setSuggestedParties(found);
          setSuggestedCustomerName(newCustomerChipName(spokenName, found.map((p) => p.name)));
          return true;
        }
        return false;
      };

      // Typed text is parsed on the phone right away, unless a recording is being sent to the
      // server with it (the server parses both together; doing both would add items twice).
      let addedCount = 0;
      let customerOrPaymentApplied = false;
      let localStatusToast: string | undefined;
      if (!sendAudioNow) {
        const parsed = parseQuickOrderText(text, snapshot.items, snapshot.parties);
        if (parsed.matchedParty) {
          setSelectedParty(parsed.matchedParty);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSetToast', { name: parsed.matchedParty.name });
        } else if (parsed.partySuggestions.length > 0 && !selectedPartyRef.current) {
          setSuggestedParties(parsed.partySuggestions);
          setSuggestedCustomerName(null);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSuggestToast', {
            name: parsed.partySuggestions.map((p) => p.name).join(', '),
          });
        } else if (parsed.unknownPartyName && !selectedPartyRef.current) {
          setSuggestedCustomerName(parsed.unknownPartyName);
          setSuggestedParties([]);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSuggestToast', { name: parsed.unknownPartyName });
        }

        if (parsed.paymentMode) {
          setPaymentMode(parsed.paymentMode);
          customerOrPaymentApplied = true;
          localStatusToast ??= t('paymentModeSetToast', {
            mode:
              parsed.paymentMode === 'CREDIT'
                ? t('payUdhaar')
                : parsed.paymentMode === 'UPI'
                  ? t('payUpi')
                  : t('payCash'),
          });
        }

        if (parsed.lines.length > 0) {
          const enrichedLines = parsed.lines.map((l) => {
            if (l.suggestedRate !== undefined) return l;
            const item = snapshot.items.find((i) => i.id === l.itemId);
            const sr = item ? getItemSuggestedRate(item) : undefined;
            return sr !== undefined ? { ...l, suggestedRate: sr } : l;
          });
          setCart((prev) => enrichedLines.reduce((acc, l) => upsertCartLine(acc, l), prev));
        }
        if (parsed.clarifications.length > 0) setActiveClarification(parsed.clarifications[0]);
        addedCount = parsed.lines.length;
        const newCount = parsed.lines.filter((l) => l.isNewItem).length;
        if (newCount > 0) {
          showToast(t('voiceNewItemsAdded', { count: String(newCount) }));
        } else if (addedCount === 0 && customerOrPaymentApplied && localStatusToast && !audioUri) {
          showToast(localStatusToast);
        }
      }

      // Offline demo shop: there is no server to turn speech into items.
      if (audioUri && !serverSession) {
        showToast(t('voiceNeedsServer'));
        return { addedCount, queuedOffline: false, notSent: true, customerOrPaymentApplied };
      }
      if (!serverSession || !(options?.queueOffline || !isOnline || audioUri)) {
        return { addedCount, queuedOffline: false, customerOrPaymentApplied };
      }

      const queueForLater = () => {
        const queued: PendingAiInput = {
          id: makeClientId('ai_voice'),
          shopId: serverSession.shopId,
          kind: 'VOICE',
          transcriptText: text,
          fileUri: audioUri,
          ...(audioUri ? { mimeType: audioMimeTypeForUri(audioUri) } : {}),
          cartSessionId: billSessionRef.current,
          createdAt: new Date().toISOString(),
          attempts: 0,
        };
        persistSnapshot({
          ...snapshot,
          pendingAiQueue: [...snapshot.pendingAiQueue, queued],
        });
        showToast(t('offlineVoiceQueuedToast'));
      };

      if (!sendAudioNow) {
        queueForLater();
        return { addedCount, queuedOffline: true, customerOrPaymentApplied };
      }

      try {
        const audioBase64 = await readFileBase64(audioUri!);
        if (!audioBase64) {
          showToast(t('voiceRecordingEmpty'));
          return { addedCount, queuedOffline: false, notSent: true };
        }
        const res = await apiRef.current.parseVoice(serverSession.shopId, {
          audioBase64,
          mimeType: audioMimeTypeForUri(audioUri!),
          ...(text.trim() ? { text: text.trim() } : {}),
          // Lets the speaker refer back to items from earlier recordings ("cheeni 3 kilo kar do").
          ...(cart.length > 0 ? { currentCart: cartToVoiceContext(cart) } : {}),
        });
        const draft = res.draft;
        // Words no line used: each becomes a "Not understood" row that blocks the bill.
        // The FIRST thing said, if it is not understood, becomes a new-item line (the customer's name
        // is typically first). Other unread words stay "Not understood" rows that block the bill.
        const unreadTexts = (res.unreadText ?? []).filter((text) => text.trim() !== '');
        const firstPhrase = firstUnreadPhrase(
          res.transcript ?? '',
          unreadTexts,
          (res.voiceLines ?? []).filter((v) => v.line).map((v) => ({ heardText: v.rawText })),
        );
        const heardUnread: UnreadNote[] = unreadTexts
          .filter((text) => text !== firstPhrase)
          .map((text) => ({ id: makeClientId('unread'), text }));
        const unreadCount = unreadTexts.length;
        if (heardUnread.length > 0) setUnreadNotes((prev) => [...prev, ...heardUnread]);
        if (firstPhrase) {
          setCart((prev) => upsertCartLine(prev, firstUnreadPhraseLine(firstPhrase)));
          addedCount += 1;
        }

        // Always apply customer and payment mode from the parse, even if 0 item lines came back.
        let onlineCustomerOrPayment = false;
        let onlineStatusToast: string | undefined;
        if (draft?.partyId) {
          const matched = snapshot.parties.find((p) => p.id === draft.partyId) ?? null;
          if (matched) {
            setSelectedParty(matched);
            onlineCustomerOrPayment = true;
            onlineStatusToast = t('customerSetToast', { name: matched.name });
          }
        } else if (res.partySuggestions && res.partySuggestions.length > 0) {
          if (offerPartySuggestions(res.partySuggestions, res.partySpokenName ?? res.partyRawText)) {
            onlineCustomerOrPayment = true;
            onlineStatusToast = t('customerSuggestToast', {
              name: res.partySuggestions.map((p) => p.partyName).join(', '),
            });
          }
        } else if ((res.partySpokenName ?? res.partyRawText) && !selectedPartyRef.current) {
          // "+ New customer" chip: the name as heard. One tap adds it and selects it.
          const heardName = (res.partySpokenName ?? res.partyRawText)!;
          setSuggestedCustomerName(heardName);
          setSuggestedParties([]);
          onlineCustomerOrPayment = true;
          onlineStatusToast = t('customerSuggestToast', { name: heardName });
        }

        const resolvedPayMode = res.paymentMode ?? draft?.paymentMode;
        if (resolvedPayMode === 'CREDIT' || resolvedPayMode === 'UPI') {
          setPaymentMode(resolvedPayMode);
          onlineCustomerOrPayment = true;
          onlineStatusToast ??= t('paymentModeSetToast', {
            mode: resolvedPayMode === 'CREDIT' ? t('payUdhaar') : t('payUpi'),
          });
        }

        if (res.voiceLines && res.voiceLines.length > 0) {
          // The server-side draft was only the vehicle for the parse; drop it so it can't be
          // confirmed a second time from the Drafts screen. The cart is the review step.
          if (draft) void apiRef.current.deleteDraft(serverSession.shopId, draft.id).catch(() => {});
          // The request waited on the network: apply the voice lines to the cart as it is now,
          // so taps made meanwhile are kept. Counts for the toast use the latest committed cart.
          const voiceLines = res.voiceLines.map((v) => {
            if (v.suggestedRate !== undefined || !v.line) return v;
            const item = snapshot.items.find((i) => i.id === v.line?.itemId);
            const sr = item ? getItemSuggestedRate(item) : undefined;
            return sr !== undefined ? { ...v, suggestedRate: sr } : v;
          });
          const change = applyVoiceLinesToCart(cartRef.current, voiceLines, snapshot.items);
          const touched = change.added + change.updated + change.removed;
          if (touched > 0) {
            setCart((prev) => applyVoiceLinesToCart(prev, voiceLines, snapshot.items).cart);
            if (res.voiceLogId) {
              const voiceLogId = res.voiceLogId;
              setVoiceLogIds((prev) => (prev.includes(voiceLogId) ? prev : [...prev, voiceLogId]));
            }
            showToast(
              t('voiceCartChanged', {
                added: String(change.added),
                updated: String(change.updated),
                removed: String(change.removed),
              }) + (change.newItems > 0 ? ` ${t('voiceNewItemsAdded', { count: String(change.newItems) })}` : ''),
            );
            return {
              addedCount: addedCount + change.added + change.updated,
              queuedOffline: false,
              customerOrPaymentApplied: onlineCustomerOrPayment,
            };
          }
        }
        const lines = draft ? draftToCartLines(draft) : [];
        if (draft && lines.length > 0) {
          // The counter cart is the review step: the owner checks the AI's items before billing.
          setCart((prev) => lines.reduce((acc, l) => upsertCartLine(acc, l), prev));
          // The server-side draft was only the vehicle for the parse; drop it so it can't be
          // confirmed a second time from the Drafts screen.
          void apiRef.current.deleteDraft(serverSession.shopId, draft.id).catch(() => {});
          showToast(t('voiceItemsAdded', { count: String(lines.length) }));
          return {
            addedCount: addedCount + lines.length,
            queuedOffline: false,
            customerOrPaymentApplied: onlineCustomerOrPayment,
          };
        }
        if (draft) {
          void apiRef.current.deleteDraft(serverSession.shopId, draft.id).catch(() => {});
        }
        if (onlineCustomerOrPayment && onlineStatusToast) {
          showToast(onlineStatusToast);
          return {
            addedCount,
            queuedOffline: false,
            customerOrPaymentApplied: true,
          };
        }
        const transcript = res.transcript?.trim() ?? '';
        if (transcript.startsWith('[Offline dev mode')) {
          showToast(t('voiceServerNoAi'));
        } else if (unreadCount > 0) {
          // The "Not understood" rows say what was heard: no toast or card on top of them.
        } else if (options?.quietNoItems) {
          // The mic button shows the "didn't catch that" card instead of a toast.
        } else if (transcript) {
          showToast(t('voiceHeardNoItems', { transcript }));
        } else {
          showToast(t('voiceParsedNothing'));
        }
        return {
          addedCount,
          queuedOffline: false,
          customerOrPaymentApplied: false,
          transcript,
          unreadAdded: unreadCount,
        };
      } catch {
        queueForLater();
        return { addedCount, queuedOffline: true, customerOrPaymentApplied };
      }
    },
    [
      cart,
      getItemSuggestedRate,
      guardWrite,
      isOnline,
      persistSnapshot,
      setSelectedParty,
      showToast,
      snapshot,
      t,
    ],
  );

  /**
   * One recording is applied at most once: a second tap or a repeated call while the first is in
   * flight (or after it was applied/queued) returns without calling the server.
   */
  const applyVoiceOrQuickText = useCallback(
    async (
      text: string,
      options?: { audioUri?: string; queueOffline?: boolean; /** Caller shows its own "didn't catch that" card. */ quietNoItems?: boolean },
    ): Promise<{
      addedCount: number;
      queuedOffline: boolean;
      skipped?: 'DUPLICATE';
      customerOrPaymentApplied?: boolean;
      outcome?: VoiceNoItemsOutcome;
      transcript?: string;
    }> => {
      const audioUri = options?.audioUri;
      const guard = voiceGuardRef.current;
      if (!guard.tryBegin(audioUri)) return { addedCount: 0, queuedOffline: false, skipped: 'DUPLICATE' };
      let result: {
        addedCount: number;
        queuedOffline: boolean;
        notSent?: boolean;
        customerOrPaymentApplied?: boolean;
        transcript?: string;
        unreadAdded?: number;
      };
      try {
        result = await runVoiceOrQuickText(text, options);
      } catch (error) {
        guard.finish(audioUri, false);
        throw error;
      }
      guard.finish(audioUri, !result.notSent);
      // Nothing understood: the server draft was already deleted in runVoiceOrQuickText on every
      // no-items path. Tell the mic button why, so it can show a card with Speak again / Dismiss.
      // Not-understood rows already explain a recording whose words no line used.
      const noItems = result.unreadAdded
        ? undefined
        : decideVoiceNoItemsOutcome({
            hadAudio: Boolean(audioUri),
            addedCount: result.addedCount,
            customerOrPaymentApplied: Boolean(result.customerOrPaymentApplied),
            queuedOffline: result.queuedOffline,
            notSent: result.notSent,
            transcript: result.transcript,
          });
      return {
        addedCount: result.addedCount,
        queuedOffline: result.queuedOffline,
        ...(result.customerOrPaymentApplied !== undefined
          ? { customerOrPaymentApplied: result.customerOrPaymentApplied }
          : {}),
        ...(noItems ? { outcome: noItems.outcome, transcript: noItems.transcript } : {}),
      };
    },
    [runVoiceOrQuickText],
  );

  const updateCartQty = useCallback(
    (lineId: string, delta: number) => {
      if (!guardWrite()) return;
      setCart((prev) => updateCartLineQty(prev, lineId, delta));
    },
    [guardWrite],
  );

  const updateCartRate = useCallback(
    (lineId: string, rate: number) => {
      if (!guardWrite()) return;
      setCart((prev) => setCartLineRate(prev, lineId, rate));
    },
    [guardWrite],
  );

  const updateCartQtyTo = useCallback(
    (lineId: string, qty: number) => {
      if (!guardWrite()) return;
      setCart((prev) => setCartLineQty(prev, lineId, qty));
    },
    [guardWrite],
  );

  const updateCartTotal = useCallback(
    (lineId: string, total: number) => {
      if (!guardWrite()) return;
      setCart((prev) => setCartLineTotal(prev, lineId, total));
    },
    [guardWrite],
  );

  const updateCartUnit = useCallback(
    (lineId: string, unitText: string) => {
      if (!guardWrite()) return;
      const items = snapshot.items;
      setCart((prev) =>
        prev.map((l) =>
          l.lineId === lineId
            ? changeLineUnit(l, unitText, items.find((i) => i.id === l.itemId))
            : l,
        ),
      );
    },
    [guardWrite, snapshot.items],
  );

  const updateCartGst = useCallback(
    (lineId: string, gstSlab: CartLine['gstSlab'], hsnCode?: string) => {
      if (!guardWrite()) return;
      setCart((prev) => setCartLineGst(prev, lineId, gstSlab, hsnCode));
    },
    [guardWrite],
  );

  const setLineOnPakkaBill = useCallback(
    (lineId: string, onPakkaBill: boolean) => {
      if (!guardWrite()) return;
      setCart((prev) => setCartLineOnPakkaBill(prev, lineId, onPakkaBill));
    },
    [guardWrite],
  );

  // A spoken word the shopkeeper confirmed for a catalog item is saved as an alias of that item, so
  // the next "tea" matches directly. Never blocks billing: failures are only logged.
  const teachSpokenAlias = useCallback(
    (line: CartLine, itemId: string) => {
      const alias = aliasToTeach(
        { ...line, itemId },
        snapshot.items.find((i) => i.id === itemId),
      );
      if (!alias) return;
      try {
        const updatedItems = addItemAliasLocally(role, snapshot.items, itemId, alias);
        persistSnapshot({ ...snapshot, items: updatedItems });
      } catch (error) {
        console.warn('Could not save spoken alias locally', error);
      }
      if (snapshot.session && !snapshot.session.isDemoMode) {
        apiRef.current
          .addItemAlias(snapshot.session.shopId, itemId, alias, 'VERIFY')
          .catch((error: unknown) => console.warn('Could not save spoken alias', error));
      }
    },
    [persistSnapshot, role, snapshot],
  );

  const verifyCartItem = useCallback(
    (lineId: string) => {
      if (!guardWrite()) return;
      const line = cart.find((l) => l.lineId === lineId);
      setCart((prev) => verifyCartLine(prev, lineId));
      if (line) teachSpokenAlias(line, line.itemId);
    },
    [cart, guardWrite, teachSpokenAlias],
  );

  const pickCatalogItemForCartLine = useCallback(
    (lineId: string, item: StockItemWithLive) => {
      if (!guardWrite()) return;
      const line = cart.find((l) => l.lineId === lineId);
      setCart((prev) => chooseCatalogItemForLine(prev, lineId, item));
      if (line) teachSpokenAlias(line, item.id);
    },
    [cart, guardWrite, teachSpokenAlias],
  );

  const makeCartLineNewProduct = useCallback(
    (lineId: string, name: string) => {
      if (!guardWrite()) return;
      setCart((prev) => newProductForCartLine(prev, lineId, name));
    },
    [guardWrite],
  );

  const removeCartItem = useCallback(
    (lineId: string) => {
      if (!guardWrite()) return;
      setCart((prev) => removeCartLine(prev, lineId));
    },
    [guardWrite],
  );

  const dismissUnreadNote = useCallback((id: string) => {
    setUnreadNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const addUnreadNoteAsItem = useCallback(
    (id: string): string | undefined => {
      if (!guardWrite()) return undefined;
      const note = unreadNotes.find((n) => n.id === id);
      if (!note) return undefined;
      // Same as a heard item the app could not match: a new item at ₹0 that must be priced
      // (and given a GST slab) before the bill can be made.
      const line = invoiceLineToCartLine(buildProvisionalInvoiceLine({ spokenName: note.text }), {
        isNewItem: true,
      });
      setCart((prev) => upsertCartLine(prev, line));
      setUnreadNotes((prev) => prev.filter((n) => n.id !== id));
      return line.lineId;
    },
    [guardWrite, unreadNotes],
  );

  const clearCart = useCallback(() => {
    billSessionRef.current = makeClientId('bill');
    setCart([]);
    setVoiceLogIds([]);
    setUnreadNotes([]);
    setSelectedParty(null);
    setSuggestedParties([]);
    setSuggestedCustomerName(null);
    setPaymentMode('CASH');
  }, [setSelectedParty]);

  const finalizeBill = useCallback(
    async (narration?: string): Promise<FinalizedInvoice | null> => {
      if (!guardWrite() || !snapshot.shop || cart.length === 0) return null;
      // Nothing is billed until every new / guessed / ₹0 line has been verified by a person.
      if (!canMakeBill(cart, unreadNotes)) {
        const unverified = cartLinesNeedingVerification(cart);
        showToast(
          unverified.length > 0
            ? t('cartNeedsVerification', { items: unverified.map((l) => l.itemName).join(', ') })
            : t('unreadNotesBlockBill'),
        );
        return null;
      }

      const result = finalizeOfflineInvoice({
        role,
        shop: snapshot.shop,
        cart,
        items: snapshot.items,
        parties: snapshot.parties,
        counterSequence: snapshot.counterSequence,
        options: {
          party: selectedParty ?? undefined,
          paymentMode,
          narration,
          channel: 'COUNTER_APP',
          voiceLogIds,
        },
      });

      const next: AppPersistedSnapshot = {
        ...snapshot,
        items: result.updatedItems,
        parties: result.updatedParties,
        invoices: result.invoice ? [result.invoice, ...snapshot.invoices] : snapshot.invoices,
        pendingInvoices: [...snapshot.pendingInvoices, result.pendingSync],
        counterSequence: result.nextCounterSequence,
        tallyOutbox: result.outboxEvent
          ? [result.outboxEvent, ...snapshot.tallyOutbox]
          : snapshot.tallyOutbox,
        kachaSlips: result.kachaSlip
          ? [result.kachaSlip, ...(snapshot.kachaSlips ?? [])]
          : snapshot.kachaSlips,
        // The bill is final: it must not come back as a draft after a restart.
        draftCart: [],
        draftPartyId: undefined,
        draftPaymentMode: undefined,
        draftVoiceLogIds: [],
        draftUnreadNotes: [],
      };

      persistSnapshot(next);
      billSessionRef.current = makeClientId('bill');
      setCart([]);
      setVoiceLogIds([]);
      setUnreadNotes([]);
      setSelectedParty(null);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode('CASH');
      if (result.invoice) {
        setLastFinalizedInvoice(result.invoice);
        showToast(t('billCreatedToast', { invoiceNo: result.invoice.invoiceNumber }));
      } else {
        // Every line was kacha: stock and udhaar are recorded, no GST bill number is used.
        showToast(t('kachaOnlyBillToast'));
      }

      // Trigger opportunistic background sync when connected to real backend
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void runOfflineSync({
          snapshot: next,
          apiClient: apiRef.current,
          storage: storageRef.current,
          readFileBase64,
        }).then((syncRes) => {
          persistSnapshot(mergeSyncedSnapshot(next, syncRes.snapshot, snapshotRef.current));
          setIsOnline(syncRes.isOnline);
        });
      }

      return result.invoice ?? null;
    },
    [cart, guardWrite, paymentMode, persistSnapshot, role, selectedParty, showToast, snapshot, t, unreadNotes, voiceLogIds],
  );

  // --- Smart Clarification (saves permanent alias on confirm!) ---
  const resolveClarification = useCallback(
    async (choiceId: string) => {
      if (!activeClarification) return;
      const req = activeClarification;
      setActiveClarification(null);

      if (req.kind === 'PARTY') {
        const party = snapshot.parties.find((p) => p.id === choiceId);
        if (!party) return;

        let nextParties = snapshot.parties;
        if (isWritable && req.spokenQuery.trim()) {
          nextParties = addPartyAliasLocally(role, snapshot.parties, party.id, req.spokenQuery);
          if (snapshot.session && !snapshot.session.isDemoMode) {
            void apiRef.current
              .addPartyAlias(snapshot.session.shopId, party.id, req.spokenQuery)
              .catch(() => {});
          }
        }

        let nextDrafts = snapshot.drafts;
        if (req.draftId) {
          nextDrafts = snapshot.drafts.map((d) =>
            d.id === req.draftId ? resolveDraftParty(d, party) : d,
          );
        } else {
          setSelectedParty(party);
        }

        persistSnapshot({ ...snapshot, parties: nextParties, drafts: nextDrafts });
        showToast(`${party.name} ✓`);
      } else {
        const item = snapshot.items.find((i) => i.id === choiceId);
        if (!item) return;

        let nextItems = snapshot.items;
        if (isWritable && req.spokenQuery.trim()) {
          nextItems = addItemAliasLocally(role, snapshot.items, item.id, req.spokenQuery);
          if (snapshot.session && !snapshot.session.isDemoMode) {
            void apiRef.current
              .addItemAlias(snapshot.session.shopId, item.id, req.spokenQuery)
              .catch(() => {});
          }
        }

        persistSnapshot({ ...snapshot, items: nextItems });
        if (isWritable) {
          setCart((prev) => upsertCartLine(prev, buildCartLineFromItem(item)));
        }
        showToast(`${item.name} ✓`);
      }
    },
    [activeClarification, isWritable, persistSnapshot, role, showToast, snapshot],
  );

  // --- Drafts & Kacha Bills ---
  const tagKachaHint = useCallback(
    (draftId: string, lineIndex: number, hint: KachaBillPriceHint) => {
      if (!guardWrite()) return;
      const updatedDrafts = snapshot.drafts.map((d) =>
        d.id === draftId ? applyKachaHintToDraft(d, lineIndex, hint, snapshot.items) : d,
      );
      persistSnapshot({ ...snapshot, drafts: updatedDrafts });
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const resolveDraftCustomer = useCallback(
    async (draftId: string, partyId: string, saveAlias?: string) => {
      if (!guardWrite()) return;
      const party = snapshot.parties.find((p) => p.id === partyId);
      if (!party) return;

      const updatedParties = saveAlias
        ? addPartyAliasLocally(role, snapshot.parties, party.id, saveAlias)
        : snapshot.parties;

      const updatedDrafts = snapshot.drafts.map((d) =>
        d.id === draftId ? resolveDraftParty(d, party) : d,
      );

      persistSnapshot({ ...snapshot, parties: updatedParties, drafts: updatedDrafts });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        if (saveAlias) {
          void apiRef.current
            .addPartyAlias(snapshot.session.shopId, party.id, saveAlias)
            .catch(() => {});
        }
        void apiRef.current
          .updateDraft(snapshot.session.shopId, draftId, {
            partyId: party.id,
            partyName: party.name,
          })
          .catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const approveDraftGst = useCallback(
    async (draftId: string, lineIndex: number, gstSlab: number) => {
      if (!guardWrite()) return;
      const updatedDrafts = snapshot.drafts.map((d) =>
        d.id === draftId ? approveDraftLineGstLocally(d, lineIndex, gstSlab) : d,
      );
      persistSnapshot({ ...snapshot, drafts: updatedDrafts });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .approveDraftLineGst(snapshot.session.shopId, draftId, lineIndex, gstSlab)
          .catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const confirmDraft = useCallback(
    async (draftId: string): Promise<ConfirmedDraft | null> => {
      const current = snapshotRef.current;
      if (!guardWrite() || !current.shop) return null;
      const draft = current.drafts.find((d) => d.id === draftId);
      if (!draft) return null;
      if (draftVerificationChecks(draft).length > 0) {
        showToast(t('draftNeedsVerificationToast'));
        return null;
      }

      try {
        if (current.session && !current.session.isDemoMode && isOnline) {
          // Kacha tags and the chosen customer live on this phone; send them up first so the
          // server bills exactly what was checked here (not its older copy of the draft).
          await apiRef.current.updateDraft(current.session.shopId, draftId, {
            lines: draft.lines,
            ...(draft.partyId ? { partyId: draft.partyId, partyName: draft.partyName } : {}),
            ...(draft.walkIn ? { walkIn: true } : {}),
            status: 'READY',
            clarificationMeta: {},
          } as Partial<MobileDraft>);
          const remote = await apiRef.current.confirmDraft(current.session.shopId, draftId);
          const updatedDrafts = current.drafts.map((d) =>
            d.id === draftId ? remote.draft : d,
          );
          const next: AppPersistedSnapshot = {
            ...current,
            drafts: updatedDrafts,
            invoices: remote.invoice ? [remote.invoice, ...current.invoices] : current.invoices,
          };
          persistSnapshot(next);
          if (remote.invoice) {
            setLastFinalizedInvoice(remote.invoice);
            showToast(t('draftConfirmedToast', { invoiceNo: remote.invoice.invoiceNumber }));
          } else {
            showToast(t('draftConfirmedNoGstToast'));
          }
          return { invoice: remote.invoice };
        }

        const result = confirmDraftLocally({
          role,
          shop: current.shop,
          draft,
          drafts: current.drafts,
          items: current.items,
          parties: current.parties,
          counterSequence: current.counterSequence,
        });

        // Drafts are always GST bills (draftToCartLines marks every line pakka).
        const confirmed = result.invoice;
        if (!confirmed || !result.outboxEvent) {
          throw new Error('Draft did not produce a GST invoice');
        }
        const next: AppPersistedSnapshot = {
          ...snapshot,
          drafts: result.updatedDrafts,
          items: result.updatedItems,
          parties: result.updatedParties,
          invoices: [confirmed, ...current.invoices],
          pendingInvoices: [...current.pendingInvoices, result.pendingSync],
          counterSequence: result.nextCounterSequence,
          tallyOutbox: [result.outboxEvent, ...current.tallyOutbox],
        };

        persistSnapshot(next);
        setLastFinalizedInvoice(confirmed);
        showToast(t('draftConfirmedToast', { invoiceNo: confirmed.invoiceNumber }));
        return { invoice: confirmed };
      } catch (err) {
        showToast(err instanceof Error ? err.message : t('errorGeneric'));
        return null;
      }
    },
    [guardWrite, isOnline, persistSnapshot, role, showToast, t],
  );

  const updateDraftFields = useCallback(
    (draftId: string, patch: DraftFieldsPatch) => {
      if (!guardWrite()) return;
      const updatedDrafts = snapshot.drafts.map((d) => (d.id === draftId ? { ...d, ...patch } : d));
      persistSnapshot({ ...snapshot, drafts: updatedDrafts });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.updateDraft(snapshot.session.shopId, draftId, patch).catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  /** Approves the given drafts one after another (READY rows from the batch). Returns how many were confirmed. */
  const approveDrafts = useCallback(
    async (draftIds: string[]): Promise<number> => {
      let confirmed = 0;
      for (const draftId of draftIds) {
        const result = await confirmDraft(draftId);
        if (result) confirmed += 1;
      }
      return confirmed;
    },
    [confirmDraft],
  );

  const startNewKachaBatch = useCallback(() => {
    const current = snapshotRef.current;
    persistSnapshot({ ...current, kachaBatchId: makeClientId('batch') });
  }, [persistSnapshot]);

  const addPendingCapture = useCallback(
    (input: { kind: PendingCapture['kind']; uri: string; capturedAt?: string }): PendingCapture => {
      const current = snapshotRef.current;
      const batchId = current.kachaBatchId ?? makeClientId('batch');
      const capture: PendingCapture = {
        id: makeClientId('capture'),
        batchId,
        kind: input.kind,
        uri: input.uri,
        capturedAt: input.capturedAt ?? new Date().toISOString(),
        tries: 0,
      };
      persistSnapshot({
        ...current,
        kachaBatchId: batchId,
        pendingCaptures: [...(current.pendingCaptures ?? []), capture],
      });
      return capture;
    },
    [persistSnapshot],
  );

  const removePendingCapture = useCallback(
    (captureId: string) => {
      const current = snapshotRef.current;
      persistSnapshot({
        ...current,
        pendingCaptures: (current.pendingCaptures ?? []).filter((c) => c.id !== captureId),
      });
    },
    [persistSnapshot],
  );

  /** Gives a capture that ran out of tries a fresh set of three attempts. */
  const retryPendingCapture = useCallback(
    (captureId: string) => {
      const current = snapshotRef.current;
      persistSnapshot({
        ...current,
        pendingCaptures: (current.pendingCaptures ?? []).map((c) =>
          c.id === captureId ? { ...c, tries: 0 } : c,
        ),
      });
    },
    [persistSnapshot],
  );

  const loadDraftIntoCart = useCallback(
    (draftId: string) => {
      if (!guardWrite()) return;
      const draft = snapshot.drafts.find((d) => d.id === draftId);
      if (!draft) return;
      setCart(draftToCartLines(draft));
      setVoiceLogIds([]);
      const party = draft.partyId
        ? snapshot.parties.find((p) => p.id === draft.partyId) ?? null
        : null;
      setSelectedParty(party);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode(draft.paymentMode ?? 'CASH');
      setActiveTab('billing');
    },
    [guardWrite, setSelectedParty, snapshot.drafts, snapshot.parties],
  );

  const discardDraft = useCallback(
    async (draftId: string) => {
      if (!guardWrite()) return;
      const target = snapshot.drafts.find((d) => d.id === draftId);
      const updatedItems = target
        ? reverseKachaStockLocally(target, snapshot.items)
        : snapshot.items;
      const updatedDrafts = snapshot.drafts.filter((d) => d.id !== draftId);
      persistSnapshot({ ...snapshot, items: updatedItems, drafts: updatedDrafts });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.deleteDraft(snapshot.session.shopId, draftId).catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const saveCartAsKachaSlip = useCallback(
    async (options?: { deductStock?: boolean; narration?: string }): Promise<MobileDraft | null> => {
      if (!guardWrite() || !snapshot.shop || cart.length === 0) return null;
      const deductStock = options?.deductStock ?? true;
      const { draft: localDraft, updatedItems } = saveCartAsKachaSlipLocally({
        role,
        shop: snapshot.shop,
        cart,
        items: snapshot.items,
        party: selectedParty,
        paymentMode,
        deductStock,
        narration: options?.narration,
      });

      let savedDraft = localDraft;
      if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
        try {
          const remote = await apiRef.current.createDraft(snapshot.session.shopId, {
            channel: 'COUNTER_APP',
            voucherType: 'SALES',
            invoiceDate: localDraft.invoiceDate,
            ...(selectedParty ? { partyId: selectedParty.id, partyName: selectedParty.name } : {}),
            paymentMode,
            lines: localDraft.lines,
            ...(options?.narration ? { narration: options.narration } : {}),
            status: 'READY',
            documentKind: 'KACHA_SLIP',
            deductStockOnKacha: deductStock,
          });
          savedDraft = remote;
        } catch {
          // Keep offline kacha draft locally
        }
      }

      persistSnapshot({
        ...snapshot,
        items: updatedItems,
        drafts: [savedDraft, ...snapshot.drafts],
        draftCart: [],
        draftPartyId: undefined,
        draftPaymentMode: undefined,
        draftVoiceLogIds: [],
        draftUnreadNotes: [],
      });
      billSessionRef.current = makeClientId('bill');
      setCart([]);
      setVoiceLogIds([]);
      setUnreadNotes([]);
      setSelectedParty(null);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode('CASH');
      showToast(t('kachaSlipSavedToast'));
      return savedDraft;
    },
    [
      cart,
      guardWrite,
      isOnline,
      paymentMode,
      persistSnapshot,
      role,
      selectedParty,
      setSelectedParty,
      showToast,
      snapshot,
      t,
    ],
  );

  const captureKachaPhotoDraft = useCallback(
    async (params: { fileUri?: string; rawText?: string }): Promise<MobileDraft | null> => {
      if (!guardWrite() || !snapshot.shop) return null;

      // When connected to a live Kiran server, send the captured photo directly to Gemini /ai/parse-image
      if (snapshot.session && !snapshot.session.isDemoMode && params.fileUri) {
        const imageBase64 = await readFileBase64(params.fileUri);
        const mimeType = imageMimeTypeForUri(params.fileUri);
        if (imageBase64 && isOnline) {
          try {
            const remote = await apiRef.current.parseImage(snapshot.session.shopId, {
              imageBase64,
              mimeType,
              mode: 'KACHA_BILL',
              ...(params.rawText?.trim() ? { fallbackText: params.rawText.trim() } : {}),
            });
            if (remote.draft) {
              persistSnapshot({
                ...snapshot,
                drafts: [remote.draft, ...snapshot.drafts],
              });
              setActiveTab('drafts');
              return remote.draft;
            }
          } catch {
            // Fall through to offline queue + local draft preview when server is unreachable
          }
        }
      }

      const textToParse =
        params.rawText?.trim() || 'forchun tel 290\n220\ncheeni 50';
      const localDraft = buildLocalKachaDraftFromText(
        snapshot.shop.id,
        textToParse,
        snapshot.items,
      );

      let pendingAiQueue = snapshot.pendingAiQueue;
      if (snapshot.session && !snapshot.session.isDemoMode && params.fileUri) {
        pendingAiQueue = [
          ...pendingAiQueue,
          {
            id: makeClientId('ai_img'),
            shopId: snapshot.shop.id,
            kind: 'IMAGE',
            fileUri: params.fileUri,
            transcriptText: params.rawText,
            mimeType: imageMimeTypeForUri(params.fileUri),
            mode: 'KACHA_BILL',
            createdAt: new Date().toISOString(),
            attempts: 0,
          },
        ];
      }

      persistSnapshot({
        ...snapshot,
        drafts: [localDraft, ...snapshot.drafts],
        pendingAiQueue,
      });
      setActiveTab('drafts');
      return localDraft;
    },
    [guardWrite, isOnline, persistSnapshot, snapshot],
  );

  const addDemoKachaSlip = useCallback(() => {
    if (!guardWrite()) return;
    const sample = createSampleKachaDraft(snapshot.items);
    persistSnapshot({ ...snapshot, drafts: [sample, ...snapshot.drafts] });
  }, [guardWrite, persistSnapshot, snapshot]);

  // --- Inventory ---
  const createItem = useCallback(
    async (payload: CreateItemPayload): Promise<StockItemWithLive | null> => {
      if (!guardWrite() || !snapshot.shop) return null;
      const created = createItemLocally(role, snapshot.shop.id, payload);
      persistSnapshot({ ...snapshot, items: [created, ...snapshot.items] });

      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.createItem(snapshot.session.shopId, payload).catch(() => {});
      }
      return created;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const resolveItemGst = useCallback(
    async (itemId: string, gstSlab: GstSlab, hsnCode?: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const updatedItems = resolveItemGstLocally(role, snapshot.items, itemId, gstSlab, hsnCode);
      persistSnapshot({ ...snapshot, items: updatedItems });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .updateItem(snapshot.session.shopId, itemId, {
            gstSlab,
            gstPending: false,
            ...(hsnCode?.trim() ? { hsnCode: hsnCode.trim() } : {}),
          })
          .catch(() => {});
      }
      showToast(t('gstUpdatedToast', { slab: gstSlab }));
      return true;
    },
    [guardWrite, persistSnapshot, role, showToast, snapshot, t],
  );

  const recordStockIn = useCallback(
    async (itemId: string, qty: number, unit?: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const { updatedItems } = applyStockInLocally(role, snapshot.items, itemId, qty, unit);
      persistSnapshot({ ...snapshot, items: updatedItems });
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const addItemAlias = useCallback(
    async (itemId: string, alias: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const updatedItems = addItemAliasLocally(role, snapshot.items, itemId, alias);
      persistSnapshot({ ...snapshot, items: updatedItems });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .addItemAlias(snapshot.session.shopId, itemId, alias)
          .catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const mergeDuplicateItems = useCallback(
    async (primaryId: string, duplicateId: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const { updatedItems } = applyMergeItemsLocally(
        role,
        snapshot.items,
        primaryId,
        duplicateId,
      );
      persistSnapshot({ ...snapshot, items: updatedItems });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .mergeItems(snapshot.session.shopId, primaryId, duplicateId)
          .catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  // --- Parties & Khata ---
  const createParty = useCallback(
    async (payload: CreatePartyPayload): Promise<PartyWithLive | null> => {
      if (!guardWrite() || !snapshot.shop) return null;
      const created = createPartyLocally(role, snapshot.shop.id, payload);
      const online = snapshot.session && !snapshot.session.isDemoMode;
      persistSnapshot({
        ...snapshot,
        parties: [created, ...snapshot.parties],
        // Queued until a sync confirms it: the immediate upload below may fail.
        ...(online
          ? {
              pendingParties: [
                ...(snapshot.pendingParties ?? []),
                { id: created.id, payload, queuedAt: new Date().toISOString(), attempts: 0 },
              ],
            }
          : {}),
      });
      if (online) {
        void apiRef.current
          .createParty(snapshot.session!.shopId, { ...payload, id: created.id })
          .catch(() => {});
      }
      return created;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const quickAddCustomer = useCallback(
    async (name: string): Promise<PartyWithLive | null> => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const created = await createParty({ name: trimmed, role: 'CUSTOMER' });
      if (!created) return null;
      setSelectedParty(created);
      setSuggestedCustomerName(null);
      setSuggestedParties([]);
      showToast(t('customerAddedToast', { name: created.name }));
      return created;
    },
    [createParty, setSelectedParty, showToast, t],
  );

  const useUnreadAsCustomer = useCallback(
    async (id: string): Promise<void> => {
      if (!guardWrite() || selectedParty) return;
      const applied = applyUseAsCustomer(cart, unreadNotes, id);
      if (!applied.name) return;
      setCart(applied.cart);
      setUnreadNotes(applied.notes);
      const party = strongPartyForName(applied.name, snapshot.parties);
      if (party) {
        setSelectedParty(party);
        setSuggestedParties([]);
        setSuggestedCustomerName(null);
        showToast(t('customerSetToast', { name: party.name }));
        return;
      }
      await quickAddCustomer(applied.name);
    },
    [cart, guardWrite, quickAddCustomer, selectedParty, setSelectedParty, showToast, snapshot.parties, t, unreadNotes],
  );

  const addPartyAlias = useCallback(
    async (partyId: string, alias: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const updatedParties = addPartyAliasLocally(role, snapshot.parties, partyId, alias);
      persistSnapshot({ ...snapshot, parties: updatedParties });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .addPartyAlias(snapshot.session.shopId, partyId, alias)
          .catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const recordReceipt = useCallback(
    async (payload: RecordReceiptPayload): Promise<ReceiptVoucher | null> => {
      if (!guardWrite() || !snapshot.shop) return null;
      const res = applyReceiptLocally({
        role,
        shop: snapshot.shop,
        parties: snapshot.parties,
        existingReceiptsCount: snapshot.receipts.length,
        payload,
      });

      const next: AppPersistedSnapshot = {
        ...snapshot,
        parties: res.updatedParties,
        receipts: [res.receipt, ...snapshot.receipts],
        pendingReceipts: [...snapshot.pendingReceipts, res.pendingReceipt],
        tallyOutbox: [res.outboxEvent, ...snapshot.tallyOutbox],
      };
      persistSnapshot(next);
      return res.receipt;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const mergeDuplicateParties = useCallback(
    async (primaryId: string, duplicateId: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      const { updatedParties } = applyMergePartiesLocally(
        role,
        snapshot.parties,
        primaryId,
        duplicateId,
      );
      persistSnapshot({ ...snapshot, parties: updatedParties });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .mergeParties(snapshot.session.shopId, primaryId, duplicateId)
          .catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const dismissDuplicatePair = useCallback(
    (idA: string, idB: string) => {
      const key = duplicatePairKey(idA, idB);
      const current = snapshotRef.current.dismissedDuplicatePairs ?? [];
      if (current.includes(key)) return;
      persistSnapshot({ ...snapshotRef.current, dismissedDuplicatePairs: [...current, key] });
      // Fire-and-forget: the server log is best effort; the local hide is what the owner sees.
      const session = snapshotRef.current.session;
      if (session && !session.isDemoMode) {
        void apiRef.current.markPartiesNotDuplicate(session.shopId, idA, idB).catch(() => {});
      }
    },
    [persistSnapshot],
  );

  // --- Tally & Shop Settings ---
  const updateShopSettings = useCallback(
    async (patch: UpdateShopSettingsPayload): Promise<boolean> => {
      if (!guardWrite() || !snapshot.shop) return false;
      const updatedShop: Shop = { ...snapshot.shop, ...patch };
      persistSnapshot({ ...snapshot, shop: updatedShop });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.updateShop(snapshot.session.shopId, patch).catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const importTallyMastersXml = useCallback(
    async (xml: string): Promise<{ items: number; parties: number } | null> => {
      if (!guardWrite() || !snapshot.shop) return null;

      if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
        const res = await apiRef.current.importTallyMasters(snapshot.session.shopId, xml);
        await syncNow();
        const totalItems = res.itemsCreated + res.itemsUpdated;
        const totalParties = res.partiesCreated + res.partiesUpdated;
        showToast(t('importSuccessToast', { items: totalItems, parties: totalParties }));
        return { items: totalItems, parties: totalParties };
      }

      // Offline XML preview parser for Demo mode (extracts STOCKITEM and LEDGER NAME attributes)
      const itemMatches = Array.from(xml.matchAll(/<STOCKITEM[^>]*NAME="([^"]+)"/gi));
      const partyMatches = Array.from(xml.matchAll(/<LEDGER[^>]*NAME="([^"]+)"/gi));
      let addedItems = 0;
      let addedParties = 0;
      const nextItems = [...snapshot.items];
      const nextParties = [...snapshot.parties];

      for (const m of itemMatches) {
        const name = m[1].trim();
        if (!name) continue;
        const exists = nextItems.some(
          (i) => i.tallyName.toLowerCase() === name.toLowerCase(),
        );
        if (!exists) {
          nextItems.push(
            createItemLocally(role, snapshot.shop.id, {
              name,
              tallyName: name,
              baseUnit: 'Pcs',
              sellingPrice: 0,
              gstSlab: 0,
              isTaxInclusive: true,
            }),
          );
          addedItems += 1;
        }
      }

      for (const m of partyMatches) {
        const name = m[1].trim();
        if (!name || ['cash', 'sales', 'purchase'].includes(name.toLowerCase())) continue;
        const exists = nextParties.some(
          (p) => p.tallyName.toLowerCase() === name.toLowerCase(),
        );
        if (!exists) {
          nextParties.push(
            createPartyLocally(role, snapshot.shop.id, {
              name,
              tallyName: name,
              role: 'CUSTOMER',
            }),
          );
          addedParties += 1;
        }
      }

      persistSnapshot({ ...snapshot, items: nextItems, parties: nextParties });
      showToast(t('importSuccessToast', { items: addedItems, parties: addedParties }));
      return { items: addedItems, parties: addedParties };
    },
    [guardWrite, isOnline, persistSnapshot, role, showToast, snapshot, syncNow, t],
  );

  const exportTallyMastersXml = useCallback(async (): Promise<string | null> => {
    if (!snapshot.shop) return null;
    if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
      return apiRef.current.exportTallyMasters(snapshot.session.shopId);
    }
    return generateOfflineMastersXmlPreview(snapshot.shop, snapshot.items, snapshot.parties);
  }, [isOnline, snapshot]);

  const exportTallyVouchersXml = useCallback(async (): Promise<string | null> => {
    if (!snapshot.shop) return null;
    if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
      return apiRef.current.exportTallyVouchers(snapshot.session.shopId);
    }
    const xml = generateOfflineVouchersXmlPreview(snapshot.shop, snapshot.invoices);
    // Mark local outbox events as EXPORTED_XML in demo mode
    const updatedOutbox = snapshot.tallyOutbox.map((ev) =>
      ev.status === 'PENDING' ? { ...ev, status: 'EXPORTED_XML' as const } : ev,
    );
    persistSnapshot({ ...snapshot, tallyOutbox: updatedOutbox });
    return xml;
  }, [isOnline, persistSnapshot, snapshot]);

  const refreshInvoices = useCallback(async () => {
    const session = snapshot.session;
    if (!session || session.isDemoMode) return;
    try {
      const remote = await apiRef.current.listInvoices(session.shopId);
      setSnapshot((prev) => {
        const next = { ...prev, invoices: mergeInvoicesById(prev.invoices, remote) };
        void storageRef.current.saveSnapshot(next);
        return next;
      });
      setIsOnline(true);
    } catch {
      // Offline: Past Bills keeps showing what this phone already has.
    }
  }, [snapshot.session]);

  const unsyncedInvoiceIds = useMemo(
    () => new Set(snapshot.pendingInvoices.map((p) => p.clientEventId)),
    [snapshot.pendingInvoices],
  );

  const getInvoicePdfUrl = useCallback(
    (invoiceId: string, format: 'thermal' | 'a4'): string | null => {
      if (!snapshot.session || snapshot.session.isDemoMode) return null;
      return apiRef.current.getPdfUrl(snapshot.session.shopId, invoiceId, format);
    },
    [snapshot.session],
  );

  const getKachaPdfUrl = useCallback(
    (draftId: string): string | null => {
      if (!snapshot.session || snapshot.session.isDemoMode) return null;
      return apiRef.current.getKachaPdfUrl(snapshot.session.shopId, draftId);
    },
    [snapshot.session],
  );

  const getAuthHeaders = useCallback(() => apiRef.current.getAuthHeaders(), []);

  const pendingDraftsCount = useMemo(
    () =>
      snapshot.drafts.filter(
        (d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED',
      ).length,
    [snapshot.drafts],
  );

  const syncStatus: SyncStatus = useMemo(
    () => ({
      isOnline,
      isSyncing,
      pendingInvoicesCount: snapshot.pendingInvoices.length,
      pendingReceiptsCount: snapshot.pendingReceipts.length,
      pendingAiCount: snapshot.pendingAiQueue.length,
      failedAiInputs: snapshot.failedAiInputs ?? [],
      lastSyncedAt: snapshot.lastSyncedAt,
      lastSyncError,
    }),
    [
      isOnline,
      isSyncing,
      lastSyncError,
      snapshot.failedAiInputs,
      snapshot.lastSyncedAt,
      snapshot.pendingAiQueue.length,
      snapshot.pendingInvoices.length,
      snapshot.pendingReceipts.length,
    ],
  );

  const value: KiranStoreValue = {
    isReady,
    activeTab,
    setActiveTab,
    session: snapshot.session,
    shop: snapshot.shop,
    role,
    isWritable,
    requestOtp,
    verifyOtp,
    startOfflineDemo,
    logout,
    language: snapshot.language,
    toggleLanguage,
    setLanguage,
    t,
    items: snapshot.items,
    parties: snapshot.parties,
    drafts: snapshot.drafts,
    invoices: snapshot.invoices,
    kachaSlips: snapshot.kachaSlips ?? [],
    receipts: snapshot.receipts,
    tallyOutbox: snapshot.tallyOutbox,
    knowledgeItems,
    getItemSuggestedRate,
    pendingDraftsCount,
    cart,
    selectedParty,
    setSelectedParty,
    suggestedParties,
    suggestedCustomerName,
    dismissSuggestedCustomerName,
    quickAddCustomer,
    paymentMode,
    setPaymentMode,
    cartTotals,
    lastFinalizedInvoice,
    clearLastFinalizedInvoice: () => setLastFinalizedInvoice(null),
    unreadNotes,
    dismissUnreadNote,
    addUnreadNoteAsItem,
    useUnreadAsCustomer,
    addItemToCart,
    scanBarcodeToCart,
    applyVoiceOrQuickText,
    updateCartQty,
    updateCartRate,
    updateCartQtyTo,
    updateCartTotal,
    updateCartUnit,
    updateCartGst,
    verifyCartItem,
    pickCatalogItemForCartLine,
    makeCartLineNewProduct,
    setLineOnPakkaBill,
    removeCartItem,
    clearCart,
    finalizeBill,
    saveCartAsKachaSlip,
    activeClarification,
    openClarification: setActiveClarification,
    resolveClarification,
    dismissClarification: () => setActiveClarification(null),
    confirmDraft,
    approveDrafts,
    updateDraftFields,
    kachaBatchId: snapshot.kachaBatchId,
    startNewKachaBatch,
    pendingCaptures: snapshot.pendingCaptures ?? [],
    addPendingCapture,
    removePendingCapture,
    retryPendingCapture,
    tagKachaHint,
    resolveDraftCustomer,
    approveDraftGst,
    loadDraftIntoCart,
    discardDraft,
    captureKachaPhotoDraft,
    addDemoKachaSlip,
    createItem,
    resolveItemGst,
    recordStockIn,
    addItemAlias,
    mergeDuplicateItems,
    createParty,
    addPartyAlias,
    recordReceipt,
    mergeDuplicateParties,
    dismissedDuplicatePairs: snapshot.dismissedDuplicatePairs ?? EMPTY_PAIR_KEYS,
    dismissDuplicatePair,
    updateShopSettings,
    importTallyMastersXml,
    exportTallyMastersXml,
    exportTallyVouchersXml,
    getInvoicePdfUrl,
    refreshInvoices,
    unsyncedInvoiceIds,
    getKachaPdfUrl,
    getAuthHeaders,
    syncStatus,
    syncNow,
    toastMessage,
    showToast,
  };

  return React.createElement(KiranStoreContext.Provider, { value }, children);
}

export function useKiranStore(): KiranStoreValue {
  const ctx = useContext(KiranStoreContext);
  if (!ctx) {
    throw new Error('useKiranStore must be used inside <KiranProvider>');
  }
  return ctx;
}
