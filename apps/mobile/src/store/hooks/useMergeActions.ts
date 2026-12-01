import { useCallback, useState } from 'react';
import { KiranApiError } from '../../services/api';
import type { MobileDraft } from '../../types';
import { makeClientId } from '../billingLogic';
import { applyMergedDraft, mergeBlockReason, mergedDraftIdFor } from '../draftMerge';
import { MERGE_BLOCK_KEY, mergeRefusalKey } from '../draftMergeMessages';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type MergeActions = Pick<KiranStoreValue, 'customerPageId' | 'openCustomerPage' | 'mergeCustomerDrafts'>;

/** The customer page (opened from Khata or Orders) and merging a customer's open drafts into one. */
export function useMergeActions(core: StoreCore, syncNow: () => Promise<void>): MergeActions {
  const {
    snapshotRef,
    persistSnapshot,
    apiRef,
    isOnline,
    isWritable,
    showToast,
    t,
    sourceDraftId,
    setSourceDraftId,
    setCart,
    setVoiceLogIds,
    setUnreadNotes,
    setSelectedParty,
    setSuggestedParties,
    setSuggestedCustomerName,
    setPaymentMode,
    billSessionRef,
  } = core;
  const [customerPageId, setCustomerPageId] = useState<string | null>(null);

  const openCustomerPage = useCallback((partyId: string | null) => setCustomerPageId(partyId), []);

  /**
   * Merges the given open drafts of one customer on the server, then replaces them locally with the
   * merged draft. A refused or failed merge changes nothing here; the phone syncs either way.
   */
  const mergeCustomerDrafts = useCallback(
    async (draftIds: string[]): Promise<MobileDraft | null> => {
      const current = snapshotRef.current;
      const session = current.session;
      const ids = [...new Set(draftIds)];
      const blocked = mergeBlockReason({
        isWritable,
        isDemoMode: Boolean(session?.isDemoMode),
        isOnline,
        ticked: ids.length,
      });
      if (blocked) {
        showToast(t(MERGE_BLOCK_KEY[blocked]));
        return null;
      }
      if (!session) return null;

      const openInBill = sourceDraftId !== undefined && ids.includes(sourceDraftId);
      try {
        // The same set of ids always gives the same merged id, so a retry after a failure is safe.
        const merged = await apiRef.current.mergeDrafts(session.shopId, mergedDraftIdFor(ids), ids);
        persistSnapshot(applyMergedDraft(snapshotRef.current, merged, ids));
        if (openInBill) {
          // The bill on the Bill tab was one of the originals, so it is now part of the merged draft.
          billSessionRef.current = makeClientId('bill');
          setCart([]);
          setSourceDraftId(undefined);
          setVoiceLogIds([]);
          setUnreadNotes([]);
          setSelectedParty(null);
          setSuggestedParties([]);
          setSuggestedCustomerName(null);
          setPaymentMode('CASH');
        }
        showToast(t('mergeDoneToast', { count: String(ids.length) }));
        return merged;
      } catch (err) {
        const refused = err instanceof KiranApiError && err.code === 'DRAFT_MERGE_REFUSED';
        const reason = refused && err instanceof KiranApiError ? err.details?.reason : undefined;
        showToast(t(refused ? mergeRefusalKey(typeof reason === 'string' ? reason : undefined) : 'mergeFailedToast'));
        return null;
      } finally {
        void syncNow();
      }
    },
    [
      apiRef,
      billSessionRef,
      isOnline,
      isWritable,
      persistSnapshot,
      setCart,
      setPaymentMode,
      setSelectedParty,
      setSourceDraftId,
      setSuggestedCustomerName,
      setSuggestedParties,
      setUnreadNotes,
      setVoiceLogIds,
      showToast,
      snapshotRef,
      sourceDraftId,
      syncNow,
      t,
    ],
  );

  return { customerPageId, openCustomerPage, mergeCustomerDrafts };
}
