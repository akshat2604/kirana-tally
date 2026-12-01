import { useCallback, useMemo } from 'react';
import type { KachaBillPriceHint } from '@kirana/shared';
import { imageMimeTypeForUri, readFileBase64 } from '../../services/audioFile';
import type { MobileDraft } from '../../types';
import { confirmDraftLocally, draftVerificationChecks, makeClientId } from '../billingLogic';
import {
  addDemoKachaSlipSnapshot,
  applyConfirmDraftOffline,
  applyConfirmDraftOnline,
  approveDraftGstSnapshot,
  buildDraftConfirmPatch,
  buildLocalPhotoDraft,
  discardDraftSnapshot,
  resolveDraftCustomerSnapshot,
  tagKachaHintSnapshot,
  updateDraftFieldsSnapshot,
  withRemotePhotoDraft,
} from '../actions/drafts';
import { openDraftState } from '../draftEdits';
import { draftUploadPayload } from '../../services/sync';
import type { ConfirmedDraft, DraftFieldsPatch, KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type DraftActions = Pick<
  KiranStoreValue,
  | 'pendingDraftsCount'
  | 'tagKachaHint'
  | 'resolveDraftCustomer'
  | 'approveDraftGst'
  | 'confirmDraft'
  | 'updateDraftFields'
  | 'approveDrafts'
  | 'loadDraftIntoCart'
  | 'discardDraft'
  | 'captureKachaPhotoDraft'
  | 'addDemoKachaSlip'
>;

/** Draft review & confirmation, kacha hints/GST tagging, and kacha photo capture. */
export function useDraftActions(core: StoreCore): DraftActions {
  const {
    snapshot,
    snapshotRef,
    persistSnapshot,
    apiRef,
    isOnline,
    role,
    guardWrite,
    showToast,
    t,
    setCart,
    setVoiceLogIds,
    setSelectedParty,
    setSuggestedParties,
    setSuggestedCustomerName,
    setPaymentMode,
    setSourceDraftId,
    setUnreadNotes,
    setActiveTab,
    setLastFinalizedInvoice,
    billSessionRef,
  } = core;

  const pendingDraftsCount = useMemo(
    () => snapshot.drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED').length,
    [snapshot.drafts],
  );

  const tagKachaHint = useCallback(
    (draftId: string, lineIndex: number, hint: KachaBillPriceHint) => {
      if (!guardWrite()) return;
      persistSnapshot(tagKachaHintSnapshot(snapshot, draftId, lineIndex, hint));
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const resolveDraftCustomer = useCallback(
    async (draftId: string, partyId: string, saveAlias?: string) => {
      if (!guardWrite()) return;
      const party = snapshot.parties.find((p) => p.id === partyId);
      if (!party) return;

      persistSnapshot(resolveDraftCustomerSnapshot(role, snapshot, draftId, party, saveAlias));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        if (saveAlias) {
          void apiRef.current.addPartyAlias(snapshot.session.shopId, party.id, saveAlias).catch(() => {});
        }
        void apiRef.current
          .updateDraft(snapshot.session.shopId, draftId, { partyId: party.id, partyName: party.name })
          .catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const approveDraftGst = useCallback(
    async (draftId: string, lineIndex: number, gstSlab: number) => {
      if (!guardWrite()) return;
      persistSnapshot(approveDraftGstSnapshot(snapshot, draftId, lineIndex, gstSlab));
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
          // A slip still waiting to upload goes up first (harmless if the server already has it).
          if (draft.pendingUpload) {
            await apiRef.current.createDraft(current.session.shopId, draftUploadPayload(draft));
          }
          await apiRef.current.updateDraft(current.session.shopId, draftId, buildDraftConfirmPatch(draft));
          const remote = await apiRef.current.confirmDraft(current.session.shopId, draftId);
          persistSnapshot(applyConfirmDraftOnline(current, draftId, remote));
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

        const { next, invoice: confirmed } = applyConfirmDraftOffline(snapshot, current, result);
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
      persistSnapshot(updateDraftFieldsSnapshot(snapshot, draftId, patch));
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

  const loadDraftIntoCart = useCallback(
    (draftId: string) => {
      if (!guardWrite()) return;
      const state = openDraftState(snapshot, draftId);
      if (!state) return;
      // A different bill: a recording still in flight must not join it.
      billSessionRef.current = makeClientId('bill');
      setCart(state.cart);
      setSourceDraftId(draftId);
      setUnreadNotes(state.unreadNotes);
      setVoiceLogIds(state.voiceLogIds);
      setSelectedParty(state.party);
      setSuggestedParties([]);
      setSuggestedCustomerName(null);
      setPaymentMode(state.paymentMode);
      setActiveTab('billing');
    },
    [guardWrite, setSelectedParty, snapshot],
  );

  const discardDraft = useCallback(
    async (draftId: string) => {
      if (!guardWrite()) return;
      persistSnapshot(discardDraftSnapshot(snapshot, draftId));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.deleteDraft(snapshot.session.shopId, draftId).catch(() => {});
      }
    },
    [guardWrite, persistSnapshot, snapshot],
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
              persistSnapshot(withRemotePhotoDraft(snapshot, remote.draft));
              setActiveTab('drafts');
              return remote.draft;
            }
          } catch {
            // Fall through to offline queue + local draft preview when server is unreachable
          }
        }
      }

      const { localDraft, next } = buildLocalPhotoDraft(
        snapshot,
        params,
        snapshot.shop.id,
        Boolean(snapshot.session && !snapshot.session.isDemoMode),
        params.fileUri ? imageMimeTypeForUri(params.fileUri) : undefined,
      );
      persistSnapshot(next);
      setActiveTab('drafts');
      return localDraft;
    },
    [guardWrite, isOnline, persistSnapshot, snapshot],
  );

  const addDemoKachaSlip = useCallback(() => {
    if (!guardWrite()) return;
    persistSnapshot(addDemoKachaSlipSnapshot(snapshot));
  }, [guardWrite, persistSnapshot, snapshot]);

  return {
    pendingDraftsCount,
    tagKachaHint,
    resolveDraftCustomer,
    approveDraftGst,
    confirmDraft,
    updateDraftFields,
    approveDrafts,
    loadDraftIntoCart,
    discardDraft,
    captureKachaPhotoDraft,
    addDemoKachaSlip,
  };
}
