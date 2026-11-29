import { describe, expect, it } from 'vitest';
import type { StockItem } from '@kirana/shared';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';

/** Fake Gemini that answers every request with the given extraction (the AI-read path). */
function geminiReturning(body: unknown): GeminiService {
  const fetchFn = (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  return new GeminiService({ apiKey: 'test-key', fetchFn });
}

function packet(name: string, overrides: Partial<StockItem>): StockItem {
  return {
    id: `item-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    shopId: 'shop-demo-rajasthan',
    name,
    tallyName: name,
    aliases: [],
    baseUnit: 'Pkt',
    sellingPrice: 0,
    isTaxInclusive: true,
    gstSlab: 5,
    gstPending: false,
    isQuickItem: false,
    isLooseItem: false,
    openingStock: 4,
    alternateUnits: [],
    ...overrides,
  } as StockItem;
}

/**
 * Catalog for the packet-vs-loose rule. Built in the test so the packets carry no aliases that
 * would make a spoken word an exact match (the owner's cases are about fuzzy look-alikes).
 */
async function catalogCtx(extraItems: StockItem[] = []): Promise<ShopCatalogContext> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const demoItems = await repo.listStockItems(shop.id);
  const sugarLoose = demoItems.find((i) => i.id === 'item-cheeni-loose')!;
  const items: StockItem[] = [
    sugarLoose,
    packet('Saras Gold Milk 500ml', { sellingPrice: 0, openingStock: 4 }),
    packet('Amul Paneer 200g', { sellingPrice: 0, openingStock: 5 }),
    packet('Bikaji Aloo Bhujia 400g', { aliases: ['aloo bhujia'] }),
    ...extraItems,
  ];
  return {
    shop,
    items,
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
  };
}

async function parseLines(lines: unknown[], ctx: ShopCatalogContext) {
  const gemini = geminiReturning({ transcript: 'voice order', lines });
  return gemini.parseVoiceOrder(
    {
      audioBase64: Buffer.from('fake-audio').toString('base64'),
      mimeType: 'audio/ogg',
      fillUnresolvedLines: true,
    },
    ctx,
  );
}

describe('spoken weight or volume never silently matches a packet item', () => {
  it('"aloo 2 Kg 520" is a new loose item with the packet offered, not Bikaji Aloo Bhujia', async () => {
    const ctx = await catalogCtx();
    const res = await parseLines(
      [{ rawText: 'aloo 2 Kg 520 rupaye', itemText: 'aloo', qty: 2, unit: 'Kg', spokenAmount: 520 }],
      ctx,
    );
    const line = res.lines[0]!;
    expect(line).toMatchObject({ isNewItem: true, parsedQty: 2, parsedUnit: 'Kg' });
    expect(line.itemCandidates.map((c) => c.itemName)).toContain('Bikaji Aloo Bhujia 400g');
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]!.itemId.startsWith('new_')).toBe(true);
    expect(res.draftLines[0]!.itemId).not.toBe('item-bikaji-aloo-bhujia-400g');
    expect(res.estimatedTotal).toBe(520);
  });

  it('"doodh 2 Ltr @ Rs60/Ltr" is a new loose item at Rs120, not Saras Gold Milk 500ml', async () => {
    const ctx = await catalogCtx();
    const res = await parseLines(
      [
        {
          rawText: 'doodh 2 Ltr @ Rs60/Ltr',
          itemText: 'doodh',
          qty: 2,
          unit: 'Ltr',
          unitRate: 60,
          rateUnit: 'Ltr',
        },
      ],
      ctx,
    );
    const line = res.lines[0]!;
    expect(line).toMatchObject({ isNewItem: true, parsedQty: 2, parsedUnit: 'Ltr' });
    expect(line.itemCandidates.map((c) => c.itemName)).toContain('Saras Gold Milk 500ml');
    expect(res.draftLines[0]).toMatchObject({ qty: 2, rate: 60, unit: 'Ltr' });
    expect(res.draftLines[0]!.itemId.startsWith('new_')).toBe(true);
    expect(res.estimatedTotal).toBe(120);
  });

  it('"paneer 1 Kg @ Rs9000/Kg" is a new loose item at Rs9000, not Amul Paneer 200g', async () => {
    const ctx = await catalogCtx();
    const res = await parseLines(
      [
        {
          rawText: 'paneer 1 Kg @ Rs9000/Kg',
          itemText: 'paneer',
          qty: 1,
          unit: 'Kg',
          unitRate: 9000,
          rateUnit: 'Kg',
        },
      ],
      ctx,
    );
    const line = res.lines[0]!;
    expect(line).toMatchObject({ isNewItem: true, parsedQty: 1, parsedUnit: 'Kg' });
    expect(line.itemCandidates.map((c) => c.itemName)).toContain('Amul Paneer 200g');
    expect(res.draftLines[0]).toMatchObject({ qty: 1, rate: 9000, unit: 'Kg' });
    expect(res.draftLines[0]!.itemId.startsWith('new_')).toBe(true);
    expect(res.estimatedTotal).toBe(9000);
  });

  it('a loose candidate with a good score wins over the packet', async () => {
    const looseDoodh = packet('Doodh Loose', {
      id: 'item-doodh-loose',
      baseUnit: 'Ltr',
      isLooseItem: true,
      sellingPrice: 60,
    });
    const ctx = await catalogCtx([looseDoodh]);
    const res = await parseLines(
      [{ rawText: 'doodh 2 Ltr', itemText: 'doodh', qty: 2, unit: 'Ltr' }],
      ctx,
    );
    expect(res.draftLines[0]!.itemId).toBe('item-doodh-loose');
    expect(res.lines[0]!.isNewItem).not.toBe(true);
  });

  it('a count unit still matches the packet ("bhujia 2 Pkt")', async () => {
    const ctx = await catalogCtx();
    const res = await parseLines(
      [{ rawText: 'bhujia 2 Pkt', itemText: 'bhujia', qty: 2, unit: 'Pkt' }],
      ctx,
    );
    expect(res.draftLines[0]!.itemId).toBe('item-bikaji-aloo-bhujia-400g');
  });

  it('loose sugar still auto-matches for "cheeni 2 Kg"', async () => {
    const ctx = await catalogCtx();
    const res = await parseLines(
      [{ rawText: 'cheeni 2 Kg', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
      ctx,
    );
    expect(res.draftLines[0]!.itemId).toBe('item-cheeni-loose');
    expect(res.lines[0]!.isNewItem).not.toBe(true);
  });

  it('a packet whose alias equals the spoken word still matches even with a weight', async () => {
    const ctx = await catalogCtx([
      packet('Fortune Test Oil 1L', { id: 'item-test-oil', baseUnit: 'Ltr', aliases: ['tel'] }),
    ]);
    const res = await parseLines(
      [{ rawText: 'tel 1 Ltr', itemText: 'tel', qty: 1, unit: 'Ltr' }],
      ctx,
    );
    expect(res.draftLines[0]!.itemId).toBe('item-test-oil');
    expect(res.lines[0]!.isNewItem).not.toBe(true);
  });
});
