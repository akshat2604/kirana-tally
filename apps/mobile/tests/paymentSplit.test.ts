import { describe, expect, it } from 'vitest';
import { todaySalesForHero } from '../src/components/bill/heroSummary';
import { todayPaymentSplit } from '../src/components/bill/paymentSplit';

const TODAY = '2026-12-01';

describe('todayPaymentSplit', () => {
  it('splits today into cash (CASH + UPI) and udhaar (CREDIT), counting kacha slips too', () => {
    const invoices = [
      { invoiceDate: TODAY, grandTotal: 1000.1, paymentMode: 'CASH' as const },
      { invoiceDate: TODAY, grandTotal: 200.2, paymentMode: 'UPI' as const },
      { invoiceDate: TODAY, grandTotal: 50, paymentMode: 'CREDIT' as const },
      { invoiceDate: '2026-11-30', grandTotal: 5000, paymentMode: 'CASH' as const },
    ];
    const slips = [
      { date: TODAY, total: 99.7, paymentMode: 'CREDIT' as const },
      { date: TODAY, total: 0.1, paymentMode: 'CASH' as const },
      { date: '2026-11-30', total: 300, paymentMode: 'CREDIT' as const },
    ];
    expect(todayPaymentSplit(invoices, slips, TODAY)).toEqual({ cash: 1200.4, udhaar: 149.7 });
  });

  it('adds up to the same total the hero shows', () => {
    const invoices = [
      { invoiceDate: TODAY, grandTotal: 1000.1, paymentMode: 'CASH' as const },
      { invoiceDate: TODAY, grandTotal: 200.2, paymentMode: 'CREDIT' as const },
    ];
    const split = todayPaymentSplit(invoices, [{ date: TODAY, total: 99.7, paymentMode: 'UPI' as const }], TODAY);
    const hero = todaySalesForHero(invoices, [{ date: TODAY, total: 99.7 }], TODAY);
    expect(Math.round((split.cash + split.udhaar) * 100)).toBe(Math.round(hero.total * 100));
  });

  it('is zero on both sides when nothing was billed today', () => {
    expect(todayPaymentSplit([], undefined, TODAY)).toEqual({ cash: 0, udhaar: 0 });
  });
});
