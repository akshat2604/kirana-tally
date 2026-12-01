import { describe, expect, it } from 'vitest';
import type { CartLine } from '../src/types';
import {
  billRowAmount,
  billRowAwaitingVerify,
  billRowNeedsCheck,
  billRowQtyRateText,
  billRowQtyText,
  billRowUnpriced,
  firstLineNeedingCheck,
  kachaSummary,
} from '../src/components/bill/billRows';

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    lineId: 'l1',
    itemId: 'i1',
    itemName: 'Chini',
    qty: 2,
    unit: 'Kg',
    rate: 44,
    onPakkaBill: true,
    ...overrides,
  } as CartLine;
}

describe('bill row amounts and checks', () => {
  it('amount is qty x rate, or the override total when set', () => {
    expect(billRowAmount(line())).toBe(88);
    expect(billRowAmount(line({ overrideLineTotal: 90 }))).toBe(90);
  });

  it('a zero-priced row is unpriced and needs a check', () => {
    const zero = line({ rate: 0 });
    expect(billRowUnpriced(zero)).toBe(true);
    expect(billRowNeedsCheck(zero)).toBe(true);
    expect(billRowAwaitingVerify(zero)).toBe(false);
  });

  it('an unverified new item or AI guess needs a check; a verified one does not', () => {
    expect(billRowNeedsCheck(line({ isNewItem: true, verified: false }))).toBe(true);
    expect(billRowAwaitingVerify(line({ needsCheck: true }))).toBe(true);
    expect(billRowNeedsCheck(line({ needsCheck: true, verified: true }))).toBe(false);
    expect(billRowNeedsCheck(line())).toBe(false);
  });

  it('firstLineNeedingCheck returns the first blocking line, or undefined', () => {
    const ok = line({ lineId: 'a' });
    const bad = line({ lineId: 'b', needsCheck: true });
    const alsoBad = line({ lineId: 'c', rate: 0 });
    expect(firstLineNeedingCheck([ok, bad, alsoBad])?.lineId).toBe('b');
    expect(firstLineNeedingCheck([ok])).toBeUndefined();
  });
});

describe('billRowQtyRateText', () => {
  it('shows qty x price per unit, so a verified line still shows its price', () => {
    expect(billRowQtyRateText(line({ qty: 2, rate: 44 }), 'en')).toMatch(/^2 .+ × ₹44$/);
    expect(billRowQtyRateText(line({ qty: 1, rate: 12.5, verified: true, needsCheck: true }), 'en')).toMatch(
      /× ₹12\.50$/,
    );
  });

  it('shows only qty when a typed total overrides qty x rate, or there is no price', () => {
    expect(billRowQtyRateText(line({ qty: 3, rate: 10, overrideLineTotal: 25 }), 'en')).toMatch(/^3 [^×]+$/);
    expect(billRowQtyRateText(line({ qty: 3, rate: 0 }), 'en')).toMatch(/^3 [^×]+$/);
  });
});

describe('billRowQtyText', () => {
  it('shows qty and unit, rounded to 3 decimals', () => {
    expect(billRowQtyText(line({ qty: 2 }), 'en')).toMatch(/^2 /);
    expect(billRowQtyText(line({ qty: 1.23456 }), 'en')).toMatch(/^1\.235 /);
  });
});

describe('kachaSummary (collapsed "not on bill" line)', () => {
  it('counts lines and sums their amounts to 2 decimals', () => {
    const lines = [line({ qty: 2, rate: 44.5 }), line({ qty: 1, rate: 30.1, lineId: 'x' })];
    expect(kachaSummary(lines)).toEqual({ count: 2, total: 119.1 });
  });

  it('is empty for no lines', () => {
    expect(kachaSummary([])).toEqual({ count: 0, total: 0 });
  });
});
