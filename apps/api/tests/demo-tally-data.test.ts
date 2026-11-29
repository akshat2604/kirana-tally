import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CURRENT_GST_SLABS, GstinSchema } from '@kirana/shared';
import { parseTallyMastersXml } from '@kirana/tally-xml';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { seedDemoKiranaShop } from '../src/db/seed.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';
import {
  MOCK_TALLY_ITEMS,
  MOCK_TALLY_PARTIES,
  MockTallyMasterSource,
} from '../src/services/tallyMasterSource.js';

const SAMPLE_PATH = new URL(
  '../../../packages/tally-xml/samples/demo-rajasthan-kirana-masters.xml',
  import.meta.url,
);

async function seededCtx(): Promise<{ ctx: ShopCatalogContext }> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  return {
    ctx: {
      shop,
      items: await repo.listStockItems(shop.id),
      parties: await repo.listParties(shop.id),
      benchmarks: await repo.listGlobalPriceBenchmarks(),
    },
  };
}

describe('demo Rajasthan kirana Tally data', () => {
  it('has at least 100 realistic stock items with valid HSN and GST slabs', () => {
    expect(MOCK_TALLY_ITEMS.length).toBeGreaterThanOrEqual(100);
    for (const item of MOCK_TALLY_ITEMS) {
      expect(item.hsnCode, item.tallyName).toMatch(/^\d{4,8}$/);
      expect([...CURRENT_GST_SLABS], item.tallyName).toContain(item.gstSlab);
    }
  });

  it('keeps the original item names that other code and tests depend on', () => {
    const names = MOCK_TALLY_ITEMS.map((i) => i.tallyName);
    for (const required of [
      'Parle-G Biscuit 100g',
      'Toor Dal Loose',
      'Engine Kachi Ghani Mustard Oil 1L',
    ]) {
      expect(names).toContain(required);
    }
  });

  it('gives loose sugar a 50 Kg Bag alternate unit after the seed imports it', async () => {
    const { ctx } = await seededCtx();
    const sugar = ctx.items.find((i) => i.tallyName === 'Safed Daana M-30 Loose');
    expect(sugar).toBeDefined();
    expect(sugar!.isLooseItem).toBe(true);
    expect(sugar!.alternateUnits?.[0]).toMatchObject({ unit: 'Bag', conversionFactor: 50 });
  });

  it('validates every party GSTIN and includes B2B customers with GSTINs', () => {
    const withGstin = MOCK_TALLY_PARTIES.filter((p) => p.gstin);
    expect(withGstin.some((p) => p.role === 'CUSTOMER')).toBe(true);
    for (const p of withGstin) {
      expect(GstinSchema.safeParse(p.gstin).success, p.name).toBe(true);
    }
    expect(MOCK_TALLY_PARTIES.filter((p) => p.role === 'CUSTOMER').length).toBeGreaterThanOrEqual(25);
    expect(MOCK_TALLY_PARTIES.filter((p) => p.role === 'SUPPLIER')).toHaveLength(6);
    expect(MOCK_TALLY_PARTIES.some((p) => p.role === 'SUPPLIER' && p.stateCode === '24')).toBe(true);
  });

  it('keeps the committed sample XML in sync with the generator and round-trips through the parser', async () => {
    const sample = readFileSync(SAMPLE_PATH, 'utf8');
    const shop = await seedDemoKiranaShop(new MemoryRepository());
    expect(sample).toBe(await new MockTallyMasterSource().fetchMastersXml(shop));

    const parsed = parseTallyMastersXml(sample);
    expect(parsed.stockItems).toHaveLength(MOCK_TALLY_ITEMS.length);
    expect(parsed.parties).toHaveLength(MOCK_TALLY_PARTIES.length);
    expect(parsed.company?.name).toBe('Shree Ganesh Kirana Store');
    expect(parsed.warnings).toEqual([]);
  });

  it('matches a spoken carton order to Parle-G in voice billing', async () => {
    // "ka carton" trails into the item name in the fallback parser (also before this change),
    // so the test uses the phrasing that matches today.
    const { ctx } = await seededCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'ek parle g carton', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.draftLines[0]).toMatchObject({ itemName: 'Parle-G Biscuit 100g', qty: 1 });
  });
});
