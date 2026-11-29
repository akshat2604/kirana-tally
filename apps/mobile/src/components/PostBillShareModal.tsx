import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import { useBillShare } from './useBillShare';

export function PostBillShareModal() {
  const { shop, lastFinalizedInvoice, clearLastFinalizedInvoice, t } = useKiranStore();
  const { busy, sharePdf: shareInvoicePdf, printBill, shareText, a4Label } = useBillShare();

  if (!lastFinalizedInvoice || !shop) return null;

  const sharePdf = (format: 'thermal' | 'a4') => shareInvoicePdf(lastFinalizedInvoice, format);
  const printThermal = () => printBill(lastFinalizedInvoice, 'thermal');
  const shareWhatsAppText = () => shareText(lastFinalizedInvoice);

  return (
    <Modal
      visible
      animationType="slide"
      transparent
      onRequestClose={clearLastFinalizedInvoice}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.checkCircle}>
            <Text style={styles.checkIcon}>✓</Text>
          </View>
          <Text style={styles.title}>
            {t('shareModalTitle', { invoiceNo: lastFinalizedInvoice.invoiceNumber })}
          </Text>
          <Text style={styles.subtitle}>{t('shareModalSubtitle')}</Text>

          <View style={styles.summaryBox}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{lastFinalizedInvoice.partyName}</Text>
              <Text style={styles.summaryBadge}>{lastFinalizedInvoice.paymentMode}</Text>
            </View>
            <Text style={styles.grandTotal}>
              ₹{lastFinalizedInvoice.grandTotal.toFixed(2)}
            </Text>
            <Text style={styles.taxMeta}>
              {lastFinalizedInvoice.totalIgst > 0
                ? `IGST ₹${lastFinalizedInvoice.totalIgst.toFixed(2)}`
                : `CGST ₹${lastFinalizedInvoice.totalCgst.toFixed(2)} + SGST ₹${lastFinalizedInvoice.totalSgst.toFixed(2)}`}
            </Text>
          </View>

          <Pressable
            style={[styles.whatsappBtn, busy && styles.disabled]}
            disabled={busy}
            onPress={() => void sharePdf('thermal')}
          >
            <Text style={styles.whatsappBtnText}>🧾 {t('shareThermalBtn')}</Text>
          </Pressable>

          <Pressable
            style={[styles.a4Btn, busy && styles.disabled]}
            disabled={busy}
            onPress={() => void sharePdf('a4')}
          >
            <Text style={styles.a4BtnText}>📄 {a4Label}</Text>
          </Pressable>

          <Pressable
            style={[styles.outlineBtn, busy && styles.disabled]}
            disabled={busy}
            onPress={() => void printThermal()}
          >
            <Text style={styles.outlineBtnText}>🖨 {t('printBtn')}</Text>
          </Pressable>

          <Pressable
            style={styles.outlineBtn}
            onPress={() => void shareWhatsAppText()}
          >
            <Text style={styles.outlineBtnText}>💬 {t('shareWhatsAppTextBtn')}</Text>
          </Pressable>

          <Pressable style={styles.doneBtn} onPress={clearLastFinalizedInvoice}>
            <Text style={styles.doneBtnText}>{t('newBillBtn')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadow.sheetTop,
  },
  checkCircle: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.whatsappLight,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  checkIcon: {
    fontSize: 26,
    fontWeight: '900',
    color: colors.whatsapp,
  },
  title: {
    fontSize: 19,
    fontWeight: '900',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  summaryBox: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
    gap: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  summaryLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  summaryBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primaryDark,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  grandTotal: {
    fontSize: 28,
    fontWeight: '900',
    color: colors.secondaryDark,
  },
  taxMeta: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  whatsappBtn: {
    backgroundColor: colors.whatsapp,
    borderRadius: radius.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
  },
  whatsappBtnText: {
    color: colors.textOnPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  a4Btn: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
  },
  a4BtnText: {
    color: colors.textOnPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  outlineBtn: {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  outlineBtnText: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  doneBtn: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  doneBtnText: {
    color: colors.primaryDark,
    fontSize: 15,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.6,
  },
});
