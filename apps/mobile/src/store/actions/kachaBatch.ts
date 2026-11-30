// Pure kacha-to-pakka batch capture transitions.
import type { AppPersistedSnapshot } from '../../types';
import { makeClientId } from '../billingLogic';
import type { PendingCapture } from '../kachaBatch';

export function startNewKachaBatchSnapshot(current: AppPersistedSnapshot): AppPersistedSnapshot {
  return { ...current, kachaBatchId: makeClientId('batch') };
}

export function addPendingCaptureSnapshot(
  current: AppPersistedSnapshot,
  input: { kind: PendingCapture['kind']; uri: string; capturedAt?: string },
): { next: AppPersistedSnapshot; capture: PendingCapture } {
  const batchId = current.kachaBatchId ?? makeClientId('batch');
  const capture: PendingCapture = {
    id: makeClientId('capture'),
    batchId,
    kind: input.kind,
    uri: input.uri,
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    tries: 0,
  };
  return {
    capture,
    next: {
      ...current,
      kachaBatchId: batchId,
      pendingCaptures: [...(current.pendingCaptures ?? []), capture],
    },
  };
}

export function removePendingCaptureSnapshot(
  current: AppPersistedSnapshot,
  captureId: string,
): AppPersistedSnapshot {
  return {
    ...current,
    pendingCaptures: (current.pendingCaptures ?? []).filter((c) => c.id !== captureId),
  };
}

/** Gives a capture that ran out of tries a fresh set of attempts. */
export function retryPendingCaptureSnapshot(
  current: AppPersistedSnapshot,
  captureId: string,
): AppPersistedSnapshot {
  return {
    ...current,
    pendingCaptures: (current.pendingCaptures ?? []).map((c) =>
      c.id === captureId ? { ...c, tries: 0 } : c,
    ),
  };
}
