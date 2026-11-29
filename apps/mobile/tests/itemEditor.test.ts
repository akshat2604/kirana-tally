import { describe, expect, it } from 'vitest';
import {
  editorGstSuggestion,
  editorPriceSuggestions,
  editorRateFromTotal,
  editorTotalFromRate,
} from '../src/components/bill/billRows';
import { cartLineAmount, setCartLineGst, setCartLineQty, setCartLineTotal } from '../src/store/billingLogic';
import type { CartLine, KnowledgeItemSummary, StockItemWithLive } from '../src/types';

const line = (o: Partial<CartLine> = {}): CartLine =>
  ({
    lineId: 'a', itemId: 'item-1', itemName: 'Cheeni', tallyItemName: 'Cheeni',
    qty: 3, unit: 'Kg', baseUnit: 'Kg', conversionFactor: 1, baseQty: 3,
    rate: 0, isTaxInclusive: true, gstSlab: 5, ...o,
  }) as CartLine;

const knowledge = (o: Partial<KnowledgeItemSummary['recommendation']> = {}): KnowledgeItemSummary[] => [
  {
    itemKey: 'item-1', canonicalKey: 'cheeni', itemName: 'Cheeni', baseUnit: 'Kg', confidence: 'HIGH',
    recommendation: { suggestedRatePaise: 4400, reason: '', source: 'SHOP', confidence: 'HIGH', ...o },
  },
];

describe('price and total fill each other', () => {
  it('total follows price', () => {
    expect(editorTotalFromRate('3', '50')).toBe('150');
    expect(editorTotalFromRate('0.5', '45')).toBe('22.5');
  });
  it('price follows total', () => {
    expect(editorRateFromTotal('3', '150')).toBe('50');
    expect(editorRateFromTotal('3', '100')).toBe('33.33');
  });
  it('clears the other field when the input is empty or zero', () => {
    expect(editorTotalFromRate('3', '')).toBe('');
    expect(editorRateFromTotal('', '100')).toBe('');
  });
  it('keeps the typed total exact', () => {
    const next = setCartLineTotal([line({ rate: 10 })], 'a', 100)[0]!;
    expect(next.rate).toBe(33.33);
    expect(cartLineAmount(next)).toBe(100);
    expect(cartLineAmount(setCartLineQty([next], 'a', 3)[0]!)).toBe(100);
  });
});

describe('price suggestions', () => {
  const item = { id: 'item-1', name: 'Cheeni', sellingPrice: 46, gstSlab: 5 } as StockItemWithLive;
  it('offers the usual price and the shop price', () => {
    expect(editorPriceSuggestions(line(), item, knowledge())).toEqual([
      { kind: 'USUAL', rate: 44 },
      { kind: 'SHOP_PRICE', rate: 46 },
    ]);
  });
  it('scales to the line unit and labels other shops', () => {
    const bag = line({ unit: 'Bag', conversionFactor: 10 });
    expect(editorPriceSuggestions(bag, undefined, knowledge({ source: 'GLOBAL' }))).toEqual([
      { kind: 'OTHER_SHOPS', rate: 440 },
    ]);
  });
  it('falls back to the rate that came with the voice line, and never repeats a price', () => {
    expect(editorPriceSuggestions(line({ suggestedRate: 46 }), item, [])).toEqual([
      { kind: 'USUAL', rate: 46 },
    ]);
  });
  it('suggests nothing when nothing is known', () => {
    expect(editorPriceSuggestions(line(), undefined, [])).toEqual([]);
  });
});

describe('GST in the item editor', () => {
  it('prefers what shops have billed, else the item name', () => {
    expect(editorGstSuggestion(line(), knowledge({ suggestedGstSlab: 5 }))?.gstSlab).toBe(5);
    expect(editorGstSuggestion(line({ itemName: 'Fortune Oil' }), [])?.gstSlab).toBe(5);
    expect(editorGstSuggestion(line({ itemId: 'new_x', itemName: 'Zzqx' }), [])).toBeNull();
  });
  it('changes the slab without marking the line verified', () => {
    const next = setCartLineGst([line({ needsCheck: true })], 'a', 18, '2523')[0]!;
    expect(next).toMatchObject({ gstSlab: 18, hsnCode: '2523', needsCheck: true });
    expect(next.verified).toBeUndefined();
  });
});
