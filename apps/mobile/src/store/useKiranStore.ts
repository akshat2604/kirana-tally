import React, { createContext, useContext, useMemo } from 'react';
import { unsentWork } from './unsentWork';
import type { KiranStorage } from '../db/storage';
import type { SyncStatus } from '../types';
import type { ConfirmedDraft, DraftFieldsPatch, KiranStoreValue } from './hooks/storeTypes';
import { useCartActions } from './hooks/useCartActions';
import { useDraftActions } from './hooks/useDraftActions';
import { useKachaBatchActions } from './hooks/useKachaBatchActions';
import { useMergeActions } from './hooks/useMergeActions';
import { useMasterActions } from './hooks/useMasterActions';
import { usePartyActions } from './hooks/usePartyActions';
import { useStoreCore } from './hooks/useStoreCore';
import { useSyncAndAuth } from './hooks/useSyncAndAuth';
import { useAutoSync } from './hooks/useAutoSync';
import { useTallyActions } from './hooks/useTallyActions';
import { useVoiceActions } from './hooks/useVoiceActions';

export type { ConfirmedDraft, DraftFieldsPatch, KiranStoreValue };

const EMPTY_PAIR_KEYS: readonly string[] = [];

const KiranStoreContext = createContext<KiranStoreValue | null>(null);

export interface KiranProviderProps {
  children: React.ReactNode;
  storage?: KiranStorage;
}

export function KiranProvider({ children, storage }: KiranProviderProps) {
  const core = useStoreCore(storage);
  const syncAndAuth = useSyncAndAuth(core);
  const voiceActions = useVoiceActions(core);
  const cartActions = useCartActions(core, syncAndAuth.syncNow);
  const draftActions = useDraftActions(core);
  const kachaBatchActions = useKachaBatchActions(core);
  const masterActions = useMasterActions(core);
  const partyActions = usePartyActions(core);
  const tallyActions = useTallyActions(core, syncAndAuth.syncNow);
  const mergeActions = useMergeActions(core, syncAndAuth.syncNow);

  useAutoSync(core, syncAndAuth.syncNow);

  const { snapshot, isOnline, isSyncing, lastSyncError } = core;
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
    isReady: core.isReady,
    unsent: unsentWork(snapshot),
    draftEdits: snapshot.draftEdits ?? {},
    // The cart's draft, as persisted with it.
    cartDraftId: snapshot.draftSourceId,
    activeTab: core.activeTab,
    setActiveTab: core.setActiveTab,
    session: snapshot.session,
    shop: snapshot.shop,
    role: core.role,
    isWritable: core.isWritable,
    language: snapshot.language,
    t: core.t,
    items: snapshot.items,
    parties: snapshot.parties,
    drafts: snapshot.drafts,
    invoices: snapshot.invoices,
    kachaSlips: snapshot.kachaSlips ?? [],
    receipts: snapshot.receipts,
    tallyOutbox: snapshot.tallyOutbox,
    knowledgeItems: core.knowledgeItems,
    getItemSuggestedRate: core.getItemSuggestedRate,
    cart: core.cart,
    selectedParty: core.selectedParty,
    setSelectedParty: core.setSelectedParty,
    suggestedParties: core.suggestedParties,
    suggestedCustomerName: core.suggestedCustomerName,
    dismissSuggestedCustomerName: core.dismissSuggestedCustomerName,
    paymentMode: core.paymentMode,
    setPaymentMode: core.setPaymentMode,
    lastFinalizedInvoice: core.lastFinalizedInvoice,
    clearLastFinalizedInvoice: () => core.setLastFinalizedInvoice(null),
    unreadNotes: core.unreadNotes,
    activeClarification: core.activeClarification,
    kachaBatchId: snapshot.kachaBatchId,
    pendingCaptures: snapshot.pendingCaptures ?? [],
    dismissedDuplicatePairs: snapshot.dismissedDuplicatePairs ?? EMPTY_PAIR_KEYS,
    dismissedDuplicateItemPairs: snapshot.dismissedDuplicateItemPairs ?? EMPTY_PAIR_KEYS,
    syncStatus,
    toastMessage: core.toastMessage,
    showToast: core.showToast,
    ...syncAndAuth,
    ...voiceActions,
    ...cartActions,
    ...draftActions,
    ...kachaBatchActions,
    ...masterActions,
    ...partyActions,
    ...tallyActions,
    ...mergeActions,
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
