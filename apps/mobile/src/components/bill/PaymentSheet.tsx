import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PaymentMode } from '@kirana/shared';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { colors, radius, spacing, typography } from '../../theme';
import { Button } from '../../screens/ui';

interface PaymentSheetProps {
  visible: boolean;
  mode: PaymentMode;
  total: number;
  onSelect: (mode: PaymentMode) => void;
  onConfirm: () => void;
  onClose: () => void;
  confirmDisabled: boolean;
  showUdhaarWarning: boolean;
  confirmLoading?: boolean;
  /** Optional tax details and kacha controls, rendered by the Bill screen. */
  extra?: React.ReactNode;
}

/** "पैसे कैसे?" bottom sheet: pick Cash / UPI / Udhaar, then confirm to make the bill. */
export function PaymentSheet({
  visible,
  mode,
  total,
  onSelect,
  onConfirm,
  onClose,
  confirmDisabled,
  showUdhaarWarning,
  confirmLoading,
  extra,
}: PaymentSheetProps) {
  const { t, isWritable } = useKiranStore();
  const options: Array<[PaymentMode, string]> = [
    ['CASH', t('payCash')],
    ['UPI', t('payUpi')],
    ['CREDIT', t('payUdhaar')],
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <Text style={styles.title}>{t('billPayTitle')}</Text>
          <View style={styles.options}>
            {options.map(([key, label]) => {
              const active = key === mode;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelect(key)}
                  style={[styles.option, active && styles.optionActive]}
                >
                  <Text style={[styles.optionText, active && styles.optionTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          {showUdhaarWarning ? <Text style={styles.warn}>{t('selectCustomerForUdhaar')}</Text> : null}
          {extra}
          <View style={styles.footer}>
            <View style={{ flex: 1 }}>
              <Text style={styles.small}>{t('grandTotalLabel')}</Text>
              <Text style={styles.total}>{formatRupees(total)}</Text>
            </View>
            <Button
              label={`${t('makeBillBtn')} →`}
              onPress={onConfirm}
              loading={confirmLoading}
              disabled={!isWritable || confirmDisabled}
              style={{ minWidth: 150, minHeight: 56 }}
            />
          </View>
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
  options: { gap: spacing.sm },
  option: {
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  optionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  optionTextActive: { color: colors.textOnPrimary },
  warn: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.danger },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: spacing.sm },
  small: { fontSize: typography.small, color: colors.textMuted },
  total: {
    fontSize: typography.total,
    fontWeight: typography.weight.semibold,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textMuted },
});
