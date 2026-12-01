import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Constants from 'expo-constants';
import type { FinalizedInvoice, PaymentMode } from '@kirana/shared';
import {
  createDefaultStorage,
  createEmptySnapshot,
  type KiranStorage,
} from '../../db/storage';
import { translate, type TranslationKey } from '../../i18n';
import { KiranApiClient } from '../../services/api';
import { refreshSavedApiUrl } from '../../services/defaultApiUrl';
import type {
  AppPersistedSnapshot,
  AppTab,
  CartLine,
  ClarificationRequest,
  DeviceRole,
  PartyWithLive,
  StockItemWithLive,
  UnreadNote,
} from '../../types';
import { assertCanWrite, canWrite, makeClientId } from '../billingLogic';
import { draftSnapshotMatches, restoreDraftCart } from '../draftCart';
import { withDraftEdit } from '../draftEdits';
import type { StoreCore } from './types';

/** Owns the provider state, refs, hydration and persistence effects shared by every domain hook. */
export function useStoreCore(storage?: KiranStorage): StoreCore {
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
  const [sourceDraftId, setSourceDraftId] = useState<string | undefined>(undefined);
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
      setSourceDraftId(restored.sourceDraftId);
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
      if (draftSnapshotMatches(prev, cart, draftPartyId, paymentMode, voiceLogIds, unreadNotes, sourceDraftId)) {
        return prev;
      }
      const current: AppPersistedSnapshot = {
        ...prev,
        draftCart: cart,
        draftPartyId,
        draftPaymentMode: paymentMode,
        draftVoiceLogIds: voiceLogIds,
        draftUnreadNotes: unreadNotes,
        draftSourceId: sourceDraftId,
      };
      // A draft opened here is saved as it is edited, so moving away loses nothing.
      const next = withDraftEdit(current, sourceDraftId, {
        cart,
        partyId: draftPartyId,
        paymentMode,
        voiceLogIds,
        unreadNotes,
      });
      void storageRef.current.saveSnapshot(next);
      return next;
    });
  }, [
    cart,
    draftPartyId,
    paymentMode,
    voiceLogIds,
    unreadNotes,
    sourceDraftId,
    isReady,
    snapshot.draftSourceId,
    snapshot.draftCart,
    snapshot.draftVoiceLogIds,
    snapshot.draftPartyId,
    snapshot.draftPaymentMode,
  ]);

  // An emptied bill is no longer that draft's bill.
  useEffect(() => {
    if (isReady && cart.length === 0 && unreadNotes.length === 0) setSourceDraftId(undefined);
  }, [cart, unreadNotes, isReady]);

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

  return {
    storageRef,
    apiRef,
    isReady,
    activeTab,
    setActiveTab,
    snapshot,
    snapshotRef,
    setSnapshot,
    persistSnapshot,
    role,
    isWritable,
    t,
    guardWrite,
    showToast,
    toastMessage,
    cart,
    cartRef,
    setCart,
    billSessionRef,
    sourceDraftId,
    setSourceDraftId,
    voiceLogIds,
    setVoiceLogIds,
    unreadNotes,
    setUnreadNotes,
    selectedParty,
    selectedPartyRef,
    setSelectedParty,
    suggestedParties,
    setSuggestedParties,
    suggestedCustomerName,
    setSuggestedCustomerName,
    dismissSuggestedCustomerName,
    paymentMode,
    setPaymentMode,
    lastFinalizedInvoice,
    setLastFinalizedInvoice,
    activeClarification,
    setActiveClarification,
    isOnline,
    setIsOnline,
    isSyncing,
    setIsSyncing,
    lastSyncError,
    setLastSyncError,
    knowledgeItems,
    getItemSuggestedRate,
  };
}
