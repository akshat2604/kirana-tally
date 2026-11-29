import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { canonicalPriceKey, type StockItem } from '@kirana/shared';
import type { GlobalItemKnowledge, ItemKnowledge } from '@kirana/knowledge';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { seedDemoKiranaShop } from '../src/db/seed.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';

async function demoCtx(overrides: Partial<ShopCatalogContext> = {}): Promise<ShopCatalogContext> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  return {
    shop,
    items: await repo.listStockItems(shop.id),
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
    ...overrides,
  };
}

function geminiReturning(body: unknown, onPrompt?: (prompt: string) => void): GeminiService {
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    onPrompt?.(req.contents[0]!.parts.map((p) => p.text ?? '').join('\n'));
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  return new GeminiService({ apiKey: 'test-key', fetchFn });
}

describe('Task A: knowledge recommendations wired into voice parsing', () => {
  it('fills suggestedRate and suggestedGstSlab on unknown items and zero-price matched items from shop/global knowledge', async () => {
    const baseCtx = await demoCtx();
    const zeroPriceItem: StockItem = {
      id: 'item-zero-poha',
      shopId: baseCtx.shop!.id,
      name: 'Indori Poha 500g',
      tallyName: 'Indori Poha 500g',
      aliases: ['indori poha'],
      baseUnit: 'Pkt',
      sellingPrice: 0,
      isTaxInclusive: true,
      gstSlab: 0,
      gstPending: true,
      isQuickItem: false,
      isLooseItem: false,
      openingStock: 10,
      alternateUnits: [],
    };

    const shopKnowledge: ItemKnowledge[] = [
      {
        shopId: baseCtx.shop!.id,
        itemKey: zeroPriceItem.id,
        canonicalKey: canonicalPriceKey(zeroPriceItem.name, zeroPriceItem.baseUnit),
        itemName: zeroPriceItem.name,
        baseUnit: 'Pkt',
        tallyBillCount: 7,
        kiranBillCount: 2,
        medianRatePaise: 4500,
        usualGstSlab: 5,
        confidence: 'HIGH',
        updatedAt: new Date().toISOString(),
      },
    ];

    const globalKnowledge: GlobalItemKnowledge[] = [
      {
        canonicalKey: canonicalPriceKey('Kurkure Masala', 'Pcs'),
        itemName: 'Kurkure Masala',
        baseUnit: 'Pcs',
        shopCount: 5,
        sampleCount: 20,
        medianRatePaise: 2000,
        usualGstSlab: 12,
        confidence: 'HIGH',
        updatedAt: new Date().toISOString(),
      },
    ];

    const ctx: ShopCatalogContext = {
      ...baseCtx,
      items: [...baseCtx.items, zeroPriceItem],
      shopKnowledge,
      globalKnowledge,
    };

    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: '2 kurkure masala, 1 indori poha', fillUnresolvedLines: true },
      ctx,
    );

    expect(res.lines).toHaveLength(2);

    // Unknown item ("kurkure masala") gets rate & GST slab from global knowledge
    const unknownLine = res.lines[0]!;
    expect(unknownLine.isNewItem).toBe(true);
    expect(unknownLine.status).toBe('UNKNOWN');
    expect(unknownLine.suggestedRate).toBe(20);
    expect(unknownLine.suggestedGstSlab).toBe(12);
    expect(unknownLine.recommendationSource).toBe('GLOBAL');
    expect(unknownLine.recommendationReason).toContain('Seen in 5 shops');
    expect(unknownLine.draftLine).toMatchObject({
      itemId: 'new_kurkure_masala',
      rate: 20,
      gstSlab: 12,
      qty: 2,
    });

    // Zero-price matched item ("indori poha") gets rate & GST slab from shop knowledge, kept CLARIFY
    const zeroPriceLine = res.lines[1]!;
    expect(zeroPriceLine.matchedItem?.id).toBe(zeroPriceItem.id);
    expect(zeroPriceLine.status).toBe('CLARIFY');
    expect(zeroPriceLine.clarificationType).toBe('PRICING_AMBIGUOUS');
    expect(zeroPriceLine.suggestedRate).toBe(45);
    expect(zeroPriceLine.suggestedGstSlab).toBe(5);
    expect(zeroPriceLine.recommendationSource).toBe('SHOP');
    expect(zeroPriceLine.recommendationReason).toContain('Billed on Tally 7 times');
    expect(zeroPriceLine.draftLine).toMatchObject({
      itemId: zeroPriceItem.id,
      rate: 45,
      gstSlab: 5,
      qty: 1,
    });

    expect(res.estimatedTotal).toBe(85);
  });

  it('loads shopKnowledge and globalKnowledge inside loadShopCatalogContext on POST /ai/parse-voice', async () => {
    const built = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
      logger: false,
    });
    const app = built.app;
    await app.ready();

    try {
      await built.ctx.repo.replaceGlobalKnowledge([
        {
          canonicalKey: canonicalPriceKey('Layz Magic Masala', 'Pcs'),
          itemName: 'Layz Magic Masala',
          baseUnit: 'Pcs',
          shopCount: 4,
          sampleCount: 15,
          medianRatePaise: 2000,
          usualGstSlab: 12,
          confidence: 'MEDIUM',
          updatedAt: new Date().toISOString(),
        },
      ]);

      const otp = await app.inject({
        method: 'POST',
        url: '/api/auth/request-otp',
        payload: { phone: DEMO_OWNER_PHONE },
      });
      const verify = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-otp',
        payload: {
          phone: DEMO_OWNER_PHONE,
          otp: otp.json().devOtp,
          deviceId: 'counter-k',
          role: 'PRIMARY_COUNTER',
          shopId: DEMO_SHOP_ID,
        },
      });
      const token = verify.json().token as string;

      const res = await app.inject({
        method: 'POST',
        url: `/api/shops/${DEMO_SHOP_ID}/ai/parse-voice`,
        headers: { authorization: `Bearer ${token}` },
        payload: { text: '2 layz magic masala' },
      });
      expect(res.statusCode, res.body).toBe(201);
      const parsed = res.json().parsed;
      expect(parsed.lines[0]).toMatchObject({
        isNewItem: true,
        suggestedRate: 20,
        suggestedGstSlab: 12,
        recommendationSource: 'GLOBAL',
      });
      expect(parsed.draftLines[0]).toMatchObject({
        rate: 20,
        gstSlab: 12,
      });
    } finally {
      await app.close();
    }
  });
});

describe('Task B: customer name extraction and spurious party line suppression', () => {
  it('instructs Gemini in Rules: never to put a customer/person name in lines[]', async () => {
    let capturedPrompt = '';
    const svc = geminiReturning(
      { transcript: '2 maggi', partyText: null, lines: [{ rawText: '2 maggi', itemText: 'maggi', qty: 2 }] },
      (p) => {
        capturedPrompt = p;
      },
    );
    await svc.parseVoiceOrder({ text: '2 maggi' }, await demoCtx());
    expect(capturedPrompt).toContain('Rules:');
    expect(capturedPrompt).toContain('NEVER put a customer/person name');
    expect(capturedPrompt).toContain('ONLY in `partyText`');
  });

  it('drops a spurious person name line returned by Gemini instead of creating new_<name>', async () => {
    const ctx = await demoCtx();
    const svc = geminiReturning({
      transcript: '2 maggi, Rahul ke liye',
      partyText: 'Rahul',
      lines: [
        { rawText: '2 maggi', itemText: 'maggi', qty: 2 },
        { rawText: 'Rahul', itemText: 'Rahul', qty: 1 },
      ],
    });

    const res = await svc.parseVoiceOrder(
      { text: '2 maggi, Rahul ke liye', fillUnresolvedLines: true },
      ctx,
    );

    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]?.matchedItem?.name).toContain('Maggi');
    expect(res.draftLines.some((l) => l.itemId === 'new_rahul')).toBe(false);
    expect(res.party?.rawText).toBe('Rahul');
  });

  it('drops a known party line returned by Gemini even when partyText is null and resolves party', async () => {
    const ctx = await demoCtx();
    const svc = geminiReturning({
      transcript: '2 maggi, Ramesh Sharma',
      partyText: null,
      lines: [
        { rawText: '2 maggi', itemText: 'maggi', qty: 2 },
        { rawText: 'Ramesh Sharma', itemText: 'Ramesh Sharma', qty: null },
      ],
    });

    const res = await svc.parseVoiceOrder(
      { text: '2 maggi, Ramesh Sharma', fillUnresolvedLines: true },
      ctx,
    );

    expect(res.lines).toHaveLength(1);
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines.some((l) => l.itemId === 'new_ramesh_sharma')).toBe(false);
    expect(res.party).toMatchObject({
      rawText: 'Ramesh Sharma',
      decision: 'AUTO_MATCH',
      party: expect.objectContaining({ name: 'Ramesh Sharma' }),
    });
  });

  it('extracts party.rawText === "Rahul" for "2 maggi, customer Rahul" without creating new_rahul', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: '2 maggi, customer Rahul', fillUnresolvedLines: true },
      ctx,
    );

    expect(res.party?.rawText).toBe('Rahul');
    expect(res.lines).toHaveLength(1);
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines.some((l) => l.itemId === 'new_rahul')).toBe(false);
  });

  it('extracts party.rawText === "Rahul" for "2 maggi, for Rahul" and "2 maggi, Rahul ke liye" without creating new_rahul', async () => {
    const ctx = await demoCtx();

    for (const phrase of ['2 maggi, for Rahul', '2 maggi, Rahul ke liye']) {
      const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
        { text: phrase, fillUnresolvedLines: true },
        ctx,
      );
      expect(res.party?.rawText).toBe('Rahul');
      expect(res.lines).toHaveLength(1);
      expect(res.draftLines).toHaveLength(1);
      expect(res.draftLines.some((l) => l.itemId === 'new_rahul')).toBe(false);
    }
  });

  it('does not treat item phrases like "50 rupees for sugar" as a party', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: '50 rupees for sugar', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.party).toBeNull();
    expect(res.lines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-cheeni-loose' });
  });
});

describe('HTTP voice parse integration', () => {
  let app: FastifyInstance;
  let token = '';
  const base = `/api/shops/${DEMO_SHOP_ID}`;

  beforeAll(async () => {
    ({ app } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
      logger: false,
    }));
    await app.ready();
    const otp = await app.inject({
      method: 'POST',
      url: '/api/auth/request-otp',
      payload: { phone: DEMO_OWNER_PHONE },
    });
    const verify = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: {
        phone: DEMO_OWNER_PHONE,
        otp: otp.json().devOtp,
        deviceId: 'counter-vk',
        role: 'PRIMARY_COUNTER',
        shopId: DEMO_SHOP_ID,
      },
    });
    token = verify.json().token;
  });

  afterAll(async () => {
    await app.close();
  });

  it('handles "2 maggi, for Rahul" over POST /ai/parse-voice', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/ai/parse-voice`,
      headers: { authorization: `Bearer ${token}` },
      payload: { text: '2 maggi, for Rahul' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const parsed = res.json().parsed;
    expect(parsed.party?.rawText).toBe('Rahul');
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.draftLines.some((l: { itemId: string }) => l.itemId === 'new_rahul')).toBe(false);
  });
});
