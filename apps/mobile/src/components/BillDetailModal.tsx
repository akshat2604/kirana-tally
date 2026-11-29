import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatRupees } from '../i18n';
import { dayLabel, timeLabel } from '../store/billHistory';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import { Badge } from '../screens/ui';
import { useBillShare } from './useBillShare';

/** Bottom sheet for one past bill: items, tax and share/print actions. */
export function BillDetailModal({
  invoice,
  onClose,
}: {
  invoice: FinalizedInvoice | null;
  onClose: () => void;
}) {
  const { t, language, shop, unsyncedInvoiceIds } = useKiranStore();
  const { busy, sharePdf, printBill, shareText, a4Label } = useBillShare();
  if (!invoice) return null;

  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const isGst = shop?.gstMode === 'REGULAR';
  const payLabel =
    invoice.paymentMode === 'CASH'
      ? t('payCash')
      : invoice.paymentMode === 'UPI'
        ? t('payUpi')
        : invoice.paymentMode === 'CREDIT'
          ? t('payUdhaar')
          : invoice.paymentMode;

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.handle} />

          <View style={styles.headRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.invoiceNo}>{invoice.invoiceNumber}</Text>
              <Text style={styles.meta}>
                {dayLabel(invoice.invoiceDate, { today: t('todayLabel'), yesterday: t('yesterdayLabel') }, new Date(), locale)}
                {timeLabel(invoice.createdAt, locale) ? ` · ${timeLabel(invoice.createdAt, locale)}` : ''}
              </Text>
            </View>
            <Text style={styles.total}>{formatRupees(invoice.grandTotal)}</Text>
          </View>

          <View style={styles.badges}>
            <Text style={styles.party} numberOfLines={1}>
              👤 {invoice.partyName}
            </Text>
            <Badge label={payLabel} tone={invoice.paymentMode === 'CREDIT' ? 'warning' : 'success'} />
            {invoice.channel === 'WHATSAPP_BOT' ? <Badge label="WhatsApp" tone="whatsapp" /> : null}
            {unsyncedInvoiceIds.has(invoice.clientEventId) ? (
              <Badge label={t('notSyncedBadge')} tone="danger" />
            ) : null}
          </View>

          <ScrollView style={styles.lines} contentContainerStyle={{ gap: 2 }}>
            {invoice.lines.map((line, idx) => (
              <View key={`${line.itemId}_${idx}`} style={styles.lineRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lineName} numberOfLines={1}>
                    {line.itemName}
                  </Text>
                  <Text style={styles.lineMeta}>
                    {line.qty} {line.unit} × {formatRupees(line.rate)}
                    {isGst && line.gstSlab > 0 ? `  ·  GST ${line.gstSlab}%` : ''}
                  </Text>
                </View>
                <Text style={styles.lineTotal}>{formatRupees(line.lineTotal)}</Text>
              </View>
            ))}
          </ScrollView>

          <View style={styles.totals}>
            {isGst ? (
              <>
                <TotalRow label={t('taxableValueLabel')} value={invoice.totalTaxableValue} />
                {invoice.totalIgst > 0 ? (
                  <TotalRow label={t('igstLabel')} value={invoice.totalIgst} />
                ) : (
                  <TotalRow
                    label={`${t('cgstLabel')} + ${t('sgstLabel')}`}
                    value={invoice.totalCgst + invoice.totalSgst}
                  />
                )}
              </>
            ) : null}
            {invoice.roundOff !== 0 ? <TotalRow label={t('roundOffLabel')} value={invoice.roundOff} /> : null}
          </View>

          <View style={styles.actions}>
            <Pressable
              style={[styles.primaryBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={() => void sharePdf(invoice, 'thermal')}
            >
              <Text style={styles.primaryBtnText}>🧾 {t('shareThermalBtn')}</Text>
            </Pressable>
            <View style={styles.actionRow}>
              <Pressable
                style={[styles.outlineBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={() => void printBill(invoice, 'thermal')}
              >
                <Text style={styles.outlineBtnText} numberOfLines={1}>🖨 {t('printBtn')}</Text>
              </Pressable>
              <Pressable
                style={[styles.outlineBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={() => void sharePdf(invoice, 'a4')}
              >
                <Text style={styles.outlineBtnText} numberOfLines={1}>📄 {a4Label}</Text>
              </Pressable>
              <Pressable style={styles.outlineBtn} onPress={() => void shareText(invoice)}>
                <Text style={styles.outlineBtnText} numberOfLines={1}>💬 WhatsApp</Text>
              </Pressable>
            </View>
            <Pressable style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>{t('close')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.totalRow}>
      <Text style={styles.totalLabel}>{label}</Text>
      <Text style={styles.totalValue}>{formatRupees(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    paddingTop: spacing.sm,
    gap: spacing.md,
    maxHeight: '88%',
    ...shadow.sheetTop,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
  },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  invoiceNo: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  meta: { fontSize: 13, color: colors.textMuted },
  total: { fontSize: 24, fontWeight: '900', color: colors.secondaryDark },
  badges: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  party: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, flexShrink: 1 },
  lines: {
    maxHeight: 280,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.borderLight,
  },
  lineRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: spacing.md },
  lineName: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  lineMeta: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
  lineTotal: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  totals: { gap: 4 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLabel: { fontSize: 13, color: colors.textMuted },
  totalValue: { fontSize: 13, color: colors.textSecondary },
  actions: { gap: spacing.sm },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  primaryBtn: {
    backgroundColor: colors.whatsapp,
    borderRadius: radius.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
  },
  primaryBtnText: { color: colors.textOnPrimary, fontSize: 15, fontWeight: '800' },
  outlineBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
  },
  outlineBtnText: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },
  closeBtn: { alignItems: 'center', paddingVertical: spacing.sm },
  closeText: { color: colors.textMuted, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.6 },
});
