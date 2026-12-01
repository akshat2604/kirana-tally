import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice } from '@kirana/shared';
import type { CartLine } from '../src/types';
import { flagUnusualCartPrices, shopPriceHistory } from '../src/store/billing/priceCheck';

function invoice(date: string, rate: number, qty = 1): FinalizedInvoice {
  return {
    voucherType: 'SALES',
    invoiceDate: date,
    lines: [{ itemId: 'sugar', itemName: 'Sugar', qty, rate, baseQty: qty, lineTotal: qty * rate }],
  } as unknown as FinalizedInvoice;
}

function line(rate: number, extra: Partial<CartLine> = {}): CartLine {
  return {
    lineId: 'l1',
    itemId: 'sugar',
    itemName: 'Sugar',
    tallyItemName: 'Sugar',
    qty: 1,
    unit: 'Kg',
    baseUnit: 'Kg',
    conversionFactor: 1,
    baseQty: 1,
    rate,
    isTaxInclusive: true,
    gstSlab: 5,
    onPakkaBill: true,
    ...extra,
  } as CartLine;
}

const now = new Date('2026-12-01T06:00:00Z');
const usual = [44, 44, 45, 43, 44, 46].map((r, i) => invoice(`2026-11-2${i}`, r));

describe('unusual price check on the phone (server rule, drift item 5)', () => {
  it('flags a 10x price typo against the shop history as Check', () => {
    const [flagged] = flagUnusualCartPrices([line(440)], shopPriceHistory(usual, [], now));
    expect(flagged).toMatchObject({ needsCheck: true, verified: false });
    expect(flagged!.checkReason).toMatch(/^Unusual price: ₹440\.00 is far above the usual ₹44\.00/);
  });

  it('lets an ordinary price through', () => {
    const [ok] = flagUnusualCartPrices([line(47)], shopPriceHistory(usual, [], now));
    expect(ok!.needsCheck).toBeUndefined();
  });

  it('needs at least 5 recent prices, and ignores bills older than 90 days', () => {
    expect(flagUnusualCartPrices([line(440)], shopPriceHistory(usual.slice(0, 4), [], now))[0]!.needsCheck).toBeUndefined();
    const old = [44, 44, 45, 43, 44, 46].map((r) => invoice('2026-08-01', r));
    expect(flagUnusualCartPrices([line(440)], shopPriceHistory(old, [], now))[0]!.needsCheck).toBeUndefined();
  });

  it('leaves new items alone', () => {
    expect(flagUnusualCartPrices([line(440, { isNewItem: true })], shopPriceHistory(usual, [], now))[0]!.needsCheck).toBeUndefined();
  });
});
