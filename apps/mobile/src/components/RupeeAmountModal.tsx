import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { convertRupeeAmountToQty } from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import type { StockItemWithLive } from '../types';
import { DismissKeyboard } from './DismissKeyboard';

interface RupeeAmountModalProps {
  item: StockItemWithLive | null;
  onClose: () => void;
}

const QUICK_RUPEES = [20, 50, 100, 200];

export function RupeeAmountModal({ item, onClose }: RupeeAmountModalProps) {
  const { t, addItemToCart } = useKiranStore();
  const [amountText, setAmountText] = useState('50');

  const parsedAmount = Number(amountText);
  const preview = useMemo(() => {
    if (!item || !Number.isFinite(parsedAmount) || parsedAmount <= 0 || item.sellingPrice <= 0) {
      return null;
    }
    return convertRupeeAmountToQty(parsedAmount, item.sellingPrice, item.baseUnit);
  }, [item, parsedAmount]);

  if (!item) return null;

  const handleConfirm = () => {
    if (!preview) return;
    addItemToCart(item, { rupeeAmount: preview.lineTotal });
    setAmountText('50');
    onClose();
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <DismissKeyboard>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('rupeeModalTitle')}</Text>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={styles.rateText}>
            {t('rupeeRateInfo', { rate: item.sellingPrice, unit: item.baseUnit })}
          </Text>

          <Text style={styles.label}>{t('rupeeAmountLabel')}</Text>
          <TextInput
            style={styles.input}
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            selectTextOnFocus
          />

          <View style={styles.quickRow}>
            {QUICK_RUPEES.map((amt) => (
              <Pressable
                key={amt}
                style={[
                  styles.quickChip,
                  parsedAmount === amt && styles.quickChipActive,
                ]}
                onPress={() => setAmountText(String(amt))}
              >
                <Text
                  style={[
                    styles.quickChipText,
                    parsedAmount === amt && styles.quickChipTextActive,
                  ]}
                >
                  ₹{amt}
                </Text>
              </Pressable>
            ))}
          </View>

          {preview && (
            <View style={styles.previewBox}>
              <Text style={styles.previewText}>
                {t('rupeeCalculatedQty', { qty: preview.qty, unit: preview.unit })}
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>{t('cancel')}</Text>
            </Pressable>
            <Pressable
              style={[styles.confirmBtn, !preview && styles.disabledBtn]}
              disabled={!preview}
              onPress={handleConfirm}
            >
              <Text style={styles.confirmText}>
                {preview
                  ? t('rupeeAddBtn', {
                      amount: preview.lineTotal,
                      qty: preview.qty,
                      unit: preview.unit,
                    })
                  : t('add')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
      </DismissKeyboard>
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
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  itemName: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  rateText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  input: {
    borderWidth: 2,
    borderColor: colors.primary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 22,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  quickRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  quickChip: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  quickChipActive: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
  },
  quickChipText: {
    fontWeight: '700',
    color: colors.textSecondary,
  },
  quickChipTextActive: {
    color: colors.primaryDark,
  },
  previewBox: {
    backgroundColor: colors.secondaryLight,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
  },
  previewText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.secondaryDark,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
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
  confirmBtn: {
    flex: 2,
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  disabledBtn: {
    opacity: 0.45,
  },
  confirmText: {
    fontWeight: '800',
    color: colors.textOnPrimary,
  },
});
