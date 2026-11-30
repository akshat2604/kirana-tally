import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatRupees } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import type { KachaSlip } from '../../types';
import { fontFamily, radius, wallet } from '../../theme';
import { StatusPill } from '../StatusPill';
import { TotalsCard } from './TotalsCard';
import { billSourceKey, billStatusPills, initialsOf, kachaLineAmount } from './billDetailInfo';

type T = (key: TranslationKey, params?: Record<string, string | number>) => string;

export interface BillDetailViewProps {
  invoice: FinalizedInvoice;
  kachaSlip?: KachaSlip;
  /** Customer's live balance in rupees (> 0 = owes the shop). */
  partyBalance?: number;
  isGst: boolean;
  unsynced: boolean;
  busy: boolean;
  /** Date and time text, already localised (e.g. "Today · 4:10 PM"). */
  dateLine: string;
  t: T;
  a4Label: string;
  onClose: () => void;
  onPrint: () => void;
  onSharePdf: () => void;
  onShareA4: () => void;
  onShareText: () => void;
}

/**
 * One finalized bill in the wallet style: header, status pills, customer card, lines with the
 * kacha lines marked, totals, and the print / share bottom bar. Actions come in as callbacks.
 */
export function BillDetailView({
  invoice,
  kachaSlip,
  partyBalance = 0,
  isGst,
  unsynced,
  busy,
  dateLine,
  t,
  a4Label,
  onClose,
  onPrint,
  onSharePdf,
  onShareA4,
  onShareText,
}: BillDetailViewProps) {
  const pills = useMemo(
    () => billStatusPills({ invoice, isGst, unsynced }),
    [invoice, isGst, unsynced],
  );
  const kachaPaise = kachaSlip ? Math.round(kachaSlip.total * 100) : 0;
  const interState = invoice.totalIgst > 0;
  const owes = partyBalance > 0;

  return (
    <View style={styles.page}>
      <View style={styles.headRow}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('close')} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={18} color={wallet.ink} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.invoiceNo} numberOfLines={1}>
            {invoice.invoiceNumber}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {dateLine} · {t(billSourceKey(invoice))}
          </Text>
        </View>
      </View>

      <View style={styles.pillRow}>
        {pills.map((pill, index) => (
          <StatusPill
            key={`${pill.labelKey}-${index}`}
            kind={pill.kind}
            label={t(pill.labelKey, pill.params)}
            size="text"
          />
        ))}
      </View>

      <View style={styles.card}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initialsOf(invoice.partyName)}</Text>
        </View>
        <View style={styles.customerText}>
          <Text style={styles.customerName} numberOfLines={1}>
            {invoice.partyName}
          </Text>
          {owes ? (
            <Text style={styles.meta} numberOfLines={1}>
              {t('billOwesNow', { amount: formatRupees(partyBalance) })}
            </Text>
          ) : null}
        </View>
      </View>

      <ScrollView style={styles.linesScroll} keyboardShouldPersistTaps="handled">
        <View style={styles.card} accessibilityRole="list">
          {invoice.lines.map((line, index) => (
            <LineRow
              key={`${line.itemId}-${index}`}
              name={line.itemName}
              sub={`${line.qty} ${line.unit} × ${formatRupees(line.rate)}${isGst && line.gstSlab > 0 ? ` · ${line.gstSlab}%` : ''}`}
              amount={formatRupees(line.lineTotal)}
              last={!kachaSlip && index === invoice.lines.length - 1}
            />
          ))}
          {kachaSlip?.lines.map((line, index) => (
            <LineRow
              key={`kacha-${line.itemId}-${index}`}
              name={line.itemName}
              sub={`${line.qty} ${line.unit} × ${formatRupees(line.rate)} · ${t('billNotOnGstBill')}`}
              amount={formatRupees(kachaLineAmount(line))}
              muted
              last={index === kachaSlip.lines.length - 1}
            />
          ))}
        </View>

        <TotalsCard lines={invoice.lines} interState={interState} kachaTotalPaise={kachaPaise} />
      </ScrollView>

      <View style={styles.secondaryRow}>
        <Pressable onPress={onShareA4} disabled={busy} accessibilityRole="button">
          <Text style={styles.linkText} numberOfLines={1}>{a4Label}</Text>
        </Pressable>
        <Pressable onPress={onShareText} accessibilityRole="button">
          <Text style={styles.linkText} numberOfLines={1}>{t('billShareTextLink')}</Text>
        </Pressable>
      </View>

      <View style={styles.bottomBar}>
        <Pressable
          onPress={onPrint}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('printBtn')}
          style={[styles.printBtn, busy && styles.disabled]}
        >
          <Ionicons name="print-outline" size={22} color={wallet.ink} />
        </Pressable>
        <Pressable
          onPress={onSharePdf}
          disabled={busy}
          accessibilityRole="button"
          style={[styles.shareBtn, busy && styles.disabled]}
        >
          <Text style={styles.shareText}>{t('billShareWhatsApp')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function LineRow({
  name,
  sub,
  amount,
  muted = false,
  last,
}: {
  name: string;
  sub: string;
  amount: string;
  muted?: boolean;
  last: boolean;
}) {
  return (
    <View style={[styles.lineRow, !last && styles.lineDivider]}>
      <View style={styles.lineText}>
        <Text style={styles.lineName} numberOfLines={1}>{name}</Text>
        <Text style={styles.lineSub} numberOfLines={1}>{sub}</Text>
      </View>
      <Text style={[styles.lineAmount, muted && styles.mutedText]}>{amount}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: wallet.bg, padding: 16, gap: 16 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: wallet.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: { flex: 1 },
  invoiceNo: { fontFamily: fontFamily.semibold, fontSize: 18, color: wallet.ink },
  meta: { fontFamily: fontFamily.regular, fontSize: 12, color: wallet.secondary },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { backgroundColor: wallet.card, borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 8 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fontFamily.semibold, fontSize: 14, color: wallet.money },
  customerText: { flex: 1, gap: 2 },
  customerName: { fontFamily: fontFamily.medium, fontSize: 14, color: wallet.ink },
  linesScroll: { flex: 1 },
  lineRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 12, paddingVertical: 8 },
  lineDivider: { borderBottomWidth: 1, borderBottomColor: wallet.tabBorder },
  lineText: { flex: 1, gap: 2 },
  lineName: { fontFamily: fontFamily.medium, fontSize: 14, color: wallet.ink },
  lineSub: { fontFamily: fontFamily.regular, fontSize: 12, color: wallet.secondary },
  lineAmount: { fontFamily: fontFamily.regular, fontSize: 14, color: wallet.ink, fontVariant: ['tabular-nums'] },
  mutedText: { color: wallet.secondary },
  secondaryRow: { flexDirection: 'row', justifyContent: 'center', gap: 24 },
  linkText: { fontFamily: fontFamily.medium, fontSize: 12, color: wallet.secondary, textDecorationLine: 'underline' },
  bottomBar: { flexDirection: 'row', gap: 12 },
  printBtn: {
    width: 64,
    height: 64,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    backgroundColor: wallet.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtn: {
    flex: 1,
    height: 64,
    borderRadius: 20,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareText: { fontFamily: fontFamily.medium, fontSize: 14, color: wallet.heroText },
  disabled: { opacity: 0.6 },
});
