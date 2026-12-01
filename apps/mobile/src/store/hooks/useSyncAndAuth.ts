import { useCallback, useRef } from 'react';
import { readFileBase64 } from '../../services/audioFile';
import { dismissFailedNoticeSnapshot } from '../actions/failedNotices';
import { singleFlight } from '../../services/autoSync';
import { mergeSyncedSnapshot, runOfflineSync } from '../../services/sync';
import { getNextLanguage, type Language } from '../../i18n';
import type { DeviceRole } from '../../types';
import { makeClientId } from '../billingLogic';
import {
  buildAuthSession,
  demoModeSnapshot,
  loggedOutSnapshot,
  loginInitialSnapshot,
  withLanguage,
} from '../actions/auth';
import {
  joinResultsIntoCart,
  joinResultsIntoNotes,
  joiningVoiceResults,
  mergeRemoteInvoices,
} from '../actions/sync';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type SyncAndAuthActions = Pick<
  KiranStoreValue,
  | 'setLanguage'
  | 'toggleLanguage'
  | 'syncNow'
  | 'dismissFailedNotice'
  | 'requestOtp'
  | 'verifyOtp'
  | 'startOfflineDemo'
  | 'logout'
  | 'refreshInvoices'
>;

/** Language, sync engine, login/demo/logout and the Past Bills refresh. */
export function useSyncAndAuth(core: StoreCore): SyncAndAuthActions {
  const {
    snapshot,
    snapshotRef,
    setSnapshot,
    persistSnapshot,
    storageRef,
    apiRef,
    billSessionRef,
    setIsOnline,
    setIsSyncing,
    setLastSyncError,
    setCart,
    setUnreadNotes,
    setVoiceLogIds,
    setSelectedParty,
    setSuggestedParties,
    setSuggestedCustomerName,
    setPaymentMode,
    setActiveTab,
    setLastFinalizedInvoice,
    setActiveClarification,
    showToast,
    t,
  } = core;

  // --- Language ---
  const setLanguage = useCallback(
    (lang: Language) => {
      persistSnapshot(withLanguage(snapshot, lang));
    },
    [persistSnapshot, snapshot],
  );

  const toggleLanguage = useCallback(() => {
    setLanguage(getNextLanguage(snapshot.language));
  }, [setLanguage, snapshot.language]);

  // --- Sync Engine ---
  const syncOnce = useCallback(async () => {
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
      // Logged out (or another login) while the sync ran: its result must not bring that back.
      if (snapshotRef.current.session?.token !== base.session.token) return;
      // Changes made while the sync ran (captures sent, bills queued) are kept.
      persistSnapshot(mergeSyncedSnapshot(base, res.snapshot, snapshotRef.current));
      setIsOnline(res.isOnline);
      // Replayed recordings from the bill that is still open join it as checks; other late results stay in Orders.
      const joining = joiningVoiceResults(
        base.pendingAiQueue,
        res.report.aiResults,
        billSessionRef.current,
      );
      if (joining.length > 0) {
        setCart((prev) => joinResultsIntoCart(prev, joining));
        setUnreadNotes((prev) => joinResultsIntoNotes(prev, joining));
        showToast(t('lateVoiceJoinedToast'));
      }
      if (res.report.errors.length > 0) {
        setLastSyncError(res.report.errors[0]);
      }
    } finally {
      setIsSyncing(false);
    }
    // Known quirk (kept): showToast and t are used above but not listed here.
  }, [persistSnapshot]);

  // One sync at a time, whoever asks (button, timer, after a bill, batch capture).
  const syncOnceRef = useRef(syncOnce);
  syncOnceRef.current = syncOnce;
  const syncNow = useRef(singleFlight(() => syncOnceRef.current())).current;

  // --- Auth ---
  const requestOtp = useCallback(async (phone: string, apiBaseUrl: string) => {
    apiRef.current.setBaseUrl(apiBaseUrl);
    const res = await apiRef.current.requestOtp(phone);
    return { devOtp: res.devOtp };
  }, []);

  const verifyOtp = useCallback(
    async (params: { phone: string; otp: string; role: DeviceRole; apiBaseUrl: string }) => {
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

      const session = buildAuthSession(res, params.apiBaseUrl, deviceId);
      const initial = loginInitialSnapshot(snapshot.language, session, res.shop);

      const synced = await runOfflineSync({
        snapshot: initial,
        apiClient: apiRef.current,
        storage: storageRef.current,
        readFileBase64,
      });

      setSnapshot(synced.snapshot);
      setIsOnline(synced.isOnline);
      // Known quirk (kept): unreadNotes are not reset here.
      billSessionRef.current = makeClientId('bill');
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
      persistSnapshot(demoModeSnapshot(demoRole, snapshot.language));
      billSessionRef.current = makeClientId('bill');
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
    billSessionRef.current = makeClientId('bill');
    setSnapshot(loggedOutSnapshot(snapshot.language));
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

  const refreshInvoices = useCallback(async () => {
    const session = snapshot.session;
    if (!session || session.isDemoMode) return;
    try {
      const remote = await apiRef.current.listInvoices(session.shopId);
      setSnapshot((prev) => {
        const next = mergeRemoteInvoices(prev, remote);
        void storageRef.current.saveSnapshot(next);
        return next;
      });
      setIsOnline(true);
    } catch {
      // Offline: Past Bills keeps showing what this phone already has.
    }
  }, [snapshot.session]);

  const dismissFailedNotice = useCallback((id: string) => {
    setSnapshot((prev) => {
      const next = dismissFailedNoticeSnapshot(prev, id);
      void storageRef.current.saveSnapshot(next);
      return next;
    });
  }, []);

  return {
    dismissFailedNotice,
    setLanguage,
    toggleLanguage,
    syncNow,
    requestOtp,
    verifyOtp,
    startOfflineDemo,
    logout,
    refreshInvoices,
  };
}
