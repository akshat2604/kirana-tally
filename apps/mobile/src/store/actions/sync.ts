// Pure sync helpers: which replayed recordings join the open bill, and invoice merging.
import type { FinalizedInvoice } from '@kirana/shared';
import { mergeInvoicesById } from '../../services/sync';
import type {
  AppPersistedSnapshot,
  CartLine,
  PendingAiInput,
  UnreadNote,
} from '../../types';
import { applyLateVoiceResult } from '../billingLogic';

export interface ReplayedVoiceResult {
  queuedId: string;
  result: Parameters<typeof applyLateVoiceResult>[2];
}

/** Replayed recordings queued from the bill that is still open (others stay in Orders). */
export function joiningVoiceResults(
  queue: readonly PendingAiInput[],
  aiResults: readonly ReplayedVoiceResult[] | undefined,
  openSession: string,
): ReplayedVoiceResult[] {
  return (aiResults ?? []).filter(
    (entry) => queue.find((q) => q.id === entry.queuedId)?.cartSessionId === openSession,
  );
}

export function joinResultsIntoCart(
  cart: CartLine[],
  results: readonly ReplayedVoiceResult[],
): CartLine[] {
  return results.reduce((acc, entry) => applyLateVoiceResult(acc, [], entry.result).cart, cart);
}

export function joinResultsIntoNotes(
  notes: UnreadNote[],
  results: readonly ReplayedVoiceResult[],
): UnreadNote[] {
  return results.reduce((acc, entry) => applyLateVoiceResult([], acc, entry.result).notes, notes);
}

/** Past Bills merged with bills made elsewhere (WhatsApp, other sessions). */
export function mergeRemoteInvoices(
  prev: AppPersistedSnapshot,
  remote: readonly FinalizedInvoice[],
): AppPersistedSnapshot {
  return { ...prev, invoices: mergeInvoicesById(prev.invoices, remote) };
}
