import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import { useVoiceRecorder } from './useVoiceRecorder';
import { DismissKeyboard } from './DismissKeyboard';

interface VoiceOrderModalProps {
  visible: boolean;
  onClose: () => void;
}

const SAMPLE_VOICE_PHRASES = [
  '50 rs ki cheeni, 2 forchun tel, 1 box lux',
  'adha kilo moong dal, 2 maggi, for Ramesh',
  '1 atta, 1 box lux sabun',
];

export function VoiceOrderModal({ visible, onClose }: VoiceOrderModalProps) {
  const { t, applyVoiceOrQuickText } = useKiranStore();
  const [spokenText, setSpokenText] = useState('');
  const { isRecording, start, stop } = useVoiceRecorder();
  const [recordedUri, setRecordedUri] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | null>(null);
  // Set while an Apply is in flight. The ref stops a second tap before the state re-renders.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const toggleRecording = async () => {
    setFeedback(null);
    if (isRecording) {
      setRecordedUri(await stop());
      return;
    }

    const result = await start();
    if (result !== 'started') {
      setFeedback(result === 'denied' ? t('micPermissionDenied') : t('micStartError'));
    }
  };

  const close = async () => {
    // Closing must not leave the microphone running behind a hidden pane.
    if (isRecording) await stop();
    onClose();
  };
  // A stray tap outside must not throw away a recording in progress or interrupt a send.
  const onTapOutside = () => {
    if (isRecording || busyRef.current) return;
    onClose();
  };

  const handleApply = async (queueOffline = false) => {
    // One Apply at a time: a second tap while the parse runs would send the recording again.
    if (busyRef.current) return;
    const clean = spokenText.trim();
    if (!clean && !recordedUri) {
      setFeedback(t('voiceParsedNothing'));
      return;
    }

    busyRef.current = true;
    setBusy(true);
    let res: Awaited<ReturnType<typeof applyVoiceOrQuickText>>;
    try {
      res = await applyVoiceOrQuickText(clean, {
        audioUri: recordedUri,
        queueOffline,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }

    if (res.skipped === 'DUPLICATE') {
      // This recording was already applied or is being applied: nothing more to add.
      setSpokenText('');
      setRecordedUri(undefined);
      setFeedback(null);
      onClose();
      return;
    }

    if (res.addedCount === 0 && !res.customerOrPaymentApplied && !res.queuedOffline && !recordedUri) {
      setFeedback(t('voiceParsedNothing'));
      return;
    }

    // Cleared only now that the recording was applied (or queued), so it cannot be sent again.
    setSpokenText('');
    setRecordedUri(undefined);
    setFeedback(null);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={() => void close()}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
        {/* Behind the card, so only taps outside the pane reach it. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            Keyboard.dismiss();
            onTapOutside();
          }}
          accessibilityRole="button"
          accessibilityLabel={t('close')}
        />
        <DismissKeyboard style={{ flex: 0 }}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('voiceModalTitle')}</Text>
            <Pressable onPress={() => void close()}>
              <Text style={styles.closeText}>{t('close')}</Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => void toggleRecording()}
            style={[styles.micBtn, isRecording && styles.micBtnRecording]}
          >
            <Text style={styles.micIcon}>{isRecording ? '⏹️' : '🎙️'}</Text>
            <Text style={styles.micLabel}>
              {isRecording ? t('voiceStopRecording') : t('voiceHoldToSpeak')}
            </Text>
          </Pressable>

          {isRecording && (
            <Text style={styles.recordingHint}>{t('voiceRecordingStatus')}</Text>
          )}

          {recordedUri && !isRecording && (
            <Text style={styles.recordedReady}>Audio captured ✓ ({recordedUri.slice(-22)})</Text>
          )}

          <Text style={styles.label}>{t('voiceQuickInputLabel')}</Text>
          <TextInput
            style={styles.input}
            value={spokenText}
            onChangeText={setSpokenText}
            placeholder={t('voiceQuickInputPlaceholder')}
            placeholderTextColor={colors.textMuted}
            multiline
          />

          <View style={styles.chips}>
            {SAMPLE_VOICE_PHRASES.map((phrase) => (
              <Pressable
                key={phrase}
                style={styles.chip}
                onPress={() => setSpokenText(phrase)}
              >
                <Text style={styles.chipText}>{phrase}</Text>
              </Pressable>
            ))}
          </View>

          {feedback && <Text style={styles.errorText}>{feedback}</Text>}

          <View style={styles.btnRow}>
            <Pressable
              style={[styles.secondaryBtn, busy && styles.btnDisabled]}
              disabled={busy}
              onPress={() => void handleApply(true)}
            >
              <Text style={styles.secondaryBtnText}>{t('voiceQueueOfflineBtn')}</Text>
            </Pressable>
            <Pressable
              style={[styles.primaryBtn, busy && styles.btnDisabled]}
              disabled={busy}
              onPress={() => void handleApply(false)}
            >
              {busy ? (
                <View style={styles.busyRow}>
                  <ActivityIndicator color={colors.textOnPrimary} />
                  <Text style={styles.primaryBtnText}>{t('voiceWorking')}</Text>
                </View>
              ) : (
                <Text style={styles.primaryBtnText}>{t('voiceApplyBtn')}</Text>
              )}
            </Pressable>
          </View>
        </View>
        </DismissKeyboard>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.soft,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  closeText: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  micBtn: {
    backgroundColor: colors.primarySoft,
    borderWidth: 2,
    borderColor: colors.primary,
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    gap: spacing.xs,
  },
  micBtnRecording: {
    backgroundColor: colors.dangerLight,
    borderColor: colors.danger,
  },
  micIcon: {
    fontSize: 32,
  },
  micLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  recordingHint: {
    fontSize: 12,
    color: colors.danger,
    textAlign: 'center',
    fontWeight: '600',
  },
  recordedReady: {
    fontSize: 12,
    color: colors.secondary,
    fontWeight: '700',
    textAlign: 'center',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 68,
    color: colors.textPrimary,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  chips: {
    gap: spacing.xs + 2,
  },
  chip: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  chipText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  errorText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  btnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textOnPrimary,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
});
