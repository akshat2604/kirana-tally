import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { DismissKeyboard } from './DismissKeyboard';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatRupees } from '../i18n';
import { todayTotals } from '../store/billingLogic';
import {
  dayLabel,
  filterInvoices,
  groupInvoicesByDay,
  localIsoDate,
  summarizeInvoices,
  timeLabel,
  type BillPaymentFilter,
} from '../store/billHistory';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, spacing } from '../theme/colors';
import { Chip, EmptyState } from '../screens/ui';
import { BillDetailModal } from './BillDetailModal';

export function PastBillsView() {
  const { t, language, invoices, kachaSlips, unsyncedInvoiceIds, refreshInvoices } = useKiranStore();
  const [query, setQuery] = useState('');
  const [payment, setPayment] = useState<BillPaymentFilter>('ALL');
  const [openBill, setOpenBill] = useState<FinalizedInvoice | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';

  useEffect(() => {
    void refreshInvoices();
    // Only on first open; pull-to-refresh handles later updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const today = useMemo(
    () => summarizeInvoices(invoices.filter((i) => i.invoiceDate === localIsoDate(new Date()))),
    [invoices],
  );
  const todayKacha = useMemo(
    () => todayTotals(invoices, kachaSlips, localIsoDate(new Date())),
    [invoices, kachaSlips],
  );
  const sections = useMemo(
    () =>
      groupInvoicesByDay(filterInvoices(invoices, { query, payment })).map((g) => ({
        ...g,
        data: g.invoices,
      })),
    [invoices, query, payment],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshInvoices();
    setRefreshing(false);
  };

  const payLabel = (mode: string) =>
    mode === 'CASH' ? t('payCash') : mode === 'UPI' ? t('payUpi') : mode === 'CREDIT' ? t('payUdhaar') : mode;

  const filters: Array<[BillPaymentFilter, string]> = [
    ['ALL', t('filterAll')],
    ['CASH', t('payCash')],
    ['UPI', t('payUpi')],
    ['CREDIT', t('payUdhaar')],
  ];

  const header = (
    <View style={{ gap: spacing.md, paddingBottom: spacing.sm }}>
      <Text style={styles.todayLine}>
        {t('todayPakkaKachaLine', {
          pakka: formatRupees(todayKacha.pakka),
          kacha: formatRupees(todayKacha.kacha),
        })}
      </Text>
      <View style={styles.summary}>
        <View style={styles.summaryTop}>
          <View>
            <Text style={styles.summaryLabel}>{t('todaySalesLabel')}</Text>
            <Text style={styles.summaryTotal}>{formatRupees(today.total)}</Text>
          </View>
          <Text style={styles.summaryCount}>{t('billsCount', { count: String(today.count) })}</Text>
        </View>
        <View style={styles.splitRow}>
          <Split label={t('payCash')} value={today.cash} />
          <Split label={t('payUpi')} value={today.upi} />
          <Split label={t('payUdhaar')} value={today.udhaar} warn />
        </View>
      </View>

      <TextInput
        style={styles.search}
        placeholder={`🔍  ${t('pastBillsSearch')}`}
        placeholderTextColor={colors.textMuted}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
      />
      <View style={styles.filters}>
        {filters.map(([key, label]) => (
          <Chip key={key} label={label} active={payment === key} onPress={() => setPayment(key)} />
        ))}
      </View>
    </View>
  );

  return (
    <>
      <DismissKeyboard>
      <SectionList keyboardDismissMode="on-drag"
        sections={sections}
        keyExtractor={(inv) => inv.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={header}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
        ListEmptyComponent={
          invoices.length === 0 ? (
            <EmptyState title={t('pastBillsEmptyTitle')} hint={t('pastBillsEmptyHint')} />
          ) : (
            <EmptyState title={t('pastBillsNoMatch')} />
          )
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.dayHeader}>
            <Text style={styles.dayLabel}>
              {dayLabel(section.date, { today: t('todayLabel'), yesterday: t('yesterdayLabel') }, new Date(), locale)}
            </Text>
            <Text style={styles.dayTotal}>{formatRupees(section.total)}</Text>
          </View>
        )}
        renderItem={({ item: inv, index, section }) => {
          const first = index === 0;
          const last = index === section.data.length - 1;
          const unsynced = unsyncedInvoiceIds.has(inv.clientEventId);
          return (
            <Pressable
              onPress={() => setOpenBill(inv)}
              style={({ pressed }) => [
                styles.row,
                first && styles.rowFirst,
                last && styles.rowLast,
                !last && styles.rowDivider,
                pressed && { backgroundColor: colors.surfaceMuted },
              ]}
            >
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.rowTop}>
                  <Text style={styles.party} numberOfLines={1}>
                    {inv.partyName}
                  </Text>
                  <Text style={styles.amount}>{formatRupees(inv.grandTotal)}</Text>
                </View>
                <View style={styles.rowTop}>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {inv.invoiceNumber}
                    {timeLabel(inv.createdAt, locale) ? ` · ${timeLabel(inv.createdAt, locale)}` : ''}
                    {` · ${t('itemsCount', { count: String(inv.lines.length) })}`}
                  </Text>
                  <View style={styles.tags}>
                    {unsynced ? <Text style={[styles.tag, styles.tagDanger]}>{t('notSyncedBadge')}</Text> : null}
                    {inv.channel === 'WHATSAPP_BOT' ? <Text style={[styles.tag, styles.tagWa]}>WA</Text> : null}
                    <Text style={[styles.tag, inv.paymentMode === 'CREDIT' ? styles.tagWarn : styles.tagOk]}>
                      {payLabel(inv.paymentMode)}
                    </Text>
                  </View>
                </View>
              </View>
            </Pressable>
          );
        }}
      />
      </DismissKeyboard>
      <BillDetailModal invoice={openBill} onClose={() => setOpenBill(null)} />
    </>
  );
}

function Split({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <View style={styles.split}>
      <Text style={styles.splitLabel}>{label}</Text>
      <Text style={[styles.splitValue, warn && value > 0 && { color: colors.warning }]}>
        {formatRupees(value)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  todayLine: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  summary: {
    backgroundColor: colors.secondaryDark,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  summaryTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  summaryLabel: { color: colors.secondaryLight, fontSize: 13, fontWeight: '600' },
  summaryTotal: { color: colors.textOnPrimary, fontSize: 28, fontWeight: '900' },
  summaryCount: { color: colors.secondaryLight, fontSize: 14, fontWeight: '700' },
  splitRow: { flexDirection: 'row', gap: spacing.sm },
  split: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  splitLabel: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  splitValue: { fontSize: 15, color: colors.textPrimary, fontWeight: '800' },
  search: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  filters: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  dayLabel: { fontSize: 13, fontWeight: '800', color: colors.textSecondary, textTransform: 'uppercase' },
  dayTotal: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
  row: {
    backgroundColor: colors.surface,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.borderLight,
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    overflow: 'hidden',
  },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    overflow: 'hidden',
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  party: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  amount: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  rowMeta: { flex: 1, fontSize: 12, color: colors.textMuted },
  tags: { flexDirection: 'row', gap: 4 },
  tag: {
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  tagOk: { backgroundColor: colors.secondaryLight, color: colors.secondaryDark },
  tagWarn: { backgroundColor: colors.warningLight, color: colors.warning },
  tagDanger: { backgroundColor: colors.dangerLight, color: colors.danger },
  tagWa: { backgroundColor: colors.whatsappLight, color: colors.whatsapp },
});
