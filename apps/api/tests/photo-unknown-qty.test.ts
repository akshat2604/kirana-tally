// A photo line for an item the shop does not stock keeps Gemini's qty, unit and rate, so the
// provisional new-item line bills the same quantity the slip shows.
import { describe, expect, it } from 'vitest';
import { DEMO_SHOP_ID, MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';

async function demoCtx(): Promise<ShopCatalogContext> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  return {
    shop,
    items: await repo.listStockItems(shop.id),
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
  };
}

function fakeGemini(reply: unknown): GeminiService {
  const fetchFn = (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  return new GeminiService({ apiKey: 'test-key', fetchFn });
}

const SUIT_LINE = {
  rawText: '1 SUIT RM-62105000/032642837-62105000 1 Pcs 20890.0',
  itemText: 'SUIT RM',
  qty: 1,
  unit: 'Pcs',
  unitRate: 20890,
  spokenAmount: 20890,
  hsnCode: '62105000',
  gstSlab: 18,
};

async function parse(mode: 'KACHA_BILL' | 'PURCHASE', line: Record<string, unknown>) {
  const ctx = await demoCtx();
  return fakeGemini({
    transcript: line.rawText,
    voucherType: mode === 'PURCHASE' ? 'PURCHASE' : 'SALES',
    paymentMode: 'CASH',
    partyText: null,
    lines: [line],
  }).parseBillImage(
    { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', mode, fillUnresolvedLines: true },
    ctx,
  );
}

describe('photo: unmatched line keeps qty, unit and rate', () => {
  it('KACHA_BILL: the new-item line and its draft line keep qty 1, Pcs and rate 20890', async () => {
    const res = await parse('KACHA_BILL', SUIT_LINE);
    expect(res.lines).toHaveLength(1);
    const line = res.lines[0]!;
    expect(line.parsedQty).toBe(1);
    expect(line.parsedUnit).toBe('Pcs');
    expect(line.draftLine).toBeDefined();
    expect(line.draftLine!.qty).toBe(1);
    expect(line.draftLine!.unit).toBe('Pcs');
    expect(line.draftLine!.rate).toBe(20890);
    expect(line.draftLine!.qty * line.draftLine!.rate).toBe(20890);
  });

  it('KACHA_BILL: a line with qty but no unitRate uses amount / qty as the rate', async () => {
    const { unitRate: _u, ...noRate } = SUIT_LINE;
    const res = await parse('KACHA_BILL', { ...noRate, qty: 2, unit: 'Pcs', spokenAmount: 41780 });
    const dl = res.lines[0]!.draftLine!;
    expect(dl.qty).toBe(2);
    expect(dl.unit).toBe('Pcs');
    expect(dl.rate).toBe(20890);
    expect(dl.qty * dl.rate).toBe(41780);
  });

  it('KACHA_BILL: qty missing on the photo but unitRate and amount read gives qty from amount / rate', async () => {
    const { qty: _q, ...noQty } = SUIT_LINE;
    const res = await parse('KACHA_BILL', { ...noQty, unit: 'PCS' });
    const line = res.lines[0]!;
    expect(line.parsedQty).toBe(1);
    expect(line.parsedUnit).toBe('PCS');
    const dl = line.draftLine!;
    expect(dl.qty).toBe(1);
    expect(dl.unit).toBe('Pcs');
    expect(dl.rate).toBe(20890);
    expect(dl.qty * dl.rate).toBe(20890);
  });

  it('KACHA_BILL: the logged shape (qty and unit null, unitRate = amount) bills 1 at the amount', async () => {
    const { qty: _q, unit: _u, ...bare } = SUIT_LINE;
    const res = await parse('KACHA_BILL', { ...bare, unitRate: 36990, spokenAmount: 36990 });
    const line = res.lines[0]!;
    expect(line.parsedQty).toBe(1);
    expect(line.draftLine!.qty).toBe(1);
    expect(line.draftLine!.rate).toBe(36990);
    expect(line.draftLine!.qty * line.draftLine!.rate).toBe(36990);
  });

  it('PURCHASE (standard path): the new-item draft line keeps qty, unit and rate', async () => {
    const res = await parse('PURCHASE', SUIT_LINE);
    expect(res.lines).toHaveLength(1);
    const dl = res.draftLines[0]!;
    expect(dl.qty).toBe(1);
    expect(dl.unit).toBe('Pcs');
    expect(dl.rate).toBe(20890);
    expect(res.lines[0]!.parsedQty).toBe(1);
  });
});
