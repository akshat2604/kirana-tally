// Pure item (inventory) transitions. Role-taking helpers throw for READ_ONLY_STAFF.
import type { GstSlab } from '@kirana/shared';
import type {
  AppPersistedSnapshot,
  CreateItemPayload,
  DeviceRole,
  StockItemWithLive,
} from '../../types';
import {
  addItemAliasLocally,
  applyMergeItemsLocally,
  applyStockInLocally,
  createItemLocally,
  resolveItemGstLocally,
} from '../billingLogic';
import { duplicatePairKey } from '../duplicates';

/** Adds the item pair to the "Not the same" list; null when it is already there. */
export function dismissDuplicateItemPairSnapshot(
  current: AppPersistedSnapshot,
  idA: string,
  idB: string,
): AppPersistedSnapshot | null {
  const key = duplicatePairKey(idA, idB);
  const dismissed = current.dismissedDuplicateItemPairs ?? [];
  if (dismissed.includes(key)) return null;
  return { ...current, dismissedDuplicateItemPairs: [...dismissed, key] };
}

/** New item added at the front; null when no shop is loaded. */
export function createItemSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  payload: CreateItemPayload,
): { created: StockItemWithLive; next: AppPersistedSnapshot } | null {
  if (!snapshot.shop) return null;
  const created = createItemLocally(role, snapshot.shop.id, payload);
  return { created, next: { ...snapshot, items: [created, ...snapshot.items] } };
}

export function resolveItemGstSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  itemId: string,
  gstSlab: GstSlab,
  hsnCode?: string,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    items: resolveItemGstLocally(role, snapshot.items, itemId, gstSlab, hsnCode),
  };
}

/** Server patch that clears the item's "GST pending" state. */
export function buildItemGstPatch(
  gstSlab: GstSlab,
  hsnCode?: string,
): { gstSlab: GstSlab; gstPending: false; hsnCode?: string } {
  return {
    gstSlab,
    gstPending: false,
    ...(hsnCode?.trim() ? { hsnCode: hsnCode.trim() } : {}),
  };
}

export function recordStockInSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  itemId: string,
  qty: number,
  unit?: string,
): AppPersistedSnapshot {
  const { updatedItems } = applyStockInLocally(role, snapshot.items, itemId, qty, unit);
  return { ...snapshot, items: updatedItems };
}

export function addItemAliasSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  itemId: string,
  alias: string,
): AppPersistedSnapshot {
  return { ...snapshot, items: addItemAliasLocally(role, snapshot.items, itemId, alias) };
}

export function mergeItemsSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  primaryId: string,
  duplicateId: string,
): AppPersistedSnapshot {
  const { updatedItems } = applyMergeItemsLocally(role, snapshot.items, primaryId, duplicateId);
  return { ...snapshot, items: updatedItems };
}
