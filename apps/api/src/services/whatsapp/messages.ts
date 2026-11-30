import { round2, type InvoiceLineInput } from '@kirana/shared';
import type { DraftBillRecord } from '../../types.js';
import { formatIndianNumber } from '../pdf.js';

/** Rupee amount in the compact draft message (the rest of the bot uses formatIndianCurrency). */
export function compactRupees(amount: number): string {
  return `₹${formatIndianNumber(amount, 2)}`;
}

export function compactPaymentLabel(mode: DraftBillRecord['paymentMode']): string {
  switch (mode) {
    case 'CASH':
      return 'Cash';
    case 'UPI':
      return 'UPI';
    case 'CREDIT':
      return 'Udhaar';
    case 'MIXED':
      return 'Mixed';
    default:
      return String(mode);
  }
}

export function lineAmount(l: InvoiceLineInput): number {
  return l.overrideLineTotal ?? round2(l.qty * l.rate);
}
