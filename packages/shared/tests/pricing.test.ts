import { describe, expect, it } from 'vitest';
import { calculateGstLine } from '../src/gst.js';
import {
  inferPricingFromSpokenAmount,
  resolveUnitPrice,
  toBaseUnits,
} from '../src/pricing.js';
import {
  AlternateUnitSchema,
  GlobalPriceBenchmarkSchema,
  type GlobalPriceBenchmark,
  type StockItem,
} from '../src/schemas.js';

const itemWithShopAvg: StockItem = {
  id: 'item_a',
  shopId: 'shop_1',
  name: 'Mustard Oil Tin 2L',
  tallyName: 'Mustard Oil Tin 2L',
  hsnCode: '1514',
  gstSlab: 5,
  baseUnit: 'Pcs',
  sellingPrice: 400, // catalog price is 400, but shop avg selling price is 390
  isTaxInclusive: true,
  isQuickItem: true,
  isLooseItem: false,
  priceStats: {
    shopAvgSellingPrice: 390,
    shopLastSellingPrice: 395,
    globalAvgSellingPrice: 385,
    sampleCount: 42,
  },
  aliases: ['mustard tin'],
  openingStock: 30,
};

const itemWithGlobalFallback: StockItem = {
  ...itemWithShopAvg,
  id: 'item_a_new_shop',
  shopId: 'shop_2',
  priceStats: {
    globalAvgSellingPrice: 390,
    sampleCount: 150,
  },
};

const itemWithBoxPack: StockItem = {
  id: 'item_biscuit',
  shopId: 'shop_1',
  name: 'Parle-G 200g',
  tallyName: 'Parle-G 200g',
  hsnCode: '1905',
  gstSlab: 18,
  baseUnit: 'Pcs',
  sellingPrice: 20,
  mrp: 20,
  isTaxInclusive: true,
  isQuickItem: true,
  isLooseItem: false,
  alternateUnits: [
    {
      unit: 'Box',
      tallyUnitName: 'Box',
      conversionFactor: 12,
      sellingPrice: 220,
      mrp: 240,
      barcode: '8901719100012',
      aliases: ['peti', 'carton', 'dabba'],
    },
  ],
  aliases: ['parle g'],
  openingStock: 120,
};

const looseSugar: StockItem = {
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
  aliases: ['cheeni', 'shakkar'],
  openingStock: 200,
};

const looseSugarWithBag: StockItem = {
  ...looseSugar,
  alternateUnits: [
    {
      unit: 'Bag',
      conversionFactor: 5,
      sellingPrice: 210,
      aliases: ['katta', 'thaila'],
    },
  ],
};

describe('Multi-UOM schemas, toBaseUnits, and resolveUnitPrice', () => {
  it('validates AlternateUnit and GlobalPriceBenchmark schemas', () => {
    const alt = AlternateUnitSchema.parse({
      unit: 'Box',
      conversionFactor: 12,
      sellingPrice: 220,
    });
    expect(alt.aliases).toEqual([]);

    const bench = GlobalPriceBenchmarkSchema.parse({
      id: 'bench_1',
      barcode: '8901719100001',
      canonicalKey: 'parle g 200g',
      hsnCode: '1905',
      unit: 'Pcs',
      avgSellingPrice: 19.5,
      minPrice: 18,
      maxPrice: 20,
      shopCount: 35,
      sampleCount: 1200,
    });
    expect(bench.shopCount).toBe(35);
  });

  it('converts alternate packs, aliases, and metric sub-units to base units accurately', () => {
    const boxConv = toBaseUnits(1, 'Box', itemWithBoxPack);
    expect(boxConv).toMatchObject({
      qty: 1,
      unit: 'Box',
      baseQty: 12,
      baseUnit: 'Pcs',
      conversionFactor: 12,
    });

    const aliasConv = toBaseUnits(2, 'peti', itemWithBoxPack);
    expect(aliasConv).toMatchObject({
      qty: 2,
      unit: 'Box',
      baseQty: 24,
      baseUnit: 'Pcs',
      conversionFactor: 12,
    });

    const gramConv = toBaseUnits(500, 'gm', looseSugar);
    expect(gramConv).toMatchObject({
      qty: 500,
      baseQty: 0.5,
      baseUnit: 'Kg',
      conversionFactor: 0.001,
    });

    expect(() => toBaseUnits(1, 'Litre', itemWithBoxPack)).toThrow();
  });

  it('populates baseQty and conversionFactor on GST invoice lines for alternate packs', () => {
    const conv = toBaseUnits(2, 'Box', itemWithBoxPack);
    const line = calculateGstLine(
      {
        itemId: itemWithBoxPack.id,
        itemName: itemWithBoxPack.name,
        qty: conv.qty,
        unit: conv.unit,
        conversionFactor: conv.conversionFactor,
        baseUnit: conv.baseUnit,
        baseQty: conv.baseQty,
        rate: 220,
        isTaxInclusive: true,
        gstSlab: 18,
      },
      { gstMode: 'REGULAR', isInterState: false },
    );

    expect(line.qty).toBe(2);
    expect(line.unit).toBe('Box');
    expect(line.conversionFactor).toBe(12);
    expect(line.baseUnit).toBe('Pcs');
    expect(line.baseQty).toBe(24); // StockLedgerEntry deducts -24 Pcs
    expect(line.lineTotal).toBe(440);
  });

  it('prefers shopAvgSellingPrice, falling back to globalAvgSellingPrice / benchmark / catalog', () => {
    const shopPref = resolveUnitPrice(itemWithShopAvg);
    expect(shopPref.referencePrice).toBe(390);
    expect(shopPref.priceSource).toBe('SHOP_AVG');

    const globalPref = resolveUnitPrice(itemWithGlobalFallback);
    expect(globalPref.referencePrice).toBe(390);
    expect(globalPref.priceSource).toBe('GLOBAL_AVG');

    const benchmark: GlobalPriceBenchmark = {
      id: 'b1',
      canonicalKey: 'mustard oil tin 2l',
      unit: 'Pcs',
      avgSellingPrice: 388,
      minPrice: 375,
      maxPrice: 405,
      shopCount: 18,
      sampleCount: 300,
    };
    const benchPref = resolveUnitPrice(
      { ...itemWithShopAvg, priceStats: undefined },
      undefined,
      benchmark,
    );
    expect(benchPref.referencePrice).toBe(388);
    expect(benchPref.priceSource).toBe('GLOBAL_BENCHMARK');

    const boxPrice = resolveUnitPrice(itemWithBoxPack, 'peti');
    expect(boxPrice.unit).toBe('Box');
    expect(boxPrice.referencePrice).toBe(220);
    expect(boxPrice.conversionFactor).toBe(12);
    expect(boxPrice.priceSource).toBe('ALTERNATE_PACK');
  });
});

describe('inferPricingFromSpokenAmount (all 5 kirana scenarios)', () => {
  it('Scenario 1: infers exact & negotiated integer multiples ("Item A 1950" -> 5 @ 390; "1900" -> 5 @ 380)', () => {
    const exact = inferPricingFromSpokenAmount({
      item: itemWithShopAvg,
      spokenAmount: 1950,
    });
    expect(exact.decision).toBe('AUTO_INFER');
    expect(exact.priceSource).toBe('SHOP_AVG');
    expect(exact.selected).toMatchObject({
      qty: 5,
      unit: 'Pcs',
      baseQty: 5,
      effectiveRate: 390,
      total: 1950,
      kind: 'EXACT_UNIT_MULTIPLE',
    });

    const negotiated = inferPricingFromSpokenAmount({
      item: itemWithGlobalFallback,
      spokenAmount: 1900,
    });
    expect(negotiated.decision).toBe('AUTO_INFER');
    expect(negotiated.priceSource).toBe('GLOBAL_AVG');
    expect(negotiated.selected).toMatchObject({
      qty: 5,
      unit: 'Pcs',
      baseQty: 5,
      effectiveRate: 380,
      total: 1900,
      kind: 'NEGOTIATED_UNIT_MULTIPLE',
    });
  });

  it('Scenario 2: matches alternate pack/box price & multiples (₹220 -> 1 Box, ₹440 -> 2 Boxes, ₹60 -> 3 Pcs)', () => {
    const oneBox = inferPricingFromSpokenAmount({
      item: itemWithBoxPack,
      spokenAmount: 220,
    });
    expect(oneBox.decision).toBe('AUTO_INFER');
    expect(oneBox.selected).toMatchObject({
      qty: 1,
      unit: 'Box',
      baseQty: 12,
      conversionFactor: 12,
      effectiveRate: 220,
      total: 220,
      kind: 'EXACT_PACK_MULTIPLE',
    });

    const twoBoxes = inferPricingFromSpokenAmount({
      item: itemWithBoxPack,
      spokenAmount: 440,
    });
    expect(twoBoxes.decision).toBe('AUTO_INFER');
    expect(twoBoxes.selected).toMatchObject({
      qty: 2,
      unit: 'Box',
      baseQty: 24,
      conversionFactor: 12,
      effectiveRate: 220,
      total: 440,
      kind: 'EXACT_PACK_MULTIPLE',
    });

    const loosePcs = inferPricingFromSpokenAmount({
      item: itemWithBoxPack,
      spokenAmount: 60,
    });
    expect(loosePcs.decision).toBe('AUTO_INFER');
    expect(loosePcs.selected).toMatchObject({
      qty: 3,
      unit: 'Pcs',
      baseQty: 3,
      effectiveRate: 20,
      total: 60,
    });
  });

  it('Scenario 3: handles continuous loose-weight rupee billing ("₹50 ki cheeni" @ ₹44/kg -> 1.136 kg)', () => {
    const res = inferPricingFromSpokenAmount({
      item: looseSugar,
      spokenAmount: 50,
    });
    expect(res.decision).toBe('AUTO_INFER');
    expect(res.selected).toMatchObject({
      qty: 1.136,
      unit: 'Kg',
      baseQty: 1.136,
      effectiveRate: 44,
      total: 50,
      kind: 'LOOSE_WEIGHT_RUPEE_BILLING',
    });
  });

  it('Scenario 4: infers single-unit negotiated price when close to 1x avg price', () => {
    const res = inferPricingFromSpokenAmount({
      item: itemWithShopAvg,
      spokenAmount: 370,
    });
    expect(res.decision).toBe('AUTO_INFER');
    expect(res.selected).toMatchObject({
      qty: 1,
      unit: 'Pcs',
      baseQty: 1,
      effectiveRate: 370,
      total: 370,
      kind: 'SINGLE_UNIT_NEGOTIATED',
    });
  });

  it('Scenario 5: returns CLARIFY with ranked candidates for ambiguous overlaps and large outliers', () => {
    // 5a: Halfway between 4x and 5x avg price (4.5 * 390 = 1755)
    const halfway = inferPricingFromSpokenAmount({
      item: itemWithShopAvg,
      spokenAmount: 1755,
    });
    expect(halfway.decision).toBe('CLARIFY');
    expect(halfway.candidates.map((c) => c.qty)).toEqual(
      expect.arrayContaining([4, 5]),
    );

    // 5b: Overlap between loose multiple (5 Pcs @ 53) and pack price (1 Box @ 265 vs ref 280)
    const overlapItem: StockItem = {
      ...itemWithBoxPack,
      sellingPrice: 50,
      alternateUnits: [
        {
          unit: 'Box',
          conversionFactor: 6,
          sellingPrice: 280,
          aliases: ['peti'],
        },
      ],
    };
    const overlap = inferPricingFromSpokenAmount({
      item: overlapItem,
      spokenAmount: 265,
    });
    expect(overlap.decision).toBe('CLARIFY');
    expect(overlap.candidates.map((c) => c.unit)).toEqual(
      expect.arrayContaining(['Box', 'Pcs']),
    );

    // 5c: Overlap between loose weight (4.773 Kg) and 5Kg Bag (₹210)
    const looseOverlap = inferPricingFromSpokenAmount({
      item: looseSugarWithBag,
      spokenAmount: 210,
    });
    expect(looseOverlap.decision).toBe('CLARIFY');
    expect(looseOverlap.candidates.map((c) => c.unit)).toEqual(
      expect.arrayContaining(['Bag', 'Kg']),
    );

    // 5d: Large outlier well below 1x avg price on non-loose item
    const outlier = inferPricingFromSpokenAmount({
      item: itemWithShopAvg,
      spokenAmount: 150,
    });
    expect(outlier.decision).toBe('CLARIFY');
    expect(outlier.candidates[0].kind).toBe('CUSTOM_TOTAL_ASSUMING_SINGLE');
  });
});
