import { useState } from 'react';
import { Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatWhatsAppBillText } from '../store/billingLogic';
import { useKiranStore } from '../store/useKiranStore';

/**
 * Share a finalized bill as a thermal/A4 PDF (server) or as WhatsApp text (always works,
 * including the offline demo shop). Used by the post-bill sheet and Past Bills.
 */
export function useBillShare() {
  const { shop, language, getInvoicePdfUrl, getAuthHeaders, showToast, t } = useKiranStore();
  const [busy, setBusy] = useState(false);

  const shareText = async (invoice: FinalizedInvoice) => {
    if (!shop) return;
    await Share.share({ message: formatWhatsAppBillText(shop, invoice, language) }).catch(() => {});
  };

  const sharePdf = async (invoice: FinalizedInvoice, format: 'thermal' | 'a4') => {
    if (!shop) return;
    setBusy(true);
    try {
      const safeName = invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const pdfUrl = getInvoicePdfUrl(invoice.id, format);

      if (pdfUrl && FileSystem.cacheDirectory) {
        const localUri = `${FileSystem.cacheDirectory}Kiran_${safeName}_${format}.pdf`;
        const download = await FileSystem.downloadAsync(pdfUrl, localUri, {
          headers: getAuthHeaders(),
        });
        if (download.status < 400 && (await Sharing.isAvailableAsync())) {
          await Sharing.shareAsync(download.uri, {
            mimeType: 'application/pdf',
            dialogTitle: `${shop.name} - ${invoice.invoiceNumber}`,
          });
          return;
        }
      }

      // Offline demo / not yet synced: share the bill as a text file or message.
      const summaryText = formatWhatsAppBillText(shop, invoice, language);
      if (FileSystem.cacheDirectory && (await Sharing.isAvailableAsync())) {
        const txtUri = `${FileSystem.cacheDirectory}Kiran_${safeName}_${format}.txt`;
        await FileSystem.writeAsStringAsync(txtUri, summaryText);
        await Sharing.shareAsync(txtUri, {
          mimeType: 'text/plain',
          dialogTitle: `${shop.name} - ${invoice.invoiceNumber}`,
        });
      } else {
        await Share.share({ message: summaryText });
      }
    } catch {
      await shareText(invoice);
      showToast(t('shareWhatsAppTextBtn'));
    } finally {
      setBusy(false);
    }
  };

  const a4Label = shop?.gstMode === 'REGULAR' ? t('shareA4GstBtn') : t('shareBillOfSupplyBtn');

  return { busy, sharePdf, shareText, a4Label };
}
