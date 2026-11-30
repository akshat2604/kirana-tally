import React from 'react';
import { Modal } from 'react-native';
import type { FinalizedInvoice } from '@kirana/shared';
import { dayLabel, timeLabel } from '../store/billHistory';
import { useKiranStore } from '../store/useKiranStore';
import { BillDetailView } from './bill/BillDetailView';
import { kachaSlipForInvoice } from './bill/billDetailInfo';
import { useBillShare } from './useBillShare';

/** Full-screen view of one past bill: header, pills, customer, lines, totals and share/print. */
export function BillDetailModal({
  invoice,
  onClose,
}: {
  invoice: FinalizedInvoice | null;
  onClose: () => void;
}) {
  const { t, language, shop, unsyncedInvoiceIds, kachaSlips, parties } = useKiranStore();
  const { busy, sharePdf, printBill, shareText, a4Label } = useBillShare();
  if (!invoice) return null;

  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const time = timeLabel(invoice.createdAt, locale);
  const dateLine = `${dayLabel(invoice.invoiceDate, { today: t('todayLabel'), yesterday: t('yesterdayLabel') }, new Date(), locale)}${time ? ` · ${time}` : ''}`;
  const party = invoice.partyId ? parties.find((p) => p.id === invoice.partyId) : undefined;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet">
      <BillDetailView
        invoice={invoice}
        kachaSlip={kachaSlipForInvoice(invoice, kachaSlips)}
        partyBalance={party?.liveBalance ?? 0}
        isGst={shop?.gstMode === 'REGULAR'}
        unsynced={unsyncedInvoiceIds.has(invoice.clientEventId)}
        busy={busy}
        dateLine={dateLine}
        t={t}
        a4Label={a4Label}
        onClose={onClose}
        onPrint={() => void printBill(invoice, 'thermal')}
        onSharePdf={() => void sharePdf(invoice, 'thermal')}
        onShareA4={() => void sharePdf(invoice, 'a4')}
        onShareText={() => void shareText(invoice)}
      />
    </Modal>
  );
}
