// A voice reply whose bill is no longer the one on screen: kept in Orders, never applied to the
// open bill.
import type { AppPersistedSnapshot, MobileDraft } from '../../types';
import { makeClientId } from '../billingLogic';
import { openDraftState, withDraftEdit } from '../draftEdits';
import type { VoiceParseResponse } from './voice';

export interface LateReplyPlan {
  /** The server's draft to keep in Orders; undefined when there is nothing to bill from it. */
  keep: MobileDraft | undefined;
  /** The recording also changed or removed items of the earlier bill. */
  hadCorrections: boolean;
}

export function planLateReply(res: VoiceParseResponse): LateReplyPlan {
  const voiceLines = res.voiceLines ?? [];
  const hadCorrections = voiceLines.some((v) => v.action !== 'ADD');
  // A reply that only corrects the earlier bill must not become a bill of its own.
  const adds = voiceLines.length === 0 || voiceLines.some((v) => v.action === 'ADD');
  const keep = adds && res.draft && res.draft.lines.length > 0 ? res.draft : undefined;
  return { keep, hadCorrections };
}

/** Adds the kept draft, with the words no line used as rows that block its bill. */
export function withLateDraft(
  snapshot: AppPersistedSnapshot,
  draft: MobileDraft,
  res: VoiceParseResponse,
): AppPersistedSnapshot {
  const next = { ...snapshot, drafts: [draft, ...snapshot.drafts.filter((d) => d.id !== draft.id)] };
  const state = openDraftState(next, draft.id)!;
  const unread = (res.unreadText ?? [])
    .filter((text) => text.trim() !== '')
    .map((text) => ({ id: makeClientId('unread'), text }));
  return withDraftEdit(next, draft.id, {
    cart: state.cart,
    partyId: state.party?.id,
    paymentMode: state.paymentMode,
    voiceLogIds: res.voiceLogId ? [res.voiceLogId] : [],
    unreadNotes: [...state.unreadNotes, ...unread],
  });
}
