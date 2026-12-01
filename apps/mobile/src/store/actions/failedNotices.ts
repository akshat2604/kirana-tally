// The "could not read" strip shown for a recording or photo that failed every upload try.
import type { AppPersistedSnapshot, PendingAiInput } from '../../types';

/** How long the strip stays before it clears itself. */
export const FAILED_NOTICE_MS = 10_000;

export function failedNoticeTitleKey(input: PendingAiInput): 'aiInputFailed' | 'aiInputFailedPhoto' {
  return input.kind === 'IMAGE' ? 'aiInputFailedPhoto' : 'aiInputFailed';
}

export function visibleFailedNotices(failed: readonly PendingAiInput[]): PendingAiInput[] {
  return failed.filter((f) => !f.noticeDismissed);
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
