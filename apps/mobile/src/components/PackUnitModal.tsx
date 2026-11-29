import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import type { StockItemWithLive } from '../types';

interface PackUnitModalProps {
  item: StockItemWithLive | null;
  onClose: () => void;
}

export function PackUnitModal({ item, onClose }: PackUnitModalProps) {
  const { t, addItemToCart } = useKiranStore();
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [qty, setQty] = useState(1);

  if (!item) return null;

  const unitOptions = [
    {
      unit: item.baseUnit,
      conversionFactor: 1,
      price: item.sellingPrice,
      subtitle: t('packBaseLabel'),
    },
    ...(item.alternateUnits ?? []).map((alt) => ({
      unit: alt.unit,
      conversionFactor: alt.conversionFactor,
      price: alt.sellingPrice,
      subtitle: t('packAltLabel', {
        factor: alt.conversionFactor,
        baseUnit: item.baseUnit,
      }),
    })),
  ];

  const active =
    unitOptions.find((u) => u.unit === selectedUnit) ?? unitOptions[0];
  const baseQty = Number((qty * active.conversionFactor).toFixed(3));
  const total = Number((qty * active.price).toFixed(2));

  const handleAdd = () => {
    addItemToCart(item, {
      qty,
      unit: active.unit,
      rateOverride: active.price,
    });
    setQty(1);
    setSelectedUnit(null);
    onClose();
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('packModalTitle')}</Text>
          <Text style={styles.itemName}>{item.name}</Text>

          <View style={styles.optionsList}>
            {unitOptions.map((opt) => {
              const isSelected = opt.unit === active.unit;
              return (
                <Pressable
                  key={opt.unit}
                  style={[styles.optionCard, isSelected && styles.optionCardActive]}
                  onPress={() => setSelectedUnit(opt.unit)}
                >
                  <View>
                    <Text style={styles.optionUnit}>
                      1 {opt.unit} — ₹{opt.price}
                    </Text>
                    <Text style={styles.optionSub}>{opt.subtitle}</Text>
                  </View>
                  <Text style={styles.check}>{isSelected ? '●' : '○'}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.qtyRow}>
            <Text style={styles.qtyLabel}>{t('packQtyLabel')}</Text>
            <View style={styles.stepper}>
              <Pressable
                style={styles.stepBtn}
                onPress={() => setQty((prev) => Math.max(1, prev - 1))}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.qtyVal}>{qty}</Text>
              <Pressable
                style={styles.stepBtn}
                onPress={() => setQty((prev) => prev + 1)}
              >
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.summary}>
            <Text style={styles.deductText}>
              {t('baseStockDeductHint', { baseQty, baseUnit: item.baseUnit })}
            </Text>
            <Text style={styles.totalText}>₹{total}</Text>
          </View>

          <View style={styles.actions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>{t('cancel')}</Text>
            </Pressable>
            <Pressable style={styles.confirmBtn} onPress={handleAdd}>
              <Text style={styles.confirmText}>
                {t('add')} ({qty} {active.unit})
              </Text>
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
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.soft,
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  itemName: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  optionsList: {
    gap: spacing.sm,
  },
  optionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  optionCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  optionUnit: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  optionSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  check: {
    fontSize: 18,
    color: colors.primaryDark,
    fontWeight: '800',
  },
  qtyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  qtyLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  qtyVal: {
    fontSize: 18,
    fontWeight: '800',
    minWidth: 28,
    textAlign: 'center',
    color: colors.textPrimary,
  },
  summary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.secondaryLight,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  deductText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.secondaryDark,
  },
  totalText: {
    fontSize: 18,
    fontWeight: '900',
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
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  confirmText: {
    fontWeight: '800',
    color: colors.textOnPrimary,
    fontSize: 15,
  },
});
