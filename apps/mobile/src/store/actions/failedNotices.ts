// The "could not read" strip shown for a recording or photo that failed every upload try.
import type { AppPersistedSnapshot, PendingAiInput } from '../../types';

/** How long the strip stays before it clears itself. */
export const FAILED_NOTICE_MS = 10_000;

export function failedNoticeTitleKey(input: PendingAiInput): 'aiInputFailed' | 'aiInputFailedPhoto' {
  return input.kind === 'IMAGE' ? 'aiInputFailedPhoto' : 'aiInputFailed';
}

/** At most this many strips at once, so they never fill the screen. */
export const MAX_FAILED_NOTICES = 5;

/** Strips still to show, newest first, capped at MAX_FAILED_NOTICES. */
export function visibleFailedNotices(failed: readonly PendingAiInput[]): PendingAiInput[] {
  return failed
    .filter((f) => !f.noticeDismissed)
    .reverse()
    .slice(0, MAX_FAILED_NOTICES);
}

/** Hides the strip only: the input is kept, because its photo card in Orders depends on it. */
export function dismissFailedNoticeSnapshot(
  snapshot: AppPersistedSnapshot,
  id: string,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    failedAiInputs: (snapshot.failedAiInputs ?? []).map((f) =>
      f.id === id ? { ...f, noticeDismissed: true } : f,
    ),
  };
}
