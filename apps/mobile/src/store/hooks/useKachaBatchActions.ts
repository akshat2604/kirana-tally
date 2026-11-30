import { useCallback } from 'react';
import type { PendingCapture } from '../kachaBatch';
import {
  addPendingCaptureSnapshot,
  removePendingCaptureSnapshot,
  retryPendingCaptureSnapshot,
  startNewKachaBatchSnapshot,
} from '../actions/kachaBatch';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type KachaBatchActions = Pick<
  KiranStoreValue,
  'startNewKachaBatch' | 'addPendingCapture' | 'removePendingCapture' | 'retryPendingCapture'
>;

/** Batch capture queue for the kacha-to-pakka flow. */
export function useKachaBatchActions(core: StoreCore): KachaBatchActions {
  const { snapshotRef, persistSnapshot } = core;

  const startNewKachaBatch = useCallback(() => {
    persistSnapshot(startNewKachaBatchSnapshot(snapshotRef.current));
  }, [persistSnapshot]);

  const addPendingCapture = useCallback(
    (input: { kind: PendingCapture['kind']; uri: string; capturedAt?: string }): PendingCapture => {
      const { next, capture } = addPendingCaptureSnapshot(snapshotRef.current, input);
      persistSnapshot(next);
      return capture;
    },
    [persistSnapshot],
  );

  const removePendingCapture = useCallback(
    (captureId: string) => {
      persistSnapshot(removePendingCaptureSnapshot(snapshotRef.current, captureId));
    },
    [persistSnapshot],
  );

  /** Gives a capture that ran out of tries a fresh set of three attempts. */
  const retryPendingCapture = useCallback(
    (captureId: string) => {
      persistSnapshot(retryPendingCaptureSnapshot(snapshotRef.current, captureId));
    },
    [persistSnapshot],
  );

  return {
    startNewKachaBatch,
    addPendingCapture,
    removePendingCapture,
    retryPendingCapture,
  };
}
