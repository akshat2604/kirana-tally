/**
 * Pure decision: what the counter should tell the shopkeeper when a voice recording was processed
 * but no item reached the cart. Returns null when the result is not a "nothing understood" case
 * (items were added, the customer or payment was set, the recording is queued or was not sent,
 * or it was a duplicate).
 */
export type VoiceNoItemsOutcome = 'NOTHING_HEARD' | 'NOT_UNDERSTOOD';

export interface VoiceNoItemsDecisionInput {
  /** True when the call carried a recording (typed-only calls never get an outcome). */
  hadAudio: boolean;
  addedCount: number;
  customerOrPaymentApplied: boolean;
  queuedOffline: boolean;
  notSent?: boolean;
  skipped?: 'DUPLICATE';
  /** Transcript the server returned for the recording, if any. */
  transcript?: string;
}

export interface VoiceNoItemsDecision {
  outcome: VoiceNoItemsOutcome;
  /** Trimmed heard text, present only for NOT_UNDERSTOOD. */
  transcript?: string;
}

/** Server marker for a dev/offline Gemini stub; it is not something the shopkeeper said. */
const OFFLINE_DEV_TRANSCRIPT_PREFIX = '[Offline dev mode';

export function decideVoiceNoItemsOutcome(
  input: VoiceNoItemsDecisionInput,
): VoiceNoItemsDecision | null {
  if (!input.hadAudio) return null;
  if (input.addedCount > 0) return null;
  if (input.customerOrPaymentApplied) return null;
  if (input.queuedOffline || input.notSent || input.skipped) return null;

  const transcript = (input.transcript ?? '').trim();
  if (transcript.startsWith(OFFLINE_DEV_TRANSCRIPT_PREFIX)) return null;
  if (transcript.length > 0) return { outcome: 'NOT_UNDERSTOOD', transcript };
  return { outcome: 'NOTHING_HEARD' };
}
