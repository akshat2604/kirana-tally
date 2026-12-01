/**
 * Pure rules for starting the microphone. No React Native imports, so tests run in node.
 * The hook (useVoiceRecorder) runs the native steps; this file decides what a failure means.
 */

/** 'busy' = the audio session could not be taken (e.g. a phone or FaceTime call is active). */
export type StartRecordingResult = 'started' | 'denied' | 'busy' | 'error';

export type MicStartFailureKind = 'BUSY' | 'DENIED' | 'OTHER';

export type MicStartStep = 'permission' | 'audio mode' | 'prepare' | 'record';

/** How long to wait before the one automatic retry of a BUSY start (a call that just ended frees the session). */
export const MIC_BUSY_RETRY_DELAY_MS = 600;

const BUSY_PATTERN =
  /session activation failed|configure audio session|interrupted|avaudiosession|another app|in use/i;
const PERMISSION_PATTERN = /permission/i;

export function micStartFailureKind(step: string, message: string): MicStartFailureKind {
  if (BUSY_PATTERN.test(message)) return 'BUSY';
  if (step === 'permission' || PERMISSION_PATTERN.test(message)) return 'DENIED';
  return 'OTHER';
}

/** The translation key to show for a start result, or null when recording started. */
export function micStartResultKey(
  result: StartRecordingResult,
): 'micPermissionDenied' | 'micStartBusy' | 'micStartError' | null {
  switch (result) {
    case 'started':
      return null;
    case 'denied':
      return 'micPermissionDenied';
    case 'busy':
      return 'micStartBusy';
    case 'error':
      return 'micStartError';
  }
}

export type StartAttempt =
  | { ok: true }
  | { ok: false; step: string; message: string };

export interface MicStartOutcome {
  result: StartRecordingResult;
  step?: string;
  message?: string;
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs one start attempt; a BUSY failure is retried once after MIC_BUSY_RETRY_DELAY_MS.
 * Other failures are not retried.
 */
export async function startMicWithBusyRetry(
  attempt: () => Promise<StartAttempt>,
  wait: (ms: number) => Promise<void> = defaultWait,
): Promise<MicStartOutcome> {
  let failure = await attempt();
  if (failure.ok) return { result: 'started' };
  if (micStartFailureKind(failure.step, failure.message) === 'BUSY') {
    await wait(MIC_BUSY_RETRY_DELAY_MS);
    failure = await attempt();
    if (failure.ok) return { result: 'started' };
  }
  const kind = micStartFailureKind(failure.step, failure.message);
  const result: StartRecordingResult =
    kind === 'DENIED' ? 'denied' : kind === 'BUSY' ? 'busy' : 'error';
  return { result, step: failure.step, message: failure.message };
}
