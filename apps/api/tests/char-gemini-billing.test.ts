// Characterization tests (refactor Phase 0): they assert what gemini.ts and billing.ts do today,
// even where it looks wrong. Each case is marked `// characterization: current behaviour, see drift/bug list`.
import { describe, expect, it } from 'vitest';
import { BillingServiceImpl } from '../src/services/billing.js';
import { GeminiService } from '../src/services/gemini.js';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';

function fakeGeminiReply(replyText: string): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: replyText }] } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
}

async function seeded() {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  return { repo, shop, ctx: { shop, items, parties, benchmarks } };
}

describe('characterization: GeminiService entry points and fallbacks', () => {
  // characterization: current behaviour, see drift/bug list
  it('parseVoiceOrder with neither audio nor text throws the input error', async () => {
    const { ctx } = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    await expect(gemini.parseVoiceOrder({ transcript: '   ', invoiceDate: '2026-12-01' }, ctx)).rejects.toThrow(
      'Either audioBase64 or transcript/text must be provided',
    );
  });

  // characterization: current behaviour, see drift/bug list
  it('audio only with no key returns the offline dev-mode transcript with no lines', async () => {
    const { ctx } = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const res = await gemini.parseVoiceOrder(
      { audioBase64: Buffer.from('audio').toString('base64'), invoiceDate: '2026-12-01' },
      ctx,
    );
    expect(res.source).toBe('FALLBACK');
    expect(res.transcript).toBe('[Offline dev mode: set GEMINI_API_KEY to transcribe audio]');
    expect(res.lines).toEqual([]);
    expect(res.voucherType).toBe('SALES');
    expect(res.paymentMode).toBe('CASH');
  });

  // characterization: current behaviour, see drift/bug list
  it('audio with a key goes to Gemini and reads a reply with no lines as an empty bill', async () => {
    const { ctx } = await seeded();
    const reply = { transcript: 'nothing', voucherType: 'SALES', paymentMode: 'CASH', partyText: null, lines: [] };
    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(JSON.stringify(reply)) });
    const res = await gemini.parseVoiceOrder(
      { audioBase64: Buffer.from('audio').toString('base64'), invoiceDate: '2026-12-01' },
      ctx,
    );
    expect(res.source).toBe('GEMINI');
    expect(res.lines).toEqual([]);
    // characterization: the reply's transcript text is kept as unread words when no line uses it
    expect(res.unreadText).toEqual(['nothing']);
  });

  // characterization: current behaviour, see drift/bug list
  it('parseBillImage with a key and an image goes to Gemini and reports source GEMINI', async () => {
    const { ctx } = await seeded();
    const reply = { transcript: 'slip', voucherType: 'SALES', paymentMode: 'CASH', partyText: null, lines: [] };
    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(JSON.stringify(reply)) });
    const res = await gemini.parseBillImage(
      { imageBase64: Buffer.from('img').toString('base64'), mimeType: 'image/png', mode: 'ORDER', invoiceDate: '2026-12-01' },
      ctx,
    );
    expect(res.source).toBe('GEMINI');
    expect(res.mode).toBe('ORDER');
  });

  // characterization: current behaviour, see drift/bug list
  it('parseBillImage PURCHASE mode without a key forces voucherType PURCHASE on the fallback', async () => {
    const { ctx } = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const res = await gemini.parseBillImage(
      { mode: 'PURCHASE', fallbackText: 'atta 10 kilo 400 rupaye', invoiceDate: '2026-12-01' },
      ctx,
    );
    expect(res.source).toBe('FALLBACK');
    expect(res.mode).toBe('PURCHASE');
    expect(res.voucherType).toBe('PURCHASE');
  });

  // characterization: current behaviour, see drift/bug list
  it('parseBillImage KACHA_BILL without a key uses the pre-structured kacha lines and reconciles them', async () => {
    const { ctx } = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const res = await gemini.parseBillImage(
      {
        mode: 'KACHA_BILL',
        fallbackText: 'Ramesh Sharma 2 kilo cheeni 100',
        rawKachaLines: [{ rawText: 'cheeni 2 kilo 100', itemText: 'cheeni', qty: 2, unit: 'Kg', amount: 100 }],
        invoiceDate: '2026-12-01',
      } as never,
      ctx,
    );
    expect(res.source).toBe('FALLBACK');
    expect(res.mode).toBe('KACHA_BILL');
    expect(res.transcript).toBe('Ramesh Sharma 2 kilo cheeni 100');
    expect(res.kachaBillResult).toBeDefined();
  });

  // characterization: current behaviour, see drift/bug list
  it('parseBillImage ORDER mode without a key parses the fallback text as a typed order', async () => {
    const { ctx } = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const res = await gemini.parseBillImage(
      { mode: 'ORDER', fallbackText: '2 maggi', invoiceDate: '2026-12-01' },
      ctx,
    );
    expect(res.source).toBe('FALLBACK');
    expect(res.mode).toBe('ORDER');
    expect(res.lines.length).toBeGreaterThanOrEqual(1);
  });
});

describe('characterization: BillingServiceImpl.listReceipts', () => {
  // characterization: current behaviour, see drift/bug list
  it('listReceipts on an unknown shop throws SHOP_NOT_FOUND (404)', async () => {
    const repo = new MemoryRepository();
    const billing = new BillingServiceImpl(repo);
    await expect(billing.listReceipts('no-such-shop')).rejects.toMatchObject({
      statusCode: 404,
      code: 'SHOP_NOT_FOUND',
    });
  });

  // characterization: current behaviour, see drift/bug list
  it('listReceipts on the demo shop returns an empty array with no filter', async () => {
    const { repo, shop } = await seeded();
    const billing = new BillingServiceImpl(repo);
    await expect(billing.listReceipts(shop.id)).resolves.toEqual([]);
    await expect(billing.listReceipts(shop.id, { voucherType: 'RECEIPT' as never })).resolves.toEqual([]);
  });
});
