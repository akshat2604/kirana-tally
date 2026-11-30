import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { InvoiceLineInput } from '@kirana/shared';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { fontFamily, typography, wallet } from '../../theme';
import { buildTotalsRows, type TotalsRow } from './totalsRows';

type TotalsLabelFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

interface TotalsCardProps {
  lines: readonly InvoiceLineInput[];
  interState?: boolean;
  kachaTotalPaise?: number;
}

function rowLabel(row: TotalsRow, t: TotalsLabelFn): string {
  const rate = row.rate !== undefined ? String(row.rate) : '';
  switch (row.kind) {
    case 'taxable':
      return t('totalsTaxable');
    case 'cgst':
      return t('totalsCgst', { rate });
    case 'sgst':
      return t('totalsSgst', { rate });
    case 'igst':
      return t('totalsIgst', { rate });
    case 'roundOff':
      return t('totalsRoundOff');
    case 'total':
      return t('totalsTotal');
    case 'kacha':
      return t('totalsKacha');
  }
}

/** Formats paise as rupees; round-off shows its sign ("+₹0.18" / "-₹0.18"). */
function rowAmount(row: TotalsRow): string {
  const abs = formatRupees(Math.abs(row.paise) / 100);
  if (row.kind !== 'roundOff') return abs;
  return row.paise > 0 ? `+${abs}` : row.paise < 0 ? `-${abs}` : abs;
}

/** Bill totals breakdown (BillV2): white card, Taxable, tax rows, Round off, bold Total. */
export function TotalsCard({ lines, interState, kachaTotalPaise }: TotalsCardProps) {
  const { t } = useKiranStore();
  const rows = useMemo(
    () => buildTotalsRows(lines, { interState, kachaTotalPaise }),
    [lines, interState, kachaTotalPaise],
  );

  return (
    <View style={styles.card} accessibilityRole="summary">
      {rows.map((row, index) => {
        const isTotal = row.kind === 'total';
        const isKacha = row.kind === 'kacha';
        const showDivider = isTotal && index > 0;
        return (
          <React.Fragment key={`${row.kind}-${index}`}>
            {showDivider ? <View style={styles.divider} /> : null}
            <View style={styles.row}>
              <Text
                style={[
                  styles.label,
                  isTotal && styles.totalLabel,
                  isKacha && styles.kachaLabel,
                ]}
              >
                {rowLabel(row, t)}
              </Text>
              <Text style={[styles.amount, isTotal && styles.totalAmount, isKacha && styles.kachaLabel]}>
                {rowAmount(row)}
              </Text>
            </View>
          </React.Fragment>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: wallet.card,
    borderRadius: 20,
    padding: 16,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  label: {
    fontFamily: fontFamily.regular,
    fontSize: typography.text,
    color: wallet.secondary,
    flexShrink: 1,
  },
  amount: {
    fontFamily: fontFamily.regular,
    fontSize: typography.text,
    color: wallet.ink,
    fontVariant: ['tabular-nums'],
  },
  divider: {
    height: 1,
    backgroundColor: wallet.tabBorder,
    marginVertical: 4,
  },
  totalLabel: {
    fontFamily: fontFamily.semibold,
    fontSize: typography.body,
    color: wallet.ink,
  },
  totalAmount: {
    fontFamily: fontFamily.semibold,
    fontSize: typography.body,
    color: wallet.ink,
  },
  kachaLabel: {
    color: wallet.inactive,
    fontStyle: 'italic',
  },
});
