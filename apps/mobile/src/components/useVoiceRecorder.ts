import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import {
  startMicWithBusyRetry,
  type StartAttempt,
  type StartRecordingResult,
} from './micStartFailure';

export type { StartRecordingResult } from './micStartFailure';

/**
 * Microphone recording shared by the Bill screen's tap-to-speak button, the typed/voice modal and
 * the kacha batch Bolo button. start() asks for permission and begins; stop() ends it and returns
 * the file URI (or undefined). A BUSY start (e.g. during a phone call) is retried once by the
 * pure helper in micStartFailure.ts.
 */
export function useVoiceRecorder() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);
  /** Why the last start() failed: the step and the raw native error text. For logs only, never shown on screen. */
  const lastStartErrorRef = useRef<string | undefined>(undefined);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const attemptStart = useCallback(async (): Promise<StartAttempt> => {
    let step = 'permission';
    lastStartErrorRef.current = undefined;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        return { ok: false, step, message: 'Microphone permission not granted' };
      }
      step = 'audio mode';
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      step = 'prepare';
      try {
        await recorder.prepareToRecordAsync();
      } catch (err) {
        // Leave the session clean so the next tap starts fresh. Cleanup errors are ignored.
        try {
          await recorder.stop();
        } catch {
          // ignore
        }
        try {
          await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        } catch {
          // ignore
        }
        throw err;
      }
      step = 'record';
      recorder.record();
      startedAtRef.current = Date.now();
      setElapsedSec(0);
      clearTimer();
      timerRef.current = setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 500);
      setIsRecording(true);
      return { ok: true };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      lastStartErrorRef.current = `${step}: ${detail}`;
      console.warn('[mic] start failed at', step, err);
      return { ok: false, step, message: detail };
    }
  }, [recorder, clearTimer]);

  const start = useCallback(async (): Promise<StartRecordingResult> => {
    const outcome = await startMicWithBusyRetry(attemptStart);
    if (outcome.result !== 'started') setIsRecording(false);
    return outcome.result;
  }, [attemptStart]);

  const stop = useCallback(async (): Promise<string | undefined> => {
    clearTimer();
    let uri: string | undefined;
    try {
      await recorder.stop();
      uri = recorder.uri ?? undefined;
    } catch {
      // Ignore cleanup errors; a missing URI is handled by the caller.
      uri = undefined;
    }
    setIsRecording(false);
    return uri;
  }, [recorder, clearTimer]);

  const lastStartError = useCallback(() => lastStartErrorRef.current, []);

  return { isRecording, elapsedSec, start, stop, lastStartError };
}
