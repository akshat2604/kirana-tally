import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatRecordingTime } from '../store/billingLogic';
import { useKiranStore } from '../store/useKiranStore';
import type { VoiceNoItemsOutcome } from '../store/voiceNoItemsOutcome';
import { colors, spacing } from '../theme';
import { useVoiceRecorder } from './useVoiceRecorder';

interface NothingUnderstood {
  outcome: VoiceNoItemsOutcome;
  transcript?: string;
}

/**
 * Tap to speak: first tap starts recording, second tap stops and sends the recording straight to
 * the server (no pop-up, no Apply step). Taps are ignored while the recording is being sent.
 * When nothing reaches the cart, a card under the mic explains it and offers Speak again / Dismiss.
 */
export function VoiceMicButton({ disabled }: { disabled?: boolean }) {
  const { t, applyVoiceOrQuickText, showToast } = useKiranStore();
  const { isRecording, elapsedSec, start, stop } = useVoiceRecorder();
  const [sending, setSending] = useState(false);
  const [nothing, setNothing] = useState<NothingUnderstood | null>(null);
  const sendingRef = useRef(false);
  const blocked = disabled || sending;

  const beginRecording = async () => {
    const result = await start();
    if (result === 'denied') showToast(t('micPermissionDenied'));
    else if (result === 'error') showToast(t('micStartError'));
  };

  const onPress = async () => {
    if (blocked || sendingRef.current) return;

    if (!isRecording) {
      setNothing(null);
      await beginRecording();
      return;
    }

    sendingRef.current = true;
    setSending(true);
    try {
      const uri = await stop();
      if (!uri) {
        setNothing({ outcome: 'NOTHING_HEARD' });
        return;
      }
      const res = await applyVoiceOrQuickText('', { audioUri: uri, quietNoItems: true });
      if (res.skipped === 'DUPLICATE') return;
      if (res.outcome) {
        setNothing({ outcome: res.outcome, transcript: res.transcript });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const speakAgain = () => {
    if (blocked || sendingRef.current || isRecording) return;
    setNothing(null);
    void beginRecording();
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

      {nothing && !isRecording && !sending ? (
        <View
          accessibilityRole="alert"
          style={styles.card}
        >
          <Text style={styles.cardTitle}>
            {nothing.outcome === 'NOT_UNDERSTOOD'
              ? t('voiceNotUnderstood')
              : t('voiceNothingHeard')}
          </Text>
          {nothing.transcript ? (
            <Text style={styles.cardTranscript}>&ldquo;{nothing.transcript}&rdquo;</Text>
          ) : null}
          <View style={styles.cardButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('voiceSpeakAgain')}
              onPress={speakAgain}
              style={({ pressed }) => [styles.cardPrimary, pressed && styles.micPressed]}
            >
              <Text style={styles.cardPrimaryText}>{t('voiceSpeakAgain')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('voiceDismiss')}
              onPress={() => setNothing(null)}
              style={({ pressed }) => [styles.cardSecondary, pressed && styles.micPressed]}
            >
              <Text style={styles.cardSecondaryText}>{t('voiceDismiss')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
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
  card: {
    alignSelf: 'stretch',
    marginHorizontal: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: spacing.xs,
    alignItems: 'center',
  },
  cardTitle: { fontSize: 20, fontWeight: '800', color: colors.textPrimary },
  cardTranscript: { fontSize: 16, color: colors.textSecondary, textAlign: 'center' },
  cardButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
    alignSelf: 'stretch',
  },
  cardPrimary: {
    flex: 1,
    minHeight: 52,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPrimaryText: { fontSize: 18, fontWeight: '800', color: colors.textOnPrimary },
  cardSecondary: {
    flex: 1,
    minHeight: 52,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.textSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardSecondaryText: { fontSize: 18, fontWeight: '700', color: colors.textSecondary },
});
