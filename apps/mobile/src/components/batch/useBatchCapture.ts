import { useEffect, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { useKiranStore } from '../../store/useKiranStore';
import { useVoiceRecorder } from '../useVoiceRecorder';
import { photoTakenAt } from '../../store/photoDate';
import { KiranApiClient } from '../../services/api';
import { audioMimeTypeForUri, imageMimeTypeForUri, readFileBase64 } from '../../services/audioFile';
import { MAX_CAPTURE_TRIES, nextCaptureToSend, type PendingCapture } from '../../store/kachaBatch';

type Session = NonNullable<ReturnType<typeof useKiranStore>['session']>;

/**
 * Sends one queued photo or recording to the server as a draft of this batch.
 * 'nothing' = the server heard no items (silence, a mis-tap) and made no draft.
 */
async function sendCapture(
  session: Session,
  capture: PendingCapture,
): Promise<'sent' | 'nothing' | 'failed'> {
  const base64 = await readFileBase64(capture.uri);
  if (!base64) return 'failed';
  const client = new KiranApiClient({ baseUrl: session.apiBaseUrl, token: session.token });
  const batch = { batchId: capture.batchId, capturedAt: capture.capturedAt };
  try {
    if (capture.kind === 'PHOTO') {
      await client.parseImage(
        session.shopId,
        { imageBase64: base64, mimeType: imageMimeTypeForUri(capture.uri), mode: 'KACHA_BILL' },
        batch,
      );
    } else {
      const res = await client.parseVoice(
        session.shopId,
        { audioBase64: base64, mimeType: audioMimeTypeForUri(capture.uri) },
        { ...batch, asDraft: true },
      );
      if (!res.draft) return 'nothing';
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}

function withoutKey(map: Record<string, number>, key: string): Record<string, number> {
  const next = { ...map };
  delete next[key];
  return next;
}

/**
 * Photo, gallery and voice intake for one batch: queues captures, sends them one at a time
 * (oldest first), and keeps the busy and retry state the batch screen shows.
 */
export function useBatchCapture() {
  const {
    t,
    session,
    kachaBatchId,
    pendingCaptures,
    addPendingCapture,
    removePendingCapture,
    retryPendingCapture,
    isWritable,
    showToast,
    syncNow,
  } = useKiranStore();
  const recorder = useVoiceRecorder();
  const voiceStartedAt = useRef('');
  // One mic action at a time: taps while the mic is starting or stopping are ignored.
  const micBusyRef = useRef(false);
  const [micBusy, setMicBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  // Failed sends this sitting (the stored try count is not changed here).
  const [failures, setFailures] = useState<Record<string, number>>({});
  const [tick, setTick] = useState(0);
  const sendingRef = useRef(false);
  const isDemo = !session || session.isDemoMode;

  const queue = pendingCaptures.filter((c) => c.batchId === kachaBatchId);

  // Sends queued captures one at a time, oldest first. A failed one counts a try; after
  // MAX_CAPTURE_TRIES it waits for the owner's Retry tap.
  useEffect(() => {
    if (sendingRef.current || !session || session.isDemoMode) return;
    const counted = pendingCaptures.map((c) => ({ ...c, tries: c.tries + (failures[c.id] ?? 0) }));
    const next = nextCaptureToSend(counted);
    if (!next) return;
    const capture = pendingCaptures.find((c) => c.id === next.id);
    if (!capture) return;
    sendingRef.current = true;
    void sendCapture(session, capture).then((outcome) => {
      sendingRef.current = false;
      if (outcome !== 'failed') {
        removePendingCapture(capture.id);
        setFailures((f) => withoutKey(f, capture.id));
        if (outcome === 'nothing') showToast(t('voiceNothingHeard'));
        else void syncNow();
      } else {
        setFailures((f) => ({ ...f, [capture.id]: (f[capture.id] ?? 0) + 1 }));
      }
      setTick((n) => n + 1);
    });
  }, [pendingCaptures, failures, tick, session, removePendingCapture, syncNow, showToast, t]);

  const takePhotos = async () => {
    if (!isWritable || isDemo || cameraOpen || recorder.isRecording) return;
    setCameraOpen(true);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        const picked = await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
        if (!picked.canceled && picked.assets[0]) {
          addPendingCapture({ kind: 'PHOTO', uri: picked.assets[0].uri });
        }
        return;
      }
      // The camera stays open: each shot is queued, and it opens again until the owner cancels.
      for (;;) {
        const shot = await ImagePicker.launchCameraAsync({ quality: 0.6 });
        if (shot.canceled || !shot.assets[0]) break;
        addPendingCapture({ kind: 'PHOTO', uri: shot.assets[0].uri });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setCameraOpen(false);
    }
  };

  // Slips already photographed: pick several from the gallery at once. Each keeps the day it was taken.
  const uploadPhotos = async () => {
    if (!isWritable || isDemo || cameraOpen || recorder.isRecording) return;
    setCameraOpen(true);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 30,
        quality: 0.6,
        exif: true,
      });
      if (picked.canceled) return;
      for (const asset of picked.assets) {
        const takenAt = photoTakenAt(asset.exif as Record<string, unknown> | null | undefined);
        addPendingCapture({ kind: 'PHOTO', uri: asset.uri, ...(takenAt ? { capturedAt: takenAt } : {}) });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setCameraOpen(false);
    }
  };

  const onBolo = async () => {
    if (!isWritable || isDemo || cameraOpen || micBusyRef.current) return;
    micBusyRef.current = true;
    setMicBusy(true);
    try {
      if (!recorder.isRecording) {
        voiceStartedAt.current = new Date().toISOString();
        const result = await recorder.start();
        if (result === 'denied') showToast(t('micPermissionDenied'));
        else if (result === 'error') {
          const detail = recorder.lastStartError();
          showToast(detail ? `${t('micStartError')} (${detail})` : t('micStartError'));
        }
        return;
      }
      const uri = await recorder.stop();
      if (uri) {
        addPendingCapture({ kind: 'VOICE', uri, capturedAt: voiceStartedAt.current || undefined });
      }
    } finally {
      micBusyRef.current = false;
      setMicBusy(false);
    }
  };

  const retryCapture = (captureId: string) => {
    setFailures((f) => withoutKey(f, captureId));
    retryPendingCapture(captureId);
    setTick((n) => n + 1);
  };

  /** A capture that has used up its tries waits for the owner's Retry tap. */
  const isFailed = (capture: PendingCapture) =>
    (failures[capture.id] ?? 0) + capture.tries >= MAX_CAPTURE_TRIES;

  return {
    recorder,
    isDemo,
    isWritable,
    micBusy,
    cameraOpen,
    queue,
    isFailed,
    takePhotos,
    uploadPhotos,
    onBolo,
    retryCapture,
  };
}
