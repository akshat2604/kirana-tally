import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatRecordingTime } from '../store/billingLogic';
import { useKiranStore } from '../store/useKiranStore';
import { colors, spacing } from '../theme';
import { useVoiceRecorder } from './useVoiceRecorder';

/**
 * Tap to speak: first tap starts recording, second tap stops and sends the recording straight to
 * the server (no pop-up, no Apply step). Taps are ignored while the recording is being sent.
 */
export function VoiceMicButton({ disabled }: { disabled?: boolean }) {
  const { t, applyVoiceOrQuickText, showToast } = useKiranStore();
  const { isRecording, elapsedSec, start, stop } = useVoiceRecorder();
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const blocked = disabled || sending;

  const onPress = async () => {
    if (blocked || sendingRef.current) return;

    if (!isRecording) {
      const result = await start();
      if (result === 'denied') showToast(t('micPermissionDenied'));
      else if (result === 'error') showToast(t('micStartError'));
      return;
    }

    sendingRef.current = true;
    setSending(true);
    try {
      const uri = await stop();
      if (!uri) {
        showToast(t('voiceParsedNothing'));
        return;
      }
      const res = await applyVoiceOrQuickText('', { audioUri: uri });
      if (res.skipped === 'DUPLICATE') return;
      if (res.addedCount === 0 && !res.customerOrPaymentApplied && !res.queuedOffline) {
        showToast(t('voiceParsedNothing'));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const status = sending
    ? t('voiceSending')
    : isRecording
      ? `${t('voiceListening')} ${formatRecordingTime(elapsedSec)}`
      : null;

  return (
    <View style={styles.wrap}>
      {status ? (
        <View style={[styles.banner, sending ? styles.bannerSending : styles.bannerListening]}>
          <Text style={[styles.bannerText, sending && styles.bannerTextSending]}>{status}</Text>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isRecording ? t('voiceTapToSend') : t('voiceTapToSpeak')}
        accessibilityState={{ disabled: blocked, busy: sending }}
        onPress={() => void onPress()}
        disabled={blocked}
        style={({ pressed }) => [
          styles.mic,
          isRecording && styles.micRecording,
          blocked && !isRecording && styles.micBlocked,
          pressed && !blocked && styles.micPressed,
        ]}
      >
        {sending ? (
          <ActivityIndicator size="large" color={colors.textOnPrimary} />
        ) : isRecording ? (
          <View style={styles.stopSquare} />
        ) : (
          <Text style={styles.micIcon}>🎙</Text>
        )}
      </Pressable>
      <Text style={styles.hint}>{isRecording ? t('voiceTapToSend') : t('voiceTapToSpeak')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  banner: {
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs + 2,
  },
  bannerListening: { backgroundColor: colors.dangerLight },
  bannerSending: { backgroundColor: colors.primarySoft },
  bannerText: { fontSize: 16, fontWeight: '800', color: colors.danger },
  bannerTextSending: { color: colors.primaryDark },
  mic: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  micRecording: { backgroundColor: colors.danger },
  micBlocked: { opacity: 0.45 },
  micPressed: { opacity: 0.85 },
  micIcon: { fontSize: 34 },
  stopSquare: {
    width: 26,
    height: 26,
    borderRadius: 4,
    backgroundColor: colors.textOnPrimary,
  },
  hint: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
});
