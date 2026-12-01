// Changes made on the Bill tab to a draft opened from Orders. Kept on the phone, apart from the
// draft itself (sync replaces drafts with the server's copy, and stock give-back uses its lines).
import type { PaymentMode } from '@kirana/shared';
import type { AppPersistedSnapshot, CartLine, DraftEdit, PartyWithLive, UnreadNote } from '../types';
import { draftToCartState } from './actions/drafts';
import type { DraftLineGstFields } from './billing/verification';

export interface OpenDraftState {
  cart: CartLine[];
  party: PartyWithLive | null;
  paymentMode: PaymentMode;
  voiceLogIds: string[];
  unreadNotes: UnreadNote[];
}

/**
 * True when opening a draft would throw away the bill on screen: it has content and is not saved
 * against a draft that is still open.
 */
export function openingWouldLoseBill(bill: {
  lines: number;
  notes: number;
  sourceDraftId: string | undefined;
  drafts: AppPersistedSnapshot['drafts'];
}): boolean {
  if (bill.lines === 0 && bill.notes === 0) return false;
  return !bill.drafts.some(
    (d) => d.id === bill.sourceDraftId && d.status !== 'FINALIZED' && d.status !== 'CANCELLED',
  );
}

/**
 * Records the bill on screen against the draft it came from. An emptied bill keeps what was saved.
 * Entries for drafts that are billed, cancelled or gone are dropped.
 */
export function withDraftEdit(
  snapshot: AppPersistedSnapshot,
  draftId: string | undefined,
  edit: DraftEdit,
): AppPersistedSnapshot {
  const open = new Set(
    snapshot.drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED').map((d) => d.id),
  );
  const all: Record<string, DraftEdit> = { ...(snapshot.draftEdits ?? {}) };
  if (draftId && (edit.cart.length > 0 || edit.unreadNotes.length > 0)) all[draftId] = edit;
  const kept = Object.fromEntries(Object.entries(all).filter(([id]) => open.has(id)));
  if (Object.keys(kept).length === 0 && !snapshot.draftEdits) return snapshot;
  return { ...snapshot, draftEdits: kept };
}

/** What the Bill tab shows for a draft: the saved changes if any, else the draft as it arrived. */
export function openDraftState(snapshot: AppPersistedSnapshot, draftId: string): OpenDraftState | null {
  const draft = snapshot.drafts.find((d) => d.id === draftId);
  if (!draft) return null;
  const edit = snapshot.draftEdits?.[draftId];
  if (edit) {
    return {
      cart: edit.cart,
      party: snapshot.parties.find((p) => p.id === edit.partyId) ?? null,
      paymentMode: edit.paymentMode,
      voiceLogIds: edit.voiceLogIds,
      unreadNotes: edit.unreadNotes,
    };
  }
  const state = draftToCartState(snapshot.drafts, snapshot.parties, draftId)!;
  // A GST rate that did not come from the catalog item still has to be approved here.
  const cart = state.cart.map((line, i) => {
    const gst = draft.lines[i] as DraftLineGstFields | undefined;
    const guessed = gst?.gstSource !== undefined && gst.gstSource !== 'ITEM' && gst.gstApproved !== true;
    return guessed ? { ...line, needsCheck: true, gstGuessed: true } : line;
  });
  return { ...state, cart, voiceLogIds: [] };
}
