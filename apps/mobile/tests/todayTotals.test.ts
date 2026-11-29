import { describe, expect, it } from 'vitest';
import { formatRecordingTime, todayTotals } from '../src/store/billingLogic';

const TODAY = '2026-11-29';

describe('todayTotals: pakka invoices and kacha slips for one day', () => {
  it('sums only today\'s invoices and slips', () => {
    const invoices = [
      { invoiceDate: TODAY, grandTotal: 500 },
      { invoiceDate: TODAY, grandTotal: 250.5 },
      { invoiceDate: '2026-11-28', grandTotal: 9999 },
    ];
    const slips = [
      { date: TODAY, total: 120 },
      { date: '2026-11-27', total: 7000 },
    ];
    expect(todayTotals(invoices, slips, TODAY)).toEqual({
      pakka: 750.5,
      kacha: 120,
      pakkaCount: 2,
      kachaCount: 1,
    });
  });

  it('returns zeros when there is nothing today', () => {
    expect(todayTotals([{ invoiceDate: '2026-11-28', grandTotal: 100 }], [], TODAY)).toEqual({
      pakka: 0,
      kacha: 0,
      pakkaCount: 0,
      kachaCount: 0,
    });
  });

  it('treats missing kacha slips as none', () => {
    expect(todayTotals([], undefined, TODAY).kacha).toBe(0);
  });

  it('rounds to paise so float noise never shows', () => {
    const invoices = [
      { invoiceDate: TODAY, grandTotal: 0.1 },
      { invoiceDate: TODAY, grandTotal: 0.2 },
    ];
    expect(todayTotals(invoices, [], TODAY).pakka).toBe(0.3);
  });
});

describe('formatRecordingTime', () => {
  it('formats seconds as m:ss for the listening banner', () => {
    expect(formatRecordingTime(0)).toBe('0:00');
    expect(formatRecordingTime(7)).toBe('0:07');
    expect(formatRecordingTime(65)).toBe('1:05');
  });
});
