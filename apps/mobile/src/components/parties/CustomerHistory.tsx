import React, { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatRupees } from '../../i18n';
import { dayLabel, sortInvoicesNewestFirst } from '../../store/billHistory';
import { useKiranStore } from '../../store/useKiranStore';
import type { PartyWithLive } from '../../types';
import { fontFamily, spacing, typography, wallet } from '../../theme';
import { EmptyState } from '../../screens/ui';

/** Rows shown on the customer page; older bills are in Past Bills. */
const HISTORY_LIMIT = 50;

/** The customer's past bills (tap to open) and kacha slips (view only). */
export function CustomerHistory({
  party,
  onOpenBill,
}: {
  party: PartyWithLive;
  onOpenBill: (invoice: FinalizedInvoice) => void;
}) {
  const { t, invoices, kachaSlips, language } = useKiranStore();
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const labels = { today: t('todayLabel'), yesterday: t('yesterdayLabel') };

  const bills = useMemo(
    () => sortInvoicesNewestFirst(invoices.filter((i) => i.partyId === party.id)),
    [invoices, party.id],
  );
  const slips = useMemo(
    () =>
      kachaSlips
        .filter((k) => k.partyId === party.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [kachaSlips, party.id],
  );

  return (
    <View style={{ gap: spacing.md }}>
      <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink }}>
        {t('customerPastBills')}
      </Text>
      {bills.length === 0 ? (
        <EmptyState title={t('customerNoPastBills')} />
      ) : (
        bills.slice(0, HISTORY_LIMIT).map((invoice) => (
          <Pressable
            key={invoice.id}
            onPress={() => onOpenBill(invoice)}
            accessibilityRole="button"
            style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>
                {invoice.invoiceNumber}
              </Text>
              <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
                {dayLabel(invoice.invoiceDate, labels, new Date(), locale)}
              </Text>
            </View>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.text, color: wallet.ink }}>
              {formatRupees(invoice.grandTotal)}
            </Text>
          </Pressable>
        ))
      )}

      <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink }}>
        {t('customerKachaSlips')}
      </Text>
      {slips.length === 0 ? (
        <EmptyState title={t('customerNoKachaSlips')} />
      ) : (
        slips.slice(0, HISTORY_LIMIT).map((slip) => (
          <View
            key={slip.id}
            style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm }}
          >
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
              {dayLabel(slip.date, labels, new Date(), locale)} · {t('customerItemsCount', { count: String(slip.lines.length) })}
            </Text>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.text, color: wallet.ink }}>
              {formatRupees(slip.total)}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}
