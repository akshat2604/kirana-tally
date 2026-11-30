import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, wallet } from '../../theme';
import { StatusPill } from '../StatusPill';

interface BillHeroProps {
  total: number;
  count: number;
  cash: number;
  udhaar: number;
  onPastBills: () => void;
}

/** Black hero card (BillV2): today's sales with mint Cash and pink Udhaar pills, and a Past bills link. */
export function BillHero({ total, count, cash, udhaar, onPastBills }: BillHeroProps) {
  const { t } = useKiranStore();
  return (
    <View style={styles.hero}>
      <View style={styles.left}>
        <Text style={styles.label}>{`${t('todaySalesLabel')} · ${t('heroBillsCount', { count: String(count) })}`}</Text>
        <Text style={styles.amount}>{formatRupees(total)}</Text>
        <Pressable onPress={onPastBills} accessibilityRole="button" style={styles.pastLink}>
          <Text style={styles.pastLinkText}>{`${t('billTabPast')} ›`}</Text>
        </Pressable>
      </View>
      <View style={styles.pills}>
        <StatusPill kind="paid" label={t('heroCashPill', { amount: formatRupees(cash) })} />
        <StatusPill kind="udhaar" label={t('heroUdhaarPill', { amount: formatRupees(udhaar) })} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    backgroundColor: wallet.hero,
    borderRadius: 28,
    paddingVertical: 16,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  left: { flex: 1, gap: 2 },
  label: { fontSize: 12, fontFamily: fontFamily.regular, color: wallet.heroLabel },
  amount: {
    fontSize: 28,
    fontFamily: fontFamily.semibold,
    color: wallet.money,
    fontVariant: ['tabular-nums'],
  },
  pastLink: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  pastLinkText: { fontSize: 12, fontFamily: fontFamily.medium, color: wallet.heroLink },
  pills: { alignItems: 'flex-end', gap: 6 },
});
