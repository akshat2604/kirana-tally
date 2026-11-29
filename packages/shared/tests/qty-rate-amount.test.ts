import { describe, expect, it } from 'vitest';
import { reconcileQtyRateAmount } from '../src/qty-rate-amount.js';

describe('reconcileQtyRateAmount', () => {
  it('agrees when qty x rate equals the amount', () => {
    expect(reconcileQtyRateAmount({ qty: 2, unitRate: 5000, amount: 10000 })).toEqual({
      qty: 2,
      rate: 5000,
      total: 10000,
    });
  });

  it('derives the rate from amount / qty', () => {
    expect(reconcileQtyRateAmount({ qty: 4, amount: 1000 })).toMatchObject({ qty: 4, rate: 250, total: 1000 });
  });

  it('derives qty from amount / rate, rounded to 3 dp', () => {
    expect(reconcileQtyRateAmount({ unitRate: 3, amount: 10 })).toMatchObject({ qty: 3.333, rate: 3, total: 10 });
  });

  it('derives the total from qty x rate when no amount was said', () => {
    expect(reconcileQtyRateAmount({ qty: 2.5, unitRate: 40 })).toMatchObject({ total: 100 });
  });

  it('flags a mismatch, keeps qty and rate, and totals qty x rate', () => {
    const res = reconcileQtyRateAmount({ qty: 2, unitRate: 50, amount: 500 });
    expect(res).toEqual({
      qty: 2,
      rate: 50,
      total: 100,
      mismatch: 'said ₹500 but 2 × ₹50 = ₹100',
    });
  });

  it('allows a difference within 1% of the amount (or ₹1)', () => {
    expect(reconcileQtyRateAmount({ qty: 3, unitRate: 3333.33, amount: 10000 }).mismatch).toBeUndefined();
    expect(reconcileQtyRateAmount({ qty: 3, unitRate: 30, amount: 100 }).mismatch).toBeDefined();
  });

  it('ignores missing or invalid values', () => {
    expect(reconcileQtyRateAmount({ qty: 0, unitRate: 10, amount: 50 })).toEqual({ qty: 5, rate: 10, total: 50 });
    expect(reconcileQtyRateAmount({})).toEqual({});
  });
});
