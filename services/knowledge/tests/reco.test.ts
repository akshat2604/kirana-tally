import { describe, expect, it } from 'vitest';
import { canonicalPriceKey } from '@kirana/shared';
import { recommendForLine, type GlobalItemKnowledge, type ItemKnowledge } from '../src/index.js';

const shopParle: ItemKnowledge = {
  shopId: 'shop-a',
  itemKey: 'item-parle',
  canonicalKey: canonicalPriceKey('Parle-G Biscuit 100g', 'Pkt'),
  itemName: 'Parle-G Biscuit 100g',
  baseUnit: 'Pkt',
  tallyBillCount: 40,
  kiranBillCount: 3,
  medianRatePaise: 1050,
  usualGstSlab: 5,
  gstConsistency: 0.9,
  onPakkaShare: 0.95,
  confidence: 'HIGH',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

const shopMaida: ItemKnowledge = {
  shopId: 'shop-a',
  itemKey: 'item-maida',
  canonicalKey: canonicalPriceKey('Maida Loose', 'Kg'),
  itemName: 'Maida Loose',
  baseUnit: 'Kg',
  tallyBillCount: 1,
  kiranBillCount: 7,
  medianRatePaise: 4000,
  usualGstSlab: 0,
  onPakkaShare: 0,
  confidence: 'LOW',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

const global: GlobalItemKnowledge[] = [
  {
    canonicalKey: canonicalPriceKey('Parle-G Biscuit 100g', 'Pkt'),
    itemName: 'Parle-G Biscuit 100g',
    baseUnit: 'Pkt',
    shopCount: 4,
    sampleCount: 120,
    medianRatePaise: 1000,
    usualGstSlab: 5,
    gstConsistency: 1,
    confidence: 'HIGH',
    updatedAt: '2026-11-29T00:00:00.000Z',
  },
  {
    canonicalKey: canonicalPriceKey('Maida Loose', 'Kg'),
    itemName: 'Maida Loose',
    baseUnit: 'Kg',
    shopCount: 4,
    sampleCount: 30,
    medianRatePaise: 3500,
    usualGstSlab: 18,
    gstConsistency: 0.75,
    confidence: 'MEDIUM',
    updatedAt: '2026-11-29T00:00:00.000Z',
  },
];

describe('recommendForLine', () => {
  it('trusts the shop for an item billed on Tally often, with pakka true above 0.8', () => {
    const r = recommendForLine({ itemId: 'item-parle', itemName: 'Parle-G Biscuit 100g', unit: 'Pkt' }, [shopParle], global);
    expect(r.source).toBe('SHOP');
    expect(r.suggestedRatePaise).toBe(1050);
    expect(r.suggestedGstSlab).toBe(5);
    expect(r.usuallyOnPakkaBill).toBe(true);
    expect(r.confidence).toBe('HIGH');
  });

  it('uses global knowledge for a rarely billed item and says pakka false below 0.2', () => {
    const r = recommendForLine({ itemName: 'Maida Loose', unit: 'Kg' }, [shopMaida], global);
    expect(r.source).toBe('GLOBAL');
    expect(r.suggestedRatePaise).toBe(3500);
    expect(r.suggestedGstSlab).toBe(18);
    expect(r.usuallyOnPakkaBill).toBe(false);
  });

  it('never overrides a rate the speaker said', () => {
    const r = recommendForLine({ itemId: 'item-parle', itemName: 'Parle-G Biscuit 100g', unit: 'Pkt', spokenRatePaise: 1200 }, [shopParle], global);
    expect(r.suggestedRatePaise).toBeUndefined();
    expect(r.suggestedGstSlab).toBe(5);
  });

  it('returns NONE with low confidence when nothing is known', () => {
    const r = recommendForLine({ itemName: 'Unknown Thing', unit: 'Pcs' }, [], []);
    expect(r.source).toBe('NONE');
    expect(r.confidence).toBe('LOW');
    expect(r.suggestedRatePaise).toBeUndefined();
    expect(r.usuallyOnPakkaBill).toBeUndefined();
  });
});
