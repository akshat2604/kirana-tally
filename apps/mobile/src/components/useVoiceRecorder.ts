import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';

export type StartRecordingResult = 'started' | 'denied' | 'error';

/**
 * Microphone recording shared by the Bill screen's tap-to-speak button and the typed/voice modal.
 * start() asks for permission and begins; stop() ends it and returns the file URI (or undefined).
 */
export function useVoiceRecorder() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const start = useCallback(async (): Promise<StartRecordingResult> => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) return 'denied';
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAtRef.current = Date.now();
      setElapsedSec(0);
      clearTimer();
      timerRef.current = setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 500);
      setIsRecording(true);
      return 'started';
    } catch {
      setIsRecording(false);
      return 'error';
    }
  }, [recorder, clearTimer]);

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

  return { isRecording, elapsedSec, start, stop };
}
