import { useCallback } from 'react';
import type { ReceiptVoucher } from '@kirana/shared';
import type { CreatePartyPayload, PartyWithLive, RecordReceiptPayload } from '../../types';
import { applyUseAsCustomer, strongPartyForName } from '../unreadFirst';
import {
  addPartyAliasSnapshot,
  createPartySnapshot,
  dismissDuplicatePairSnapshot,
  mergePartiesSnapshot,
  normalizeCustomerName,
  recordReceiptSnapshot,
} from '../actions/parties';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type PartyActions = Pick<
  KiranStoreValue,
  | 'createParty'
  | 'quickAddCustomer'
  | 'useUnreadAsCustomer'
  | 'addPartyAlias'
  | 'recordReceipt'
  | 'mergeDuplicateParties'
  | 'dismissDuplicatePair'
>;

/** Customers/suppliers, udhaar receipts, aliases, merges and duplicate dismissals. */
export function usePartyActions(core: StoreCore): PartyActions {
  const {
    snapshot,
    snapshotRef,
    persistSnapshot,
    apiRef,
    role,
    guardWrite,
    showToast,
    t,
    cart,
    setCart,
    unreadNotes,
    setUnreadNotes,
    selectedParty,
    setSelectedParty,
    setSuggestedParties,
    setSuggestedCustomerName,
  } = core;

  const createParty = useCallback(
    async (payload: CreatePartyPayload): Promise<PartyWithLive | null> => {
      if (!guardWrite()) return null;
      const online = Boolean(snapshot.session && !snapshot.session.isDemoMode);
      const out = createPartySnapshot(role, snapshot, payload, online);
      if (!out) return null;
      persistSnapshot(out.next);
      if (online) {
        void apiRef.current
          .createParty(snapshot.session!.shopId, { ...payload, id: out.created.id })
          .catch(() => {});
      }
      return out.created;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const quickAddCustomer = useCallback(
    async (name: string): Promise<PartyWithLive | null> => {
      const trimmed = normalizeCustomerName(name);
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
      persistSnapshot(addPartyAliasSnapshot(role, snapshot, partyId, alias));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.addPartyAlias(snapshot.session.shopId, partyId, alias).catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const recordReceipt = useCallback(
    async (payload: RecordReceiptPayload): Promise<ReceiptVoucher | null> => {
      if (!guardWrite()) return null;
      const out = recordReceiptSnapshot(role, snapshot, payload);
      if (!out) return null;
      persistSnapshot(out.next);
      return out.receipt;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const mergeDuplicateParties = useCallback(
    async (primaryId: string, duplicateId: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      persistSnapshot(mergePartiesSnapshot(role, snapshot, primaryId, duplicateId));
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
      const current = snapshotRef.current;
      const next = dismissDuplicatePairSnapshot(current, idA, idB);
      if (!next) return;
      persistSnapshot(next);
      // Fire-and-forget: the server log is best effort; the local hide is what the owner sees.
      const session = current.session;
      if (session && !session.isDemoMode) {
        void apiRef.current.markPartiesNotDuplicate(session.shopId, idA, idB).catch(() => {});
      }
    },
    [persistSnapshot],
  );

  return {
    createParty,
    quickAddCustomer,
    useUnreadAsCustomer,
    addPartyAlias,
    recordReceipt,
    mergeDuplicateParties,
    dismissDuplicatePair,
  };
}
