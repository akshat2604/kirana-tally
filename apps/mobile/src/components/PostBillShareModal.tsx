import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { formatWhatsAppBillText } from '../store/billingLogic';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, spacing } from '../theme/colors';

export function PostBillShareModal() {
  const {
    shop,
    language,
    lastFinalizedInvoice,
    clearLastFinalizedInvoice,
    getInvoicePdfUrl,
    getAuthHeaders,
    showToast,
    t,
  } = useKiranStore();

  const [busy, setBusy] = useState(false);

  if (!lastFinalizedInvoice || !shop) return null;

  const sharePdf = async (format: 'thermal' | 'a4') => {
    setBusy(true);
    try {
      const safeName = lastFinalizedInvoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const pdfUrl = getInvoicePdfUrl(lastFinalizedInvoice.id, format);

      if (pdfUrl && FileSystem.cacheDirectory) {
        const localUri = `${FileSystem.cacheDirectory}Kiran_${safeName}_${format}.pdf`;
        const download = await FileSystem.downloadAsync(pdfUrl, localUri, {
          headers: getAuthHeaders(),
        });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(download.uri, {
            mimeType: 'application/pdf',
            dialogTitle: `${shop.name} - ${lastFinalizedInvoice.invoiceNumber}`,
          });
          return;
        }
      }

      // Offline Demo Mode fallback: write formatted receipt text file and share via native sheet / WhatsApp
      const summaryText = formatWhatsAppBillText(shop, lastFinalizedInvoice, language);
      if (FileSystem.cacheDirectory && (await Sharing.isAvailableAsync())) {
        const txtUri = `${FileSystem.cacheDirectory}Kiran_${safeName}_${format}.txt`;
        await FileSystem.writeAsStringAsync(txtUri, summaryText);
        await Sharing.shareAsync(txtUri, {
          mimeType: 'text/plain',
          dialogTitle: `${shop.name} - ${lastFinalizedInvoice.invoiceNumber}`,
        });
      } else {
        await Share.share({ message: summaryText });
      }
    } catch {
      const summaryText = formatWhatsAppBillText(shop, lastFinalizedInvoice, language);
      await Share.share({ message: summaryText }).catch(() => {});
      showToast(t('shareWhatsAppTextBtn'));
    } finally {
      setBusy(false);
    }
  };

  const shareWhatsAppText = async () => {
    const summaryText = formatWhatsAppBillText(shop, lastFinalizedInvoice, language);
    await Share.share({ message: summaryText });
  };

  const a4Label =
    shop.gstMode === 'REGULAR' ? t('shareA4GstBtn') : t('shareBillOfSupplyBtn');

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
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: spacing.xl,
    gap: spacing.md,
  },
  checkCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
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
