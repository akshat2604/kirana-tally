import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, radius, spacing } from '../../theme';
import { wallet } from '../../theme/colors';
import { StatusPill } from '../StatusPill';
import { walkInAllowed } from '../../store/billingLogic';
import type { BatchRow } from '../../store/kachaBatch';
import { Button } from '../../screens/ui';

/** "2026-10-05" or an ISO time, shown as "05 Oct 2026". */
export function formatBatchDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[Number(match[2]) - 1] ?? match[2];
  return `${match[3]} ${month} ${match[1]}`;
}

/** One slip or dictated bill in the batch: date, customer, total and its status pills. */
export function BatchRowCard({
  row,
  writable,
  onOpen,
  onWalkIn,
}: {
  row: BatchRow;
  writable: boolean;
  onOpen: () => void;
  onWalkIn: () => void;
}) {
  const { t } = useKiranStore();
  const needsCheck = row.status === 'CHECK';
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      style={[styles.card, needsCheck && styles.checkCard]}
    >
      <View style={styles.top}>
        <View style={styles.avatar}>
          <Feather name={row.source === 'VOICE' ? 'mic' : 'camera'} size={18} color={wallet.ink} />
        </View>
        <View style={styles.middle}>
          <Text style={styles.customer} numberOfLines={1}>
            {row.customer || t('kachaBatchNoCustomer')}
          </Text>
          <Text style={styles.date}>{formatBatchDate(row.date)}</Text>
        </View>
        <View style={styles.right}>
          <Text style={styles.total}>{formatRupees(row.totalPaise / 100)}</Text>
          <View style={styles.pills}>
            {row.paymentMode === 'CREDIT' ? (
              <StatusPill kind="udhaar" label={t('kachaBatchUdhaar')} />
            ) : null}
            {row.needsCustomer ? (
              <StatusPill kind="check" label={t('kachaBatchCustomerNeeded')} />
            ) : null}
            {row.status === 'READY' ? <StatusPill kind="paid" label={t('kachaBatchReady')} /> : null}
            {row.status === 'CHECK' ? (
              <StatusPill kind="check" label={t('kachaBatchToCheck', { count: row.checks })} />
            ) : null}
            {row.status === 'DONE' ? (
              <StatusPill kind="tally" label={t('kachaBatchTallyNumber', { number: row.tallyNumber ?? '' })} />
            ) : null}
          </View>
        </View>
      </View>
      {row.needsCustomer && walkInAllowed(row.paymentMode) ? (
        <Button
          small
          variant="outline"
          label={t('customerChoiceWalkIn')}
          disabled={!writable}
          onPress={onWalkIn}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: wallet.card,
    borderRadius: radius.lg,
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  checkCard: { backgroundColor: wallet.check },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F3EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: { flex: 1, gap: 2 },
  customer: { color: wallet.ink, fontSize: 14, fontFamily: fontFamily.medium },
  date: { color: wallet.secondary, fontSize: 12, fontFamily: fontFamily.regular },
  right: { alignItems: 'flex-end', gap: 4 },
  total: {
    color: wallet.ink,
    fontSize: 14,
    fontFamily: fontFamily.semibold,
    fontVariant: ['tabular-nums'],
  },
  pills: { alignItems: 'flex-end', gap: 4 },
});
