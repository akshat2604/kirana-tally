import { useCallback, useMemo } from 'react';
import type { FinalizedInvoice } from '@kirana/shared';
import type { CartLine, MobileDraft, StockItemWithLive } from '../../types';
import * as billing from '../billingLogic';
import * as cartActions from '../actions/cart';
import { liveSession } from '../actions/auth';
import { resolveBillDate } from '../../components/bill/billDate';
import type { KiranStoreValue } from './storeTypes';
import { finalizeCartBill } from '../billing/cartBill';
import type { StoreCore } from './types';

export type CartActions = Pick<
  KiranStoreValue,
  | 'cartTotals'
  | 'addItemToCart'
  | 'scanBarcodeToCart'
  | 'updateCartQty'
  | 'updateCartRate'
  | 'updateCartQtyTo'
  | 'updateCartTotal'
  | 'updateCartUnit'
  | 'updateCartGst'
  | 'setLineOnPakkaBill'
  | 'verifyCartItem'
  | 'pickCatalogItemForCartLine'
  | 'makeCartLineNewProduct'
  | 'removeCartItem'
  | 'dismissUnreadNote'
  | 'addUnreadNoteAsItem'
  | 'clearCart'
  | 'finalizeBill'
  | 'saveCartAsKachaSlip'
  | 'openClarification'
  | 'resolveClarification'
  | 'dismissClarification'
>;

/** Counter cart edits, finalize / kacha slip, and the smart-clarification flow. */
export function useCartActions(core: StoreCore, syncNow: () => Promise<void>): CartActions {
  const {
    snapshot, snapshotRef, cart, setCart, unreadNotes, setUnreadNotes, sourceDraftId, setSourceDraftId,
    voiceLogIds, setVoiceLogIds, selectedParty, setSelectedParty,
    setSuggestedParties, setSuggestedCustomerName, paymentMode, setPaymentMode,
    setLastFinalizedInvoice, activeClarification, setActiveClarification,
    billSessionRef, persistSnapshot, apiRef,
    isOnline, isWritable, role, guardWrite, getItemSuggestedRate, showToast, t,
  } = core;

  const cartTotals = useMemo(() => {
    if (!snapshot.shop || cart.length === 0) return null;
    return billing.computeCartTotals(cart, snapshot.shop, selectedParty);
  }, [cart, selectedParty, snapshot.shop]);

  const addItemToCart = useCallback(
    (
      item: StockItemWithLive,
      options?: { qty?: number; unit?: string; rupeeAmount?: number; rateOverride?: number },
    ) => {
      if (!guardWrite()) return false;
      const suggestedRate = getItemSuggestedRate(item);
      const line = billing.buildCartLineFromItem(item, {
        ...options,
        ...(suggestedRate !== undefined ? { suggestedRate } : {}),
      });
      setCart((prev) => billing.upsertCartLine(prev, line));
      return true;
    },
    [getItemSuggestedRate, guardWrite],
  );

  const scanBarcodeToCart = useCallback(
    (code: string): { matched: boolean; message: string } => {
      if (!guardWrite()) return { matched: false, message: t('readOnlyBlockedAction') };
      const match = billing.findItemByBarcode(code, snapshot.items);
      if (!match) return { matched: false, message: t('barcodeNotFound', { code }) };
      const line = billing.buildCartLineFromItem(match.item, { qty: 1, unit: match.unit, rateOverride: match.rate });
      setCart((prev) => billing.upsertCartLine(prev, line));
      const msg = t('barcodeMatchedPack', { item: match.item.name, unit: match.unit });
      showToast(msg);
      return { matched: true, message: msg };
    },
    [guardWrite, showToast, snapshot.items, t],
  );

  const updateCartQty = useCallback((lineId: string, delta: number) => {
    if (guardWrite()) setCart((p) => billing.updateCartLineQty(p, lineId, delta));
  }, [guardWrite]);

  const updateCartRate = useCallback((lineId: string, rate: number) => {
    if (guardWrite()) setCart((p) => billing.setCartLineRate(p, lineId, rate));
  }, [guardWrite]);

  const updateCartQtyTo = useCallback((lineId: string, qty: number) => {
    if (guardWrite()) setCart((p) => billing.setCartLineQty(p, lineId, qty));
  }, [guardWrite]);

  const updateCartTotal = useCallback((lineId: string, total: number) => {
    if (guardWrite()) setCart((p) => billing.setCartLineTotal(p, lineId, total));
  }, [guardWrite]);

  const updateCartUnit = useCallback((lineId: string, unitText: string) => {
    if (!guardWrite()) return;
    const items = snapshot.items;
    setCart((prev) => cartActions.changeCartUnit(prev, lineId, unitText, items));
  }, [guardWrite, snapshot.items]);

  const updateCartGst = useCallback((lineId: string, gstSlab: CartLine['gstSlab'], hsnCode?: string) => {
    if (guardWrite()) setCart((prev) => billing.setCartLineGst(prev, lineId, gstSlab, hsnCode));
  }, [guardWrite]);

  const setLineOnPakkaBill = useCallback((lineId: string, onPakkaBill: boolean) => {
    if (guardWrite()) setCart((prev) => billing.setCartLineOnPakkaBill(prev, lineId, onPakkaBill));
  }, [guardWrite]);

  // A spoken word the shopkeeper confirmed for a catalog item is saved as an alias of that item, so
  // the next "tea" matches directly. Never blocks billing: failures are only logged.
  const teachSpokenAlias = useCallback(
    (line: CartLine, itemId: string) => {
      const plan = cartActions.planAliasTeaching(role, snapshot.items, line, itemId);
      if (!plan) return;
      if (plan.updatedItems) persistSnapshot({ ...snapshot, items: plan.updatedItems });
      if (snapshot.session && !snapshot.session.isDemoMode) {
        apiRef.current
          .addItemAlias(snapshot.session.shopId, itemId, plan.alias, 'VERIFY')
          .catch((error: unknown) => console.warn('Could not save spoken alias', error));
      }
    },
    [persistSnapshot, role, snapshot],
  );

  const verifyCartItem = useCallback((lineId: string) => {
    if (!guardWrite()) return;
    const line = cart.find((l) => l.lineId === lineId);
    setCart((prev) => billing.verifyCartLine(prev, lineId));
    if (line) teachSpokenAlias(line, line.itemId);
  }, [cart, guardWrite, teachSpokenAlias]);

  const pickCatalogItemForCartLine = useCallback((lineId: string, item: StockItemWithLive) => {
    if (!guardWrite()) return;
    const line = cart.find((l) => l.lineId === lineId);
    setCart((prev) => billing.chooseCatalogItemForLine(prev, lineId, item));
    if (line) teachSpokenAlias(line, item.id);
  }, [cart, guardWrite, teachSpokenAlias]);

  const makeCartLineNewProduct = useCallback((lineId: string, name: string) => {
    if (guardWrite()) setCart((p) => billing.newProductForCartLine(p, lineId, name));
  }, [guardWrite]);

  const removeCartItem = useCallback((lineId: string) => {
    if (guardWrite()) setCart((p) => billing.removeCartLine(p, lineId));
  }, [guardWrite]);

  const dismissUnreadNote = useCallback((id: string) => {
    setUnreadNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const addUnreadNoteAsItem = useCallback((id: string): string | undefined => {
    if (!guardWrite()) return undefined;
    const note = unreadNotes.find((n) => n.id === id);
    if (!note) return undefined;
    // A new item at ₹0 that must be priced (and given a GST slab) before the bill can be made.
    const line = cartActions.unreadNoteToCartLine(note);
    setCart((prev) => billing.upsertCartLine(prev, line));
    setUnreadNotes((prev) => prev.filter((n) => n.id !== id));
    return line.lineId;
  }, [guardWrite, unreadNotes]);

  const clearCart = useCallback(() => {
    billSessionRef.current = billing.makeClientId('bill');
    setCart([]);
    setSourceDraftId(undefined);
    setVoiceLogIds([]);
    setUnreadNotes([]);
    setSelectedParty(null);
    setSuggestedParties([]);
    setSuggestedCustomerName(null);
    setPaymentMode('CASH');
  }, [setSelectedParty]);

  const finalizeBill = useCallback(
    async (narration?: string, invoiceDate?: string): Promise<FinalizedInvoice | null> => {
      if (!guardWrite() || !snapshot.shop || cart.length === 0) return null;
      // Nothing is billed until every new / guessed / ₹0 line has been verified by a person.
      const blocked = cartActions.billBlockMessage(cart, unreadNotes, t);
      if (blocked) {
        showToast(blocked);
        return null;
      }

      const billed = finalizeCartBill({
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
          invoiceDate: resolveBillDate(invoiceDate),
          channel: 'COUNTER_APP',
          voiceLogIds,
        },
        drafts: snapshot.drafts,
        sourceDraftId,
      });
      if (!billed) {
        showToast(t('draftAlreadyBilledToast'));
        return null;
      }
      const { result } = billed;

      const next = { ...cartActions.snapshotAfterFinalize(snapshot, result), drafts: billed.drafts };
      persistSnapshot(next);
      clearCart();
      if (result.invoice) {
        setLastFinalizedInvoice(result.invoice);
        showToast(t('billCreatedToast', { invoiceNo: result.invoice.invoiceNumber }));
      } else {
        // Every line was kacha: stock and udhaar are recorded, no GST bill number is used.
        showToast(t('kachaOnlyBillToast'));
      }

      // Send the bill in the background (no-op in demo mode).
      if (liveSession(snapshot)) void syncNow();
      return result.invoice ?? null;
    },
    [cart, clearCart, guardWrite, paymentMode, persistSnapshot, role, selectedParty, showToast, snapshot, sourceDraftId, syncNow, t, unreadNotes, voiceLogIds],
  );

  const saveCartAsKachaSlip = useCallback(
    async (options?: { deductStock?: boolean; narration?: string }): Promise<MobileDraft | null> => {
      if (!guardWrite() || !snapshot.shop || cart.length === 0) return null;
      // Saving a loaded draft as another slip would leave two of them to be billed.
      if (snapshot.drafts.some((d) => d.id === sourceDraftId && d.status !== 'FINALIZED')) {
        showToast(t('draftCartNoSlipToast'));
        return null;
      }
      const deductStock = options?.deductStock ?? true;
      const { draft: localDraft, updatedItems } = billing.saveCartAsKachaSlipLocally({
        role,
        shop: snapshot.shop,
        cart,
        items: snapshot.items,
        party: selectedParty,
        paymentMode,
        deductStock,
        narration: options?.narration,
      });

      // Marked for upload until the server has it, so the next sync does not drop it.
      const isRealShop = Boolean(snapshot.session && !snapshot.session.isDemoMode);
      let savedDraft: MobileDraft = { ...localDraft, ...(isRealShop ? { pendingUpload: true } : {}) };
      if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
        try {
          savedDraft = await apiRef.current.createDraft(
            snapshot.session.shopId,
            cartActions.buildKachaSlipDraftPayload({
              localDraft,
              party: selectedParty,
              paymentMode,
              narration: options?.narration,
              deductStock,
            }),
          );
        } catch {
          // Keep offline kacha draft locally
        }
      }

      persistSnapshot(cartActions.snapshotAfterKachaSlip(snapshot, savedDraft, updatedItems));
      clearCart();
      showToast(t('kachaSlipSavedToast'));
      return savedDraft;
    },
    [cart, clearCart, guardWrite, isOnline, paymentMode, persistSnapshot, role, selectedParty, showToast, snapshot, sourceDraftId, t],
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
        const outcome = cartActions.applyPartyClarification({ role, isWritable, snapshot, req, party });
        if (outcome.aliasToUpload && snapshot.session && !snapshot.session.isDemoMode) {
          void apiRef.current.addPartyAlias(snapshot.session.shopId, party.id, outcome.aliasToUpload).catch(() => {});
        }
        if (outcome.selectParty) setSelectedParty(party);
        persistSnapshot({ ...snapshot, parties: outcome.parties, drafts: outcome.drafts });
        showToast(`${party.name} ✓`);
      } else {
        const item = snapshot.items.find((i) => i.id === choiceId);
        if (!item) return;
        const outcome = cartActions.applyItemClarification({ role, isWritable, snapshot, req, item, cart: [] });
        if (outcome.aliasToUpload && snapshot.session && !snapshot.session.isDemoMode) {
          void apiRef.current.addItemAlias(snapshot.session.shopId, item.id, outcome.aliasToUpload).catch(() => {});
        }
        persistSnapshot({ ...snapshot, items: outcome.items });
        if (isWritable) setCart((prev) => billing.upsertCartLine(prev, billing.buildCartLineFromItem(item)));
        showToast(`${item.name} ✓`);
      }
    },
    [activeClarification, isWritable, persistSnapshot, role, showToast, snapshot],
  );

  return {
    cartTotals,
    addItemToCart,
    scanBarcodeToCart,
    updateCartQty,
    updateCartRate,
    updateCartQtyTo,
    updateCartTotal,
    updateCartUnit,
    updateCartGst,
    setLineOnPakkaBill,
    verifyCartItem,
    pickCatalogItemForCartLine,
    makeCartLineNewProduct,
    removeCartItem,
    dismissUnreadNote,
    addUnreadNoteAsItem,
    clearCart,
    finalizeBill,
    saveCartAsKachaSlip,
    openClarification: setActiveClarification,
    resolveClarification,
    dismissClarification: () => setActiveClarification(null),
  };
}
