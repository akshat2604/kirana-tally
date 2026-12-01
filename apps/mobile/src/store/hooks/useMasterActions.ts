import { useCallback } from 'react';
import type { GstSlab } from '@kirana/shared';
import type { CreateItemPayload, StockItemWithLive } from '../../types';
import {
  addItemAliasSnapshot,
  buildItemGstPatch,
  createItemSnapshot,
  dismissDuplicateItemPairSnapshot,
  mergeItemsSnapshot,
  recordStockInSnapshot,
  resolveItemGstSnapshot,
} from '../actions/masters';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type MasterActions = Pick<
  KiranStoreValue,
  'createItem' | 'resolveItemGst' | 'recordStockIn' | 'addItemAlias' | 'mergeDuplicateItems' | 'dismissDuplicateItemPair'
>;

/** Inventory items, stock-in, GST tagging, item aliases and duplicate merges. */
export function useMasterActions(core: StoreCore): MasterActions {
  const { snapshot, snapshotRef, persistSnapshot, apiRef, role, guardWrite, showToast, t } = core;

  // Local only: the server has no "not the same" log for items (customers have one).
  const dismissDuplicateItemPair = useCallback(
    (idA: string, idB: string) => {
      const next = dismissDuplicateItemPairSnapshot(snapshotRef.current, idA, idB);
      if (next) persistSnapshot(next);
    },
    [persistSnapshot, snapshotRef],
  );

  const createItem = useCallback(
    async (payload: CreateItemPayload): Promise<StockItemWithLive | null> => {
      if (!guardWrite()) return null;
      const out = createItemSnapshot(role, snapshot, payload);
      if (!out) return null;
      persistSnapshot(out.next);

      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.createItem(snapshot.session.shopId, payload).catch(() => {});
      }
      return out.created;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const resolveItemGst = useCallback(
    async (itemId: string, gstSlab: GstSlab, hsnCode?: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      persistSnapshot(resolveItemGstSnapshot(role, snapshot, itemId, gstSlab, hsnCode));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .updateItem(snapshot.session.shopId, itemId, buildItemGstPatch(gstSlab, hsnCode))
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
      persistSnapshot(recordStockInSnapshot(role, snapshot, itemId, qty, unit));
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const addItemAlias = useCallback(
    async (itemId: string, alias: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      persistSnapshot(addItemAliasSnapshot(role, snapshot, itemId, alias));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.addItemAlias(snapshot.session.shopId, itemId, alias).catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  const mergeDuplicateItems = useCallback(
    async (primaryId: string, duplicateId: string): Promise<boolean> => {
      if (!guardWrite()) return false;
      persistSnapshot(mergeItemsSnapshot(role, snapshot, primaryId, duplicateId));
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current
          .mergeItems(snapshot.session.shopId, primaryId, duplicateId)
          .catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, role, snapshot],
  );

  return {
    createItem,
    resolveItemGst,
    recordStockIn,
    addItemAlias,
    mergeDuplicateItems,
    dismissDuplicateItemPair,
  };
}
