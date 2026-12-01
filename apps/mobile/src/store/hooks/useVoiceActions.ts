import { useCallback, useRef } from 'react';
import { flagUnusualCartPrices, shopPriceHistory } from '../billing/priceCheck';
import { audioMimeTypeForUri, readFileBase64 } from '../../services/audioFile';
import {
  applyVoiceLinesToCart,
  cartToVoiceContext,
  draftToCartLines,
  newCustomerChipName,
  parseQuickOrderText,
  upsertCartLine,
  applyQuickOrderToCart,
} from '../billingLogic';
import { firstUnreadPhraseLine } from '../unreadFirst';
import { createVoiceSubmitGuard } from '../voiceSubmitGuard';
import { decideVoiceNoItemsOutcome, type VoiceNoItemsOutcome } from '../voiceNoItemsOutcome';
import {
  addVoiceLogId,
  buildQueuedVoiceInput,
  decideLocalPartyAction,
  decideOnlinePartyAction,
  enrichLinesWithSuggestedRate,
  enrichVoiceLinesWithSuggestedRate,
  resolvedVoicePaymentMode,
  splitUnreadWords,
  withQueuedAiInput,
} from '../actions/voice';
import { planLateReply, withLateDraft } from '../actions/lateVoice';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

type VoiceOptions = {
  audioUri?: string;
  queueOffline?: boolean;
  /** Caller shows its own "didn't catch that" card. */
  quietNoItems?: boolean;
};

interface RunVoiceResult {
  addedCount: number;
  queuedOffline: boolean;
  notSent?: boolean;
  customerOrPaymentApplied?: boolean;
  transcript?: string;
  unreadAdded?: number;
}

/** Voice / typed quick orders: parse on the phone or server, queue offline, apply to the cart. */
export function useVoiceActions(core: StoreCore): Pick<KiranStoreValue, 'applyVoiceOrQuickText'> {
  const {
    snapshot,
    cart,
    cartRef,
    setCart,
    setUnreadNotes,
    setVoiceLogIds,
    setSelectedParty,
    selectedPartyRef,
    setSuggestedParties,
    setSuggestedCustomerName,
    setPaymentMode,
    setActiveClarification,
    billSessionRef,
    setSnapshot,
    storageRef,
    apiRef,
    isOnline,
    guardWrite,
    getItemSuggestedRate,
    showToast,
    t,
  } = core;

  // Recordings already in flight or already applied/queued (by audio file URI). See voiceSubmitGuard.ts.
  const voiceGuardRef = useRef(createVoiceSubmitGuard());

  const runVoiceOrQuickText = useCallback(
    async (text: string, options?: VoiceOptions): Promise<RunVoiceResult> => {
      if (!guardWrite()) return { addedCount: 0, queuedOffline: false };

      const audioUri = options?.audioUri;
      // The bill on screen now. The reply may arrive after it was cleared, billed or replaced.
      const sentBill = billSessionRef.current;
      // Functional update: the snapshot may have changed while the request was waiting.
      const saveSnapshot = (change: (prev: typeof snapshot) => typeof snapshot) =>
        setSnapshot((prev) => {
          const next = change(prev);
          void storageRef.current.saveSnapshot(next);
          return next;
        });
      const session = snapshot.session;
      const serverSession = session && !session.isDemoMode ? session : null;
      const sendAudioNow = Boolean(audioUri && serverSession && isOnline && !options?.queueOffline);

      // Typed text is parsed on the phone right away, unless a recording is being sent to the
      // server with it (the server parses both together; doing both would add items twice).
      let addedCount = 0;
      let customerOrPaymentApplied = false;
      let localStatusToast: string | undefined;
      if (!sendAudioNow) {
        const parsed = parseQuickOrderText(text, snapshot.items, snapshot.parties);
        const partyAction = decideLocalPartyAction(parsed, Boolean(selectedPartyRef.current));
        if (partyAction?.type === 'SET_PARTY') {
          setSelectedParty(partyAction.party);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSetToast', { name: partyAction.party.name });
        } else if (partyAction?.type === 'SUGGEST') {
          setSuggestedParties(partyAction.parties);
          setSuggestedCustomerName(null);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSuggestToast', {
            name: partyAction.parties.map((p) => p.name).join(', '),
          });
        } else if (partyAction?.type === 'UNKNOWN_NAME') {
          setSuggestedCustomerName(partyAction.name);
          setSuggestedParties([]);
          customerOrPaymentApplied = true;
          localStatusToast = t('customerSuggestToast', { name: partyAction.name });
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

        const cartSets = parsed.cartSets ?? [];
        const cartRemovals = parsed.cartRemovals ?? [];
        if (parsed.lines.length > 0 || cartSets.length > 0 || cartRemovals.length > 0) {
          // Same unusual-price check as the server, on the shop's own recent bills (drift item 5).
          const history = shopPriceHistory(snapshot.invoices, snapshot.kachaSlips ?? []);
          const prepare = (lines: typeof parsed.lines) =>
            flagUnusualCartPrices(enrichLinesWithSuggestedRate(lines, snapshot.items, getItemSuggestedRate), history);
          const order = { lines: prepare(parsed.lines), cartSets: prepare(cartSets), cartRemovals };
          // Spoken corrections ("maggi 5 kar do", "atta hata do") change the cart (drift item 4).
          setCart((prev) => applyQuickOrderToCart(prev, order));
        }
        if (parsed.clarifications.length > 0) setActiveClarification(parsed.clarifications[0]);
        addedCount = parsed.lines.length + (parsed.cartSets?.length ?? 0) + (parsed.cartRemovals?.length ?? 0);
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
        const queued = buildQueuedVoiceInput({
          shopId: serverSession.shopId,
          text,
          audioUri,
          billSession: sentBill,
          mimeType: audioUri ? audioMimeTypeForUri(audioUri) : undefined,
        });
        saveSnapshot((prev) => withQueuedAiInput(prev, queued));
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
        if (billSessionRef.current !== sentBill) {
          const { keep, hadCorrections } = planLateReply(res);
          if (keep) {
            saveSnapshot((prev) => withLateDraft(prev, keep, res));
            showToast(t(hadCorrections ? 'lateVoiceSavedCheckToast' : 'lateVoiceSavedToast'));
          } else {
            if (draft) void apiRef.current.deleteDraft(serverSession.shopId, draft.id).catch(() => {});
            showToast(t('lateVoiceNotAppliedToast'));
          }
          // Handled: no "didn't catch that" card over the new bill.
          return { addedCount, queuedOffline: false, customerOrPaymentApplied: true };
        }
        // Words no line used: each becomes a "Not understood" row that blocks the bill.
        // The FIRST thing said, if it is not understood, becomes a new-item line (the customer's name
        // is typically first). Other unread words stay "Not understood" rows that block the bill.
        const { firstPhrase, heardUnread, unreadCount } = splitUnreadWords(res);
        if (heardUnread.length > 0) setUnreadNotes((prev) => [...prev, ...heardUnread]);
        if (firstPhrase) {
          setCart((prev) => upsertCartLine(prev, firstUnreadPhraseLine(firstPhrase)));
          addedCount += 1;
        }

        // Always apply customer and payment mode from the parse, even if 0 item lines came back.
        let onlineCustomerOrPayment = false;
        let onlineStatusToast: string | undefined;
        const onlineParty = decideOnlinePartyAction(
          res,
          draft?.partyId,
          snapshot.parties,
          Boolean(selectedPartyRef.current),
        );
        if (onlineParty?.type === 'SET_PARTY') {
          setSelectedParty(onlineParty.party);
          onlineCustomerOrPayment = true;
          onlineStatusToast = t('customerSetToast', { name: onlineParty.party.name });
        } else if (onlineParty?.type === 'SUGGEST') {
          // A customer is suggested (never set); the heard name also gets its "+ New customer" chip.
          setSuggestedParties(onlineParty.parties);
          setSuggestedCustomerName(
            newCustomerChipName(onlineParty.spokenName, onlineParty.parties.map((p) => p.name)),
          );
          onlineCustomerOrPayment = true;
          onlineStatusToast = t('customerSuggestToast', { name: onlineParty.names.join(', ') });
        } else if (onlineParty?.type === 'NEW_NAME') {
          // "+ New customer" chip: the name as heard. One tap adds it and selects it.
          setSuggestedCustomerName(onlineParty.name);
          setSuggestedParties([]);
          onlineCustomerOrPayment = true;
          onlineStatusToast = t('customerSuggestToast', { name: onlineParty.name });
        }

        const resolvedPayMode = resolvedVoicePaymentMode(res, draft?.paymentMode);
        if (resolvedPayMode) {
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
          const voiceLines = enrichVoiceLinesWithSuggestedRate(
            res.voiceLines,
            snapshot.items,
            getItemSuggestedRate,
          );
          const change = applyVoiceLinesToCart(cartRef.current, voiceLines, snapshot.items);
          const touched = change.added + change.updated + change.removed;
          if (touched > 0) {
            setCart((prev) => applyVoiceLinesToCart(prev, voiceLines, snapshot.items).cart);
            if (res.voiceLogId) {
              const voiceLogId = res.voiceLogId;
              setVoiceLogIds((prev) => addVoiceLogId(prev, voiceLogId));
            }
            showToast(
              t('voiceCartChanged', {
                added: String(change.added),
                updated: String(change.updated),
                removed: String(change.removed),
              }) +
                (change.newItems > 0
                  ? ` ${t('voiceNewItemsAdded', { count: String(change.newItems) })}`
                  : ''),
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
      options?: VoiceOptions,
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
      let result: RunVoiceResult;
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

  return { applyVoiceOrQuickText };
}
