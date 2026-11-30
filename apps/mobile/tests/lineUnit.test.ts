import { describe, expect, it } from 'vitest';
import { changeLineUnit, unitChipsForItem } from '../src/store/billingLogic';
import type { CartLine } from '../src/types';

const item = {
  baseUnit: 'Kg',
  alternateUnits: [
    {
      unit: 'Bag',
      conversionFactor: 30,
      sellingPrice: 1400,
      aliases: [],
    },
  ],
};

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    lineId: 'l1',
    itemId: 'i1',
    itemName: 'Atta',
    tallyItemName: 'Atta',
    qty: 3,
    unit: 'Kg',
    baseUnit: 'Kg',
    conversionFactor: 1,
    baseQty: 3,
    rate: 50,
    isTaxInclusive: false,
    gstSlab: 5,
    ...overrides,
  } as CartLine;
}

describe('changeLineUnit', () => {
  it('keeps qty and makes total = qty x rate when the unit changes to the base unit', () => {
    const next = changeLineUnit(line({ overrideLineTotal: 140 }), 'kg', item);
    expect(next.qty).toBe(3);
    expect(next.rate).toBe(50);
    expect(next.unit).toBe('Kg');
    expect(next.overrideLineTotal).toBeUndefined();
    expect(next.qty * next.rate).toBe(150);
  });

  it('writes a spoken unit as the canonical spelling without converting qty', () => {
    const next = changeLineUnit(line(), 'कट्टा', { baseUnit: 'Pcs' });
    expect(next.unit).toBe('Bag');
    expect(next.qty).toBe(3);
    expect(next.rate).toBe(50);
  });

  it('keeps an unknown typed unit as typed, flags it for check, and does not convert', () => {
    const next = changeLineUnit(line(), 'Tokri', item);
    expect(next.unit).toBe('Tokri');
    expect(next.qty).toBe(3);
    expect(next.rate).toBe(50);
    expect(next.conversionFactor).toBe(1);
    expect(next.baseQty).toBe(3);
    expect(next.needsCheck).toBe(true);
    expect(next.checkReason).toBe("Unit differs from the item's unit");
  });

  it('uses the alternate unit price and pack conversion when the item has that unit', () => {
    const next = changeLineUnit(line(), 'bori', item);
    expect(next.unit).toBe('Bag');
    expect(next.qty).toBe(3);
    expect(next.rate).toBe(1400);
    expect(next.conversionFactor).toBe(30);
    expect(next.baseQty).toBe(90);
    expect(next.qty * next.rate).toBe(4200);
  });
});

describe('unitChipsForItem', () => {
  it('lists the item units first, then the common units, without duplicates', () => {
    expect(unitChipsForItem(item)).toEqual(['Kg', 'Bag', 'Box', 'Dozen', 'Pcs', 'Pkt', 'Ltr']);
  });

  it('dedupes synonyms of the item units', () => {
    const pcsItem = {
      baseUnit: 'Pcs',
      alternateUnits: [{ unit: 'piece', conversionFactor: 1, sellingPrice: 5, aliases: [] }],
    };
    const chips = unitChipsForItem(pcsItem);
    expect(chips.filter((c) => c === 'Pcs' || c === 'piece' || c === 'pcs')).toHaveLength(1);
    expect(chips[0]).toBe('Pcs');
  });

  it('shows the common units when no item is given', () => {
    expect(unitChipsForItem(undefined)[0]).toBe('Kg');
  });
});
