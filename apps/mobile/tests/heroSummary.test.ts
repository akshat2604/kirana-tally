import { describe, expect, it } from 'vitest';
import { greetingKeyForHour, initialsFor, todaySalesForHero } from '../src/components/bill/heroSummary';

const TODAY = '2026-12-01';

describe('greetingKeyForHour', () => {
  it('picks the greeting by local hour', () => {
    expect(greetingKeyForHour(0)).toBe('greetingMorning');
    expect(greetingKeyForHour(11)).toBe('greetingMorning');
    expect(greetingKeyForHour(12)).toBe('greetingAfternoon');
    expect(greetingKeyForHour(16)).toBe('greetingAfternoon');
    expect(greetingKeyForHour(17)).toBe('greetingEvening');
    expect(greetingKeyForHour(23)).toBe('greetingEvening');
  });
});

describe('todaySalesForHero', () => {
  it('adds today invoices and kacha slips, counting both as bills', () => {
    const invoices = [
      { invoiceDate: TODAY, grandTotal: 1000.1 },
      { invoiceDate: TODAY, grandTotal: 200.2 },
      { invoiceDate: '2026-11-30', grandTotal: 5000 },
    ];
    const slips = [{ date: TODAY, total: 99.7 }, { date: '2026-11-30', total: 300 }];
    expect(todaySalesForHero(invoices, slips, TODAY)).toEqual({ total: 1300, count: 3 });
  });

  it('is zero when nothing was billed today', () => {
    expect(todaySalesForHero([], undefined, TODAY)).toEqual({ total: 0, count: 0 });
  });
});

describe('initialsFor', () => {
  it('takes up to two initials, upper case', () => {
    expect(initialsFor('bhuta pan merchant')).toBe('BP');
    expect(initialsFor('Ramesh')).toBe('R');
    expect(initialsFor('   ')).toBe('?');
  });
});
