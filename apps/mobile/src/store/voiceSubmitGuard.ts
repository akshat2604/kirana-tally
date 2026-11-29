/**
 * Stops one spoken recording from being sent to the server twice.
 *
 * A recording is identified by its audio file URI. While a parse is in flight the URI is
 * "in flight" and a second submit is refused; once the parse has been handed over (applied to
 * the cart, or queued for later sync) the URI is "sent" and is refused for the rest of the
 * session. A submit that did not reach the server (for example an empty file) releases the URI
 * so the owner can try again.
 *
 * Pure and framework-free so it can be unit tested without React Native.
 */
export interface VoiceSubmitGuard {
  /** True when the recording may be sent now. Recordings without a URI (typed text) are always allowed. */
  tryBegin(audioUri: string | undefined): boolean;
  /** Ends an attempt. `handedOver` true: the recording was applied or queued, so it is never sent again. */
  finish(audioUri: string | undefined, handedOver: boolean): void;
  /** True while a parse for this recording is in flight. */
  isInFlight(audioUri: string | undefined): boolean;
  /** True when this recording was already applied or queued. */
  wasSent(audioUri: string | undefined): boolean;
}

export function createVoiceSubmitGuard(): VoiceSubmitGuard {
  const inFlight = new Set<string>();
  const sent = new Set<string>();
  return {
    tryBegin(audioUri) {
      if (!audioUri) return true;
      if (inFlight.has(audioUri) || sent.has(audioUri)) return false;
      inFlight.add(audioUri);
      return true;
    },
    finish(audioUri, handedOver) {
      if (!audioUri) return;
      inFlight.delete(audioUri);
      if (handedOver) sent.add(audioUri);
    },
    isInFlight(audioUri) {
      return Boolean(audioUri) && inFlight.has(audioUri!);
    },
    wasSent(audioUri) {
      return Boolean(audioUri) && sent.has(audioUri!);
    },
  };
}
