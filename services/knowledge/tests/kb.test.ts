import { describe, expect, it } from 'vitest';
import { canonicalPriceKey } from '@kirana/shared';
import {
  buildGlobalKnowledge,
  buildShopKnowledge,
  usualSlab,
  type ItemKnowledge,
  type KbItemInput,
  type KiranSaleLine,
  type TallyVoucherLine,
} from '../src/index.js';

const NOW = new Date('2026-11-29T00:00:00.000Z');
const parle: KbItemInput = { id: 'item-parle', name: 'Parle-G Biscuit 100g', tallyName: 'Parle-G Biscuit 100g', baseUnit: 'Pkt', gstSlab: 5 };
const loose: KbItemInput = { id: 'item-maida', name: 'Maida Loose', tallyName: 'Maida Loose', baseUnit: 'Kg', gstSlab: 0 };

function tally(shopId: string, guid: string, item: string, date: string, qty: number, unit: string, taxablePaise: number, gstSlab?: number): TallyVoucherLine {
  return {
    shopId,
    voucherGuid: guid,
    lineIndex: 0,
    voucherDate: date,
    voucherNumber: `DEMO-${guid}`,
    partyName: 'Walk-in',
    stockItemName: item,
    qty,
    unit,
    taxablePaise,
    ...(gstSlab !== undefined ? { gstSlab } : {}),
  };
}

function kiran(shopId: string, invoiceId: string, item: KbItemInput, ratePaise: number, pakka: boolean, gstSlab = item.gstSlab): KiranSaleLine {
  return {
    shopId,
    invoiceId,
    itemId: item.id,
    itemName: item.name,
    canonicalKey: canonicalPriceKey(item.name, item.baseUnit),
    unit: item.baseUnit,
    ratePaise,
    qtyBase: 1,
    gstSlab,
    pakka,
    observedAt: '2026-11-20T10:00:00.000Z',
  };
}

describe('usualSlab', () => {
  it('takes the mode and reports its share', () => {
    expect(usualSlab([5, 5, 5, 18], 0)).toEqual({ slab: 5, consistency: 0.75 });
  });

  it('breaks ties with the item master slab when it is among the tied slabs', () => {
    expect(usualSlab([5, 18], 18)).toEqual({ slab: 18, consistency: 0.5 });
    expect(usualSlab([5, 18], 12)).toEqual({ slab: 5, consistency: 0.5 });
  });

  it('falls back to the master slab with no sales', () => {
    expect(usualSlab([], 12)).toEqual({ slab: 12 });
  });
});

describe('buildShopKnowledge', () => {
  it('counts Tally bills, median rate (tax-inclusive per unit), GST mode and pakka share', () => {
    const shopId = 'shop-a';
    const lines: TallyVoucherLine[] = [];
    // 6 pakka Tally bills at 5%: taxable 1000 paise for 10 packets -> 100 paise taxable, 105 incl. GST
    for (let i = 0; i < 6; i++) lines.push(tally(shopId, `v${i}`, 'Parle-G Biscuit 100g', `2026-11-${10 + i}`, 10, 'Pkt', 1000, 5));
    const rows = buildShopKnowledge({ shopId, items: [parle], tallyVoucherLines: lines, kiranSaleLines: [], now: NOW });
    expect(rows).toHaveLength(1);
    const row = rows[0] as ItemKnowledge;
    expect(row.itemKey).toBe('item-parle');
    expect(row.tallyBillCount).toBe(6);
    expect(row.kiranBillCount).toBe(0);
    expect(row.usualGstSlab).toBe(5);
    expect(row.gstConsistency).toBe(1);
    expect(row.medianRatePaise).toBe(105); // 1000 taxable + 5% = 1050 paise gross, / 10 packets
    expect(row.onPakkaShare).toBe(1);
    expect(row.confidence).toBe('LOW');
    expect(row.lastSoldAt).toBe('2026-11-15T00:00:00.000Z');
  });

  it('gives no pakka share below 5 sales and uses the item master slab for an unknown slab', () => {
    const shopId = 'shop-a';
    const kiranLines = [kiran(shopId, 'inv-1', loose, 6000, false), kiran(shopId, 'inv-2', loose, 6200, false)];
    const rows = buildShopKnowledge({ shopId, items: [loose], tallyVoucherLines: [], kiranSaleLines: kiranLines, now: NOW });
    expect(rows[0]!.onPakkaShare).toBeUndefined();
    expect(rows[0]!.usualGstSlab).toBe(0);
    expect(rows[0]!.kiranBillCount).toBe(2);
  });

  it('marks a loose item that is only sold as cash kacha as not pakka (share 0)', () => {
    const shopId = 'shop-a';
    const kiranLines = Array.from({ length: 6 }, (_, i) => kiran(shopId, `inv-${i}`, loose, 6000, false));
    const row = buildShopKnowledge({ shopId, items: [loose], tallyVoucherLines: [], kiranSaleLines: kiranLines, now: NOW })[0]!;
    expect(row.onPakkaShare).toBe(0);
  });

  it('merges Tally and Kiran history of the same product into one row, keyed by catalog id', () => {
    const shopId = 'shop-a';
    const tallyLines = [tally(shopId, 'v1', 'Parle-G Biscuit 100g', '2026-11-01', 1, 'Pkt', 1000, 5)];
    const kiranLines = [kiran(shopId, 'inv-9', parle, 1200, true)];
    const rows = buildShopKnowledge({ shopId, items: [parle], tallyVoucherLines: tallyLines, kiranSaleLines: kiranLines, now: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tallyBillCount).toBe(1);
    expect(rows[0]!.kiranBillCount).toBe(1);
  });

  it('keeps items unknown to the catalog under their canonical price key', () => {
    const shopId = 'shop-a';
    const rows = buildShopKnowledge({
      shopId,
      items: [],
      tallyVoucherLines: [tally(shopId, 'v1', 'Mystery Masala 50g', '2026-11-02', 2, 'Pkt', 2000, 12)],
      kiranSaleLines: [],
      now: NOW,
    });
    expect(rows[0]!.itemKey).toBe(rows[0]!.canonicalKey);
    expect(rows[0]!.usualGstSlab).toBe(12);
  });
});

describe('buildGlobalKnowledge', () => {
  function shopRow(shopId: string, rate: number, slab: number, tallyBills = 6): ItemKnowledge {
    return {
      shopId,
      itemKey: 'item-parle',
      canonicalKey: 'parle-g biscuit 100g|pkt',
      itemName: 'Parle-G Biscuit 100g',
      baseUnit: 'Pkt',
      tallyBillCount: tallyBills,
      kiranBillCount: 0,
      medianRatePaise: rate,
      usualGstSlab: slab,
      gstConsistency: 1,
      confidence: 'LOW',
      updatedAt: NOW.toISOString(),
    };
  }

  it('reports nothing below minShops', () => {
    const rows = [shopRow('a', 1000, 5), shopRow('b', 1100, 5)];
    expect(buildGlobalKnowledge(rows, { minShops: 3 })).toEqual([]);
  });

  it('takes the median of shop medians, GST mode across shops, and never exposes shop ids', () => {
    const rows = [shopRow('shop-a', 1000, 5), shopRow('shop-b', 1100, 5), shopRow('shop-c', 1300, 18)];
    const [global] = buildGlobalKnowledge(rows, { minShops: 3, now: NOW });
    expect(global).toBeDefined();
    expect(global!.shopCount).toBe(3);
    expect(global!.medianRatePaise).toBe(1100);
    expect(global!.usualGstSlab).toBe(5);
    expect(global!.gstConsistency).toBeCloseTo(0.67, 2);
    expect(global!.confidence).toBe('MEDIUM');
    expect(JSON.stringify(global)).not.toMatch(/shop-[abc]/);
  });

  it('counts each shop once even if it appears twice', () => {
    const rows = [shopRow('a', 1000, 5), shopRow('a', 1000, 5), shopRow('b', 1000, 5)];
    expect(buildGlobalKnowledge(rows, { minShops: 3 })).toEqual([]);
  });
});
