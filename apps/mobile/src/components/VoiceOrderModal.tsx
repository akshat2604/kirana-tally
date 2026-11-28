import React, { useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Audio } from 'expo-av';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, spacing } from '../theme/colors';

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
  const [isRecording, setIsRecording] = useState(false);
  const [recordedUri, setRecordedUri] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | null>(null);
  const recordingRef = useRef<Audio.Recording | null>(null);

  const toggleRecording = async () => {
    setFeedback(null);
    if (isRecording) {
      try {
        const rec = recordingRef.current;
        if (rec) {
          await rec.stopAndUnloadAsync();
          const uri = rec.getURI() ?? undefined;
          setRecordedUri(uri);
          recordingRef.current = null;
        }
      } catch {
        // Ignore cleanup errors
      }
      setIsRecording(false);
      return;
    }

    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        setFeedback(t('voiceQuickInputPlaceholder'));
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY,
      );
      recordingRef.current = recording;
      setIsRecording(true);
    } catch {
      setIsRecording(false);
      setFeedback(t('voiceQuickInputPlaceholder'));
    }
  };

  const handleApply = async (queueOffline = false) => {
    const clean = spokenText.trim();
    if (!clean && !recordedUri) {
      setFeedback(t('voiceParsedNothing'));
      return;
    }

    const res = await applyVoiceOrQuickText(clean, {
      audioUri: recordedUri,
      queueOffline,
    });

    if (res.addedCount === 0 && !res.queuedOffline && !recordedUri) {
      setFeedback(t('voiceParsedNothing'));
      return;
    }

    setSpokenText('');
    setRecordedUri(undefined);
    setFeedback(null);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('voiceModalTitle')}</Text>
            <Pressable onPress={onClose}>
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
              style={styles.secondaryBtn}
              onPress={() => void handleApply(true)}
            >
              <Text style={styles.secondaryBtnText}>{t('voiceQueueOfflineBtn')}</Text>
            </Pressable>
            <Pressable
              style={styles.primaryBtn}
              onPress={() => void handleApply(false)}
            >
              <Text style={styles.primaryBtnText}>{t('voiceApplyBtn')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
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
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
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
});
