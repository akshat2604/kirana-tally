// Pure party / receipt / duplicate-pair transitions. Role-taking helpers throw for READ_ONLY_STAFF.
import type { ReceiptVoucher } from '@kirana/shared';
import type {
  AppPersistedSnapshot,
  CreatePartyPayload,
  DeviceRole,
  PartyWithLive,
  RecordReceiptPayload,
} from '../../types';
import {
  addPartyAliasLocally,
  applyMergePartiesLocally,
  applyReceiptLocally,
  createPartyLocally,
} from '../billingLogic';
import { duplicatePairKey } from '../duplicates';

/**
 * New party at the front; null when no shop is loaded. With `online`, the party is also queued in
 * `pendingParties` until a sync confirms it (the immediate upload may fail).
 */
export function createPartySnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  payload: CreatePartyPayload,
  online: boolean,
  now: Date = new Date(),
): { created: PartyWithLive; next: AppPersistedSnapshot } | null {
  if (!snapshot.shop) return null;
  const created = createPartyLocally(role, snapshot.shop.id, payload);
  return {
    created,
    next: {
      ...snapshot,
      parties: [created, ...snapshot.parties],
      ...(online
        ? {
            pendingParties: [
              ...(snapshot.pendingParties ?? []),
              { id: created.id, payload, queuedAt: now.toISOString(), attempts: 0 },
            ],
          }
        : {}),
    },
  };
}

/** Name for the "+ Add <name>" customer chip; null when blank. */
export function normalizeCustomerName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed ? trimmed : null;
}

export function addPartyAliasSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  partyId: string,
  alias: string,
): AppPersistedSnapshot {
  return { ...snapshot, parties: addPartyAliasLocally(role, snapshot.parties, partyId, alias) };
}

export function recordReceiptSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  payload: RecordReceiptPayload,
): { receipt: ReceiptVoucher; next: AppPersistedSnapshot } | null {
  if (!snapshot.shop) return null;
  const res = applyReceiptLocally({
    role,
    shop: snapshot.shop,
    parties: snapshot.parties,
    existingReceiptsCount: snapshot.receipts.length,
    payload,
  });
  return {
    receipt: res.receipt,
    next: {
      ...snapshot,
      parties: res.updatedParties,
      receipts: [res.receipt, ...snapshot.receipts],
      pendingReceipts: [...snapshot.pendingReceipts, res.pendingReceipt],
      tallyOutbox: [res.outboxEvent, ...snapshot.tallyOutbox],
    },
  };
}

export function mergePartiesSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  primaryId: string,
  duplicateId: string,
): AppPersistedSnapshot {
  const { updatedParties } = applyMergePartiesLocally(role, snapshot.parties, primaryId, duplicateId);
  return { ...snapshot, parties: updatedParties };
}

/** Adds the pair to the dismissed list; null when it is already dismissed. */
export function dismissDuplicatePairSnapshot(
  current: AppPersistedSnapshot,
  idA: string,
  idB: string,
): AppPersistedSnapshot | null {
  const key = duplicatePairKey(idA, idB);
  const dismissed = current.dismissedDuplicatePairs ?? [];
  if (dismissed.includes(key)) return null;
  return { ...current, dismissedDuplicatePairs: [...dismissed, key] };
}
