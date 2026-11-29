import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';

export function ClarificationModal() {
  const {
    activeClarification,
    resolveClarification,
    dismissClarification,
    t,
  } = useKiranStore();

  if (!activeClarification) return null;

  const prompt =
    activeClarification.kind === 'PARTY'
      ? t('clarifyPartyPrompt', { query: activeClarification.spokenQuery })
      : t('clarifyItemPrompt', { query: activeClarification.spokenQuery });

  return (
    <Modal
      visible
      animationType="fade"
      transparent
      onRequestClose={dismissClarification}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.badge}>{t('clarifyModalTitle')}</Text>
          <Text style={styles.prompt}>{prompt}</Text>

          <View style={styles.list}>
            {activeClarification.choices.map((choice) => (
              <Pressable
                key={choice.id}
                style={styles.choiceBtn}
                onPress={() => void resolveClarification(choice.id)}
              >
                <Text style={styles.choiceTitle}>{choice.title}</Text>
                {choice.subtitle ? (
                  <Text style={styles.choiceSub}>{choice.subtitle}</Text>
                ) : null}
              </Pressable>
            ))}
          </View>

          <View style={styles.aliasNoteBox}>
            <Text style={styles.aliasNote}>
              ✨ {t('clarifyAliasNote', { query: activeClarification.spokenQuery })}
            </Text>
          </View>

          <Pressable style={styles.cancelBtn} onPress={dismissClarification}>
            <Text style={styles.cancelText}>{t('cancel')}</Text>
          </Pressable>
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
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.soft,
  },
  badge: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primaryDark,
    textTransform: 'uppercase',
  },
  prompt: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  list: {
    gap: spacing.sm,
  },
  choiceBtn: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  choiceTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  choiceSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  aliasNoteBox: {
    backgroundColor: colors.secondaryLight,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
  },
  aliasNote: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondaryDark,
  },
  cancelBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  cancelText: {
    fontWeight: '700',
    color: colors.textSecondary,
  },
});
