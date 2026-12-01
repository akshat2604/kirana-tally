import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { CartLine } from '../../types';
import { billRowAmount, billRowNeedsCheck, billRowQtyRateText, billRowUnpriced } from './billRows';
import { itemCategoryFor } from './itemCategory';

interface BillLineRowProps {
  line: CartLine;
  /** Show "Use as customer" (only while no customer is chosen). */
  canUseAsCustomer: boolean;
  disabled: boolean;
  onOpen: () => void;
  onUseAsCustomer: () => void;
}

/** One line of "This bill": icon, name, qty x rate, heard text, Check pill, amount. */
export function BillLineRow({ line, canUseAsCustomer, disabled, onOpen, onUseAsCustomer }: BillLineRowProps) {
  const { t, language } = useKiranStore();
  const amount = billRowAmount(line);
  const check = billRowNeedsCheck(line);
  const unpriced = billRowUnpriced(line);
  const category = itemCategoryFor(line.itemName);
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" style={[styles.row, check && styles.checkRow]}>
      <View style={[styles.icon, check ? styles.iconCheck : styles.iconPlain]}>
        {check ? (
          <Ionicons name="alert" size={20} color={wallet.checkText} />
        ) : category ? (
          <Text style={styles.emoji}>{category.emoji}</Text>
        ) : (
          <Ionicons name="cube-outline" size={20} color={wallet.card} />
        )}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.nameLine}>
          <Text style={styles.name} numberOfLines={1}>
            {line.itemName}
          </Text>
          {line.gstNeedsPick ? (
            <Text style={styles.pill}>
              {t('newItemBadge')} · {t('gstAskTag')}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.small, check && styles.checkText, unpriced && styles.warnText]} numberOfLines={1}>
          {unpriced ? t('tapToSetPrice') : billRowQtyRateText(line, language)}
        </Text>
        {line.heardText ? (
          <Text style={styles.small} numberOfLines={1}>
            {t('heardLabel', { text: line.heardText })}
          </Text>
        ) : null}
        {line.unreadPhrase && canUseAsCustomer ? (
          <Pressable
            onPress={onUseAsCustomer}
            disabled={disabled}
            accessibilityRole="button"
            style={styles.useBtn}
          >
            <Text style={styles.link}>{t('unreadUseAsCustomer')}</Text>
          </Pressable>
        ) : null}
      </View>
      {check ? <Text style={styles.checkPill}>{t('checkPillLabel')}</Text> : null}
      <Text style={[styles.amount, unpriced && styles.warnText]}>{formatRupees(amount)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.sm,
  },
  checkRow: {
    backgroundColor: wallet.check,
    borderRadius: radius.md,
    marginHorizontal: -spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  iconPlain: { backgroundColor: wallet.hero },
  iconCheck: { backgroundColor: wallet.card, borderWidth: 1, borderStyle: 'dashed', borderColor: '#C9A227' },
  emoji: { fontSize: 20 },
  nameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  name: { fontSize: typography.text, fontFamily: fontFamily.medium, color: wallet.ink, flexShrink: 1 },
  small: { fontSize: typography.small, fontFamily: fontFamily.regular, color: wallet.secondary, flexShrink: 1 },
  warnText: { color: wallet.checkText },
  checkText: { color: wallet.checkText },
  checkPill: {
    fontSize: typography.small,
    fontFamily: fontFamily.semibold,
    color: wallet.checkText,
    backgroundColor: wallet.checkPill,
    borderRadius: 12,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    overflow: 'hidden',
  },
  pill: {
    fontSize: typography.small,
    fontFamily: fontFamily.semibold,
    color: wallet.checkText,
    backgroundColor: wallet.checkPill,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  amount: {
    minWidth: 72,
    textAlign: 'right',
    fontSize: typography.text,
    fontFamily: fontFamily.semibold,
    color: wallet.ink,
    fontVariant: ['tabular-nums'],
  },
  useBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs, alignSelf: 'flex-start' },
  link: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: wallet.ink },
});
