import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PaymentMode } from '@kirana/shared';
import { useKiranStore } from '../../store/useKiranStore';
import { colors, radius, spacing, typography } from '../../theme';
import { walkInAllowed } from '../../store/billingLogic';

interface CustomerChoiceSheetProps {
  visible: boolean;
  paymentMode: PaymentMode;
  /** Opens the customer picker; the Bill screen continues to the payment sheet after a pick. */
  onChooseCustomer: () => void;
  /** "Cash (walk-in)": the bill has no named customer. */
  onWalkIn: () => void;
  onClose: () => void;
}

/** "यह बिल किसके लिए है?" sheet: shown by Make bill when no customer is picked yet. */
export function CustomerChoiceSheet({
  visible,
  paymentMode,
  onChooseCustomer,
  onWalkIn,
  onClose,
}: CustomerChoiceSheetProps) {
  const { t } = useKiranStore();
  const showWalkIn = walkInAllowed(paymentMode);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <Text style={styles.title}>{t('customerChoiceTitle')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={onChooseCustomer}
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>{t('customerChoiceChoose')}</Text>
          </Pressable>
          {showWalkIn ? (
            <Pressable
              accessibilityRole="button"
              onPress={onWalkIn}
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}
            >
              <Text style={styles.optionText}>{t('customerChoiceWalkIn')}</Text>
            </Pressable>
          ) : (
            <Text style={styles.note}>{t('customerChoiceCreditNote')}</Text>
          )}
          <Pressable onPress={onClose} style={styles.cancel} accessibilityRole="button">
            <Text style={styles.cancelText}>{t('cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(30,42,68,0.35)' },
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: { fontSize: typography.title, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  primary: {
    minHeight: 64,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  primaryText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.textOnPrimary },
  option: {
    minHeight: 64,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  optionText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  note: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.danger },
  pressed: { opacity: 0.85 },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textMuted },
});
