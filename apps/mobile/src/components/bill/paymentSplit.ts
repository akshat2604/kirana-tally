// Pure split of today's sales by payment mode for the Bill hero. No React Native imports, so it runs under vitest.
import type { PaymentMode } from '@kirana/shared';

export interface TodayPaymentSplit {
  /** Paid at the counter: cash plus UPI. */
  cash: number;
  /** Put on udhaar (credit) for a named customer. */
  udhaar: number;
}

interface PaidInvoice {
  invoiceDate: string;
  grandTotal: number;
  paymentMode: PaymentMode;
}

interface PaidSlip {
  date: string;
  total: number;
  paymentMode: PaymentMode;
}

/**
 * Today's pakka invoices and kacha slips split into cash (CASH + UPI) and udhaar (CREDIT).
 * Sums are kept in whole paise so the two parts always add up to today's total.
 */
export function todayPaymentSplit(
  invoices: readonly PaidInvoice[],
  kachaSlips: readonly PaidSlip[] | undefined,
  todayIso: string,
): TodayPaymentSplit {
  let cashPaise = 0;
  let udhaarPaise = 0;
  const add = (mode: PaymentMode, amount: number) => {
    const paise = Math.round(amount * 100);
    if (mode === 'CREDIT') udhaarPaise += paise;
    else cashPaise += paise;
  };
  for (const inv of invoices) if (inv.invoiceDate === todayIso) add(inv.paymentMode, inv.grandTotal);
  for (const slip of kachaSlips ?? []) if (slip.date === todayIso) add(slip.paymentMode, slip.total);
  return { cash: cashPaise / 100, udhaar: udhaarPaise / 100 };
}
