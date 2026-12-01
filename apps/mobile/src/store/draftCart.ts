import { GstSlabSchema, PaymentModeSchema, type PaymentMode } from '@kirana/shared';
import type { AppPersistedSnapshot, CartLine, PartyWithLive, UnreadNote } from '../types';

/** Provisional voice items (not yet in inventory) use this id prefix and are always kept. */
const PROVISIONAL_PREFIX = 'new_';

export interface RestoredDraft {
  cart: CartLine[];
  party: PartyWithLive | null;
  paymentMode: PaymentMode;
  voiceLogIds: string[];
  unreadNotes: UnreadNote[];
  sourceDraftId?: string;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Shape check for one persisted cart line. Malformed lines are rejected. */
function isValidCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false;
  const line = value as Record<string, unknown>;
  return (
    isNonEmptyString(line.lineId) &&
    isNonEmptyString(line.itemId) &&
    isNonEmptyString(line.itemName) &&
    typeof line.tallyItemName === 'string' &&
    typeof line.unit === 'string' &&
    typeof line.baseUnit === 'string' &&
    isFiniteNumber(line.qty) &&
    isFiniteNumber(line.baseQty) &&
    isFiniteNumber(line.conversionFactor) &&
    isFiniteNumber(line.rate) &&
    typeof line.isTaxInclusive === 'boolean' &&
    GstSlabSchema.safeParse(line.gstSlab).success
  );
}

/**
 * Rebuilds the in-progress counter bill from the persisted snapshot after an app restart.
 * - Malformed lines are dropped.
 * - Lines whose item is no longer in the catalog are dropped, except provisional `new_` items.
 * - The party is dropped when it no longer exists.
 * - An unknown payment mode falls back to CASH.
 */
export function restoreDraftCart(snapshot: AppPersistedSnapshot): RestoredDraft {
  const knownItemIds = new Set(snapshot.items.map((item) => item.id));
  const rawLines: unknown[] = Array.isArray(snapshot.draftCart) ? snapshot.draftCart : [];

  const cart = rawLines.filter(
    (line): line is CartLine =>
      isValidCartLine(line) &&
      (knownItemIds.has(line.itemId) || line.itemId.startsWith(PROVISIONAL_PREFIX)),
  );

  const party = snapshot.draftPartyId
    ? (snapshot.parties.find((p) => p.id === snapshot.draftPartyId) ?? null)
    : null;

  const parsedMode = PaymentModeSchema.safeParse(snapshot.draftPaymentMode);
  const paymentMode: PaymentMode = parsedMode.success ? parsedMode.data : 'CASH';

  const voiceLogIds = Array.isArray(snapshot.draftVoiceLogIds)
    ? snapshot.draftVoiceLogIds.filter(isNonEmptyString)
    : [];

  const unreadNotes = Array.isArray(snapshot.draftUnreadNotes)
    ? snapshot.draftUnreadNotes.filter(isValidUnreadNote)
    : [];

  const sourceDraftId = isNonEmptyString(snapshot.draftSourceId) ? snapshot.draftSourceId : undefined;

  return { cart, party, paymentMode, voiceLogIds, unreadNotes, sourceDraftId };
}

function isValidUnreadNote(value: unknown): value is UnreadNote {
  if (!value || typeof value !== 'object') return false;
  const note = value as Record<string, unknown>;
  return isNonEmptyString(note.id) && isNonEmptyString(note.text);
}

/**
 * True when the snapshot already holds exactly this in-progress bill, so the store can skip
 * a redundant save. Unset snapshot fields count as an empty cart, no party and CASH.
 */
export function draftSnapshotMatches(
  snapshot: AppPersistedSnapshot,
  cart: readonly CartLine[],
  partyId: string | undefined,
  paymentMode: PaymentMode,
  voiceLogIds: readonly string[] = [],
  unreadNotes: readonly UnreadNote[] = [],
  sourceDraftId?: string,
): boolean {
  return (
    snapshot.draftSourceId === sourceDraftId &&
    JSON.stringify(snapshot.draftCart ?? []) === JSON.stringify(cart) &&
    snapshot.draftPartyId === partyId &&
    (snapshot.draftPaymentMode ?? 'CASH') === paymentMode &&
    JSON.stringify(snapshot.draftVoiceLogIds ?? []) === JSON.stringify(voiceLogIds) &&
    JSON.stringify(snapshot.draftUnreadNotes ?? []) === JSON.stringify(unreadNotes)
  );
}
