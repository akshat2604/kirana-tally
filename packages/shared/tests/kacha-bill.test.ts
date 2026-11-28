import { describe, expect, it } from 'vitest';
import { reconcileKachaBillLines } from '../src/kacha-bill.js';
import {
  KachaBillResultSchema,
  type GlobalPriceBenchmark,
  type StockItem,
} from '../src/schemas.js';

const shopCatalog: StockItem[] = [
  {
    id: 'item_mustard_tin',
    shopId: 'shop_1',
    name: 'Mustard Oil Tin 2L',
    tallyName: 'Mustard Oil Tin 2L',
    hsnCode: '1514',
    gstSlab: 5,
    baseUnit: 'Pcs',
    sellingPrice: 400,
    isTaxInclusive: true,
    isQuickItem: true,
    isLooseItem: false,
    priceStats: {
      shopAvgSellingPrice: 390,
      sampleCount: 30,
    },
    aliases: ['sarson tin', 'mustard tin'],
    openingStock: 25,
  },
  {
    id: 'item_parle',
    shopId: 'shop_1',
    name: 'Parle-G 200g',
    tallyName: 'Parle-G 200g',
    hsnCode: '1905',
    gstSlab: 18,
    baseUnit: 'Pcs',
    sellingPrice: 20,
    isTaxInclusive: true,
    isQuickItem: true,
    isLooseItem: false,
    alternateUnits: [
      {
        unit: 'Box',
        tallyUnitName: 'Box',
        conversionFactor: 12,
        sellingPrice: 220,
        aliases: ['peti', 'carton'],
      },
    ],
    aliases: ['parle', 'parle g'],
    openingStock: 200,
  },
  {
    id: 'item_cheeni',
    shopId: 'shop_1',
    name: 'Loose Sugar',
    tallyName: 'Loose Sugar',
    hsnCode: '1701',
    gstSlab: 5,
    baseUnit: 'Kg',
    sellingPrice: 44,
    isTaxInclusive: true,
    isQuickItem: true,
    isLooseItem: true,
    aliases: ['cheeni', 'sugar'],
    openingStock: 100,
  },
  {
    id: 'item_fortune',
    shopId: 'shop_1',
    name: 'Fortune Soyabean Oil 1L',
    tallyName: 'Fortune Oil 1L',
    hsnCode: '1507',
    gstSlab: 5,
    baseUnit: 'Ltr',
    sellingPrice: 145,
    isTaxInclusive: true,
    isQuickItem: true,
    isLooseItem: false,
    aliases: ['fortune tel', 'soya oil'],
    openingStock: 40,
  },
];

const benchmarks: GlobalPriceBenchmark[] = [
  {
    id: 'bench_fortune',
    canonicalKey: 'fortune soyabean oil 1l',
    hsnCode: '1507',
    unit: 'Ltr',
    avgSellingPrice: 145,
    minPrice: 138,
    maxPrice: 155,
    shopCount: 50,
    sampleCount: 1800,
  },
];

describe('Kiran Kacha Bill Reconciliation (reconcileKachaBillLines)', () => {
  it('computes instantGrandTotal immediately for pure price-only rough slips without silently assigning GST items', () => {
    const result = reconcileKachaBillLines(
      [
        { rawText: '50', amount: 50 },
        { rawText: '₹220', amount: 220 },
        { rawText: '1950/-', amount: 1950 },
      ],
      shopCatalog,
      benchmarks,
    );

    // Validated against Zod output schema
    expect(() => KachaBillResultSchema.parse(result)).not.toThrow();

    expect(result.instantGrandTotal).toBe(2220);
    expect(result.lineCount).toBe(3);
    expect(result.priceOnlyCount).toBe(3);
    expect(result.resolvedCount).toBe(0);
    expect(result.isGstReady).toBe(false);

    // Every price-only line stays PRICE_ONLY with no forced matchedItemId
    for (const line of result.lines) {
      expect(line.status).toBe('PRICE_ONLY');
      expect(line.matchedItemId).toBeUndefined();
    }

    // ₹220 surfaces 1-tap hint for 1 Box Parle-G (NOT 11 loose Pcs!)
    const hint220 = result.lines[1].priceHints[0];
    expect(hint220).toMatchObject({
      itemId: 'item_parle',
      qty: 1,
      unit: 'Box',
      baseQty: 12,
      matchQuality: 'EXACT_PACK',
    });

    // ₹1950 surfaces 1-tap hint for 5 Pcs Mustard Oil Tin @ ₹390
    const hint1950 = result.lines[2].priceHints.find(
      (h) => h.itemId === 'item_mustard_tin',
    );
    expect(hint1950).toMatchObject({
      qty: 5,
      unit: 'Pcs',
      effectiveRate: 390,
      matchQuality: 'EXACT_MULTIPLE',
    });
  });

  it('reconciles mixed item+price and price-only slips with phonetic matching, multi-pack, and loose weight', () => {
    const result = reconcileKachaBillLines(
      [
        { rawText: 'forchun tel 290', itemText: 'forchun tel', amount: 290 },
        { rawText: 'parle g 440', itemText: 'parle g', amount: 440 },
        { rawText: 'cheeni 50', itemText: 'cheeni', amount: 50 },
        { rawText: 'mustard tin 1950', itemText: 'mustard tin', amount: 1950 },
        { rawText: '75', amount: 75 }, // price-only rough line
      ],
      shopCatalog,
      benchmarks,
    );

    expect(result.instantGrandTotal).toBe(2805);
    expect(result.resolvedCount).toBe(4);
    expect(result.priceOnlyCount).toBe(1);
    expect(result.isGstReady).toBe(false); // 1 price-only line still pending

    // Line 0: 2 Ltr Fortune Oil @ ₹145
    expect(result.lines[0]).toMatchObject({
      status: 'AUTO_RESOLVED',
      matchedItemId: 'item_fortune',
      qty: 2,
      unit: 'Ltr',
      baseQty: 2,
      effectiveRate: 145,
    });

    // Line 1: 2 Boxes Parle-G (24 Pcs baseQty!) @ ₹220/Box
    expect(result.lines[1]).toMatchObject({
      status: 'AUTO_RESOLVED',
      matchedItemId: 'item_parle',
      qty: 2,
      unit: 'Box',
      baseQty: 24,
      conversionFactor: 12,
      effectiveRate: 220,
    });

    // Line 2: Loose sugar ₹50 -> 1.136 Kg
    expect(result.lines[2]).toMatchObject({
      status: 'AUTO_RESOLVED',
      matchedItemId: 'item_cheeni',
      qty: 1.136,
      unit: 'Kg',
      effectiveRate: 44,
    });

    // Line 3: Mustard Tin ₹1950 -> 5 Pcs @ ₹390 (using shopAvgSellingPrice)
    expect(result.lines[3]).toMatchObject({
      status: 'AUTO_RESOLVED',
      matchedItemId: 'item_mustard_tin',
      qty: 5,
      unit: 'Pcs',
      effectiveRate: 390,
    });

    // Line 4: Price-only line preserved safely
    expect(result.lines[4].status).toBe('PRICE_ONLY');
  });

  it('marks fully resolved slips as isGstReady=true and flags ambiguous/unknown lines safely', () => {
    const cleanSlip = reconcileKachaBillLines(
      [
        { rawText: 'parle g 220', amount: 220 },
        { rawText: 'cheeni 50', amount: 50 },
        { rawText: 'mustard tin 1,950', amount: 1950 },
      ],
      shopCatalog,
    );
    expect(cleanSlip.instantGrandTotal).toBe(2220);
    expect(cleanSlip.isGstReady).toBe(true);
    expect(cleanSlip.resolvedCount).toBe(3);
    expect(cleanSlip.lines[2]).toMatchObject({
      status: 'AUTO_RESOLVED',
      matchedItemId: 'item_mustard_tin',
      qty: 5,
      unit: 'Pcs',
      effectiveRate: 390,
    });

    const ambiguousSlip = reconcileKachaBillLines(
      [
        { itemText: 'mustard tin', amount: 1755 }, // 4.5x -> pricing CLARIFY
        { itemText: 'mystery gadget', amount: 300 }, // UNKNOWN_ITEM
      ],
      shopCatalog,
    );
    expect(ambiguousSlip.instantGrandTotal).toBe(2055);
    expect(ambiguousSlip.isGstReady).toBe(false);
    expect(ambiguousSlip.needsClarificationCount).toBe(1);
    expect(ambiguousSlip.unknownItemCount).toBe(1);
    expect(ambiguousSlip.lines[0].status).toBe('NEEDS_CLARIFICATION');
    expect(ambiguousSlip.lines[0].priceHints.length).toBeGreaterThanOrEqual(2);
    expect(ambiguousSlip.lines[1].status).toBe('UNKNOWN_ITEM');
  });
});
