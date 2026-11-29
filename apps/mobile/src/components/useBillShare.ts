import { useState } from 'react';
import { Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import type { FinalizedInvoice } from '@kirana/shared';
import { billHtml, printPageSize, type BillPrintFormat } from '../print/billHtml';
import { formatWhatsAppBillText } from '../store/billingLogic';
import { useKiranStore } from '../store/useKiranStore';

/**
 * Share a finalized bill as a PDF, or print it, rendered on the phone with expo-print.
 * The PDF is built from the invoice already stored on the phone, so it works offline and for
 * counter bills that are not yet synced. If PDF creation fails, WhatsApp text is shared instead.
 */
export function useBillShare() {
  const { shop, language, showToast, t } = useKiranStore();
  const [busy, setBusy] = useState(false);

  const shareText = async (invoice: FinalizedInvoice) => {
    if (!shop) return;
    await Share.share({ message: formatWhatsAppBillText(shop, invoice, language) }).catch(() => {});
  };

  const sharePdf = async (invoice: FinalizedInvoice, format: BillPrintFormat) => {
    if (!shop) return;
    setBusy(true);
    try {
      const html = billHtml(shop, invoice, { format, language });
      const { uri } = await Print.printToFileAsync({ html, ...printPageSize(format) });

      const safeName = invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      let shareUri = uri;
      if (FileSystem.cacheDirectory) {
        const named = `${FileSystem.cacheDirectory}Kiran_${safeName}_${format}.pdf`;
        await FileSystem.deleteAsync(named, { idempotent: true });
        await FileSystem.copyAsync({ from: uri, to: named });
        shareUri = named;
      }

      if (!(await Sharing.isAvailableAsync())) {
        await shareText(invoice);
        return;
      }
      await Sharing.shareAsync(shareUri, {
        mimeType: 'application/pdf',
        UTI: 'com.adobe.pdf',
        dialogTitle: `${shop.name} - ${invoice.invoiceNumber}`,
      });
    } catch {
      showToast(t('printFailedToast'));
      await shareText(invoice);
    } finally {
      setBusy(false);
    }
  };

  /** Opens the system print dialog (Wi-Fi / Bluetooth printers the OS supports). */
  const printBill = async (invoice: FinalizedInvoice, format: BillPrintFormat) => {
    if (!shop) return;
    setBusy(true);
    try {
      const html = billHtml(shop, invoice, { format, language });
      await Print.printAsync({ html, ...printPageSize(format) });
    } catch {
      showToast(t('printFailedToast'));
    } finally {
      setBusy(false);
    }
  };

  const a4Label = shop?.gstMode === 'REGULAR' ? t('shareA4GstBtn') : t('shareBillOfSupplyBtn');

  return { busy, sharePdf, printBill, shareText, a4Label };
}
