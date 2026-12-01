import { describe, expect, it } from 'vitest';
import { billDateChoices, resolveBillDate } from '../src/components/bill/billDate';

describe('bill date choices (today or the last 7 days)', () => {
  it('offers today and the 7 days before it, newest first, across a month end', () => {
    expect(billDateChoices('2026-12-02')).toEqual([
      '2026-12-02',
      '2026-12-01',
      '2026-11-30',
      '2026-11-29',
      '2026-11-28',
      '2026-11-27',
      '2026-11-26',
      '2026-11-25',
    ]);
  });

  it('uses an allowed picked date, else today (no future, nothing older than 7 days)', () => {
    expect(resolveBillDate('2026-11-28', '2026-12-02')).toBe('2026-11-28');
    expect(resolveBillDate(undefined, '2026-12-02')).toBe('2026-12-02');
    expect(resolveBillDate('2026-12-03', '2026-12-02')).toBe('2026-12-02');
    expect(resolveBillDate('2026-11-24', '2026-12-02')).toBe('2026-12-02');
  });

  it('crosses the financial year start', () => {
    expect(billDateChoices('2027-04-02').slice(0, 3)).toEqual(['2027-04-02', '2027-04-01', '2027-03-31']);
  });
});
