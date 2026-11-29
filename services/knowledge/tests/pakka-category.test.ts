import { describe, expect, it } from 'vitest';
import { buildShopKnowledge, pakkaCategoryFor, type ItemKnowledge, type KbItemInput, type KiranSaleLine } from '../src/index.js';

function row(over: Partial<ItemKnowledge>): ItemKnowledge {
  return {
    shopId: 's',
    itemKey: 'i',
    canonicalKey: 'k',
    itemName: 'Item',
    baseUnit: 'Pkt',
    tallyBillCount: 0,
    kiranBillCount: 0,
    kiranPakkaBillCount: 0,
    confidence: 'LOW',
    updatedAt: '2026-11-29T00:00:00.000Z',
    ...over,
  };
}

describe('pakkaCategoryFor', () => {
  it('is PAKKA when 3 or more bills reached Tally from the Tally pull alone', () => {
    expect(pakkaCategoryFor(row({ tallyBillCount: 3 }))).toBe('PAKKA');
  });

  it('is PAKKA when Kiran pakka invoices and Tally bills together reach 3', () => {
    expect(pakkaCategoryFor(row({ tallyBillCount: 1, kiranBillCount: 2, kiranPakkaBillCount: 2 }))).toBe('PAKKA');
  });

  it('is PAKKA even when many kacha bills are also present (on-Tally count wins)', () => {
    expect(pakkaCategoryFor(row({ tallyBillCount: 3, kiranBillCount: 30, kiranPakkaBillCount: 0 }))).toBe('PAKKA');
  });

  it('is KACHA with 3 or more bills in total and under 20% on Tally', () => {
    // Only kacha Kiran bills: 0 on Tally of 3 total.
    expect(pakkaCategoryFor(row({ kiranBillCount: 3, kiranPakkaBillCount: 0 }))).toBe('KACHA');
    // 1 on Tally of 10 total is 10%, under 20%.
    expect(pakkaCategoryFor(row({ tallyBillCount: 1, kiranBillCount: 9, kiranPakkaBillCount: 0 }))).toBe('KACHA');
  });

  it('is undefined with a single sale (too little evidence)', () => {
    expect(pakkaCategoryFor(row({ kiranBillCount: 1, kiranPakkaBillCount: 0 }))).toBeUndefined();
    expect(pakkaCategoryFor(row({ tallyBillCount: 1 }))).toBeUndefined();
  });

  it('is undefined for a mixed history that is not clearly pakka or kacha', () => {
    // Total 5, on Tally 2 (= 40%): neither PAKKA (needs 3) nor KACHA (needs under 20%).
    expect(pakkaCategoryFor(row({ tallyBillCount: 1, kiranBillCount: 4, kiranPakkaBillCount: 1 }))).toBeUndefined();
  });

  it('is undefined when the row has no Kiran pakka count (never read as zero)', () => {
    expect(pakkaCategoryFor(row({ kiranBillCount: 5, kiranPakkaBillCount: undefined }))).toBeUndefined();
  });
});

describe('buildShopKnowledge sets pakkaCategory and kiranPakkaBillCount', () => {
  const item: KbItemInput = { id: 'poha', name: 'Poha Loose', baseUnit: 'Kg', gstSlab: 0 };
  const sale = (invoiceId: string, pakka: boolean): KiranSaleLine => ({
    shopId: 's',
    invoiceId,
    itemId: 'poha',
    itemName: 'Poha Loose',
    canonicalKey: 'poha|kg',
    unit: 'Kg',
    ratePaise: 5000,
    qtyBase: 1,
    gstSlab: 0,
    pakka,
    observedAt: '2026-11-20T10:00:00.000Z',
  });

  it('counts distinct Kiran invoices with a pakka line and classifies the row', () => {
    const lines = [sale('a', true), sale('b', true), sale('c', true), sale('d', false)];
    const rows = buildShopKnowledge({ shopId: 's', items: [item], tallyVoucherLines: [], kiranSaleLines: lines });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kiranBillCount).toBe(4);
    expect(rows[0]!.kiranPakkaBillCount).toBe(3);
    expect(rows[0]!.pakkaCategory).toBe('PAKKA');
  });

  it('leaves pakkaCategory unset for a single sale', () => {
    const rows = buildShopKnowledge({ shopId: 's', items: [item], tallyVoucherLines: [], kiranSaleLines: [sale('a', false)] });
    expect(rows[0]!.pakkaCategory).toBeUndefined();
    expect(rows[0]!.kiranPakkaBillCount).toBe(0);
  });
});
