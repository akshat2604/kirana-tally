import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, spacing, typography, wallet } from '../../theme';
import type { CartLine } from '../../types';
import { billRowAmount, billRowQtyRateText, kachaSummary } from './billRows';

interface KachaSectionProps {
  /** Lines the shop keeps off the GST bill. */
  lines: readonly CartLine[];
  disabled: boolean;
  onOpenLine: (lineId: string) => void;
  onIncludeLine: (lineId: string) => void;
}

/** "Not on bill" section: a collapsed line with count and total, opened to show each line. */
export function KachaSection({ lines, disabled, onOpenLine, onIncludeLine }: KachaSectionProps) {
  const { t, language } = useKiranStore();
  const [open, setOpen] = useState(false);
  const summary = kachaSummary(lines);
  return (
    <>
      <Pressable style={styles.row} onPress={() => setOpen((v) => !v)} accessibilityRole="button">
        <Text style={[styles.small, { flex: 1 }]}>
          {t('kachaCollapsedLine', { count: String(summary.count), amount: formatRupees(summary.total) })}
        </Text>
        <Text style={[styles.chevron, open && styles.chevronOpen]}>›</Text>
      </Pressable>
      {open
        ? lines.map((line) => (
            <Pressable key={line.lineId} onPress={() => onOpenLine(line.lineId)} accessibilityRole="button" style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {line.itemName}
                </Text>
                <Text style={styles.small} numberOfLines={1}>
                  {billRowQtyRateText(line, language)}
                </Text>
              </View>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: false }}
                accessibilityLabel={t('includeInBillBtn')}
                disabled={disabled}
                onPress={() => onIncludeLine(line.lineId)}
                style={styles.includeBtn}
              >
                <Text style={styles.link}>{t('includeInBillBtn')}</Text>
              </Pressable>
              <Text style={styles.amount}>{formatRupees(billRowAmount(line))}</Text>
            </Pressable>
          ))
        : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, paddingVertical: spacing.sm },
  name: { fontSize: typography.text, fontFamily: fontFamily.medium, color: wallet.ink },
  small: { fontSize: typography.small, fontFamily: fontFamily.regular, color: wallet.secondary, flexShrink: 1 },
  link: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: wallet.ink },
  includeBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  amount: {
    minWidth: 72,
    textAlign: 'right',
    fontSize: typography.text,
    fontFamily: fontFamily.semibold,
    color: wallet.ink,
    fontVariant: ['tabular-nums'],
  },
  chevron: { fontSize: typography.body, color: wallet.chevron, width: 16, textAlign: 'center' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
});
