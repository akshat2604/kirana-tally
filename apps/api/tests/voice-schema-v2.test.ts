import { describe, expect, it } from 'vitest';
import type { StockItem } from '@kirana/shared';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, readGeminiExtraction } from '../src/services/gemini.js';
import { VOICE_PROMPT_EXAMPLES } from '../src/services/voicePromptExamples.js';

/** Fake Gemini: returns `replyText` as the model's text part, whatever the request. */
function fakeGeminiReply(replyText: string): typeof fetch {
  return (async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: replyText }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
}

async function seeded() {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  return { shop, items, parties, benchmarks };
}

/** A banana sold by the kilo. */
function keleItem(base: StockItem): StockItem {
  return {
    ...base,
    id: 'item-kele',
    name: 'Kele Banana',
    aliases: ['kele', 'kela'],
    baseUnit: 'Kg',
    sellingPrice: 40,
    isLooseItem: true,
    alternateUnits: [],
  };
}

/** An egg sold by the piece, with no weight per piece. */
function andaItem(base: StockItem): StockItem {
  return {
    ...base,
    id: 'item-anda',
    name: 'Anda Egg',
    aliases: ['anda', 'egg'],
    baseUnit: 'Pcs',
    sellingPrice: 7,
    isLooseItem: false,
    alternateUnits: [],
  };
}

async function parseReply(reply: unknown, itemsFor?: (base: StockItem) => StockItem[]) {
  const ctx = await seeded();
  const items = itemsFor ? itemsFor(ctx.items[0]!) : ctx.items;
  const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
  const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(text) });
  return gemini.parseVoiceOrder(
    { audioBase64: Buffer.from('fake-ogg-audio').toString('base64'), mimeType: 'audio/ogg' },
    { ...ctx, items },
  );
}

describe('prompt sends no customer list, prices or GSTINs (spec 4.1)', () => {
  it('voice prompt has item names but no party name, alias, GSTIN or item price', async () => {
    const { shop, items, parties, benchmarks } = await seeded();
    const prompt = new GeminiService({ apiKey: 'k' }).buildVoicePrompt(
      { shop, items: [keleItem(items[0]!), ...items], parties, benchmarks },
      undefined,
      [],
    );
    for (const item of items) expect(prompt).toContain(item.name);
    for (const party of parties) {
      expect(prompt).not.toContain(party.name);
      for (const alias of party.aliases) expect(prompt).not.toContain(alias);
      if (party.gstin) expect(prompt).not.toContain(party.gstin);
    }
    expect(prompt).not.toContain('"sellingPrice"');
    expect(prompt).not.toContain('"alternateUnits"');
  });

  it('image prompt has no party list', async () => {
    const { shop, items, parties, benchmarks } = await seeded();
    const prompt = new GeminiService({ apiKey: 'k' }).buildImagePrompt('ORDER', {
      shop,
      items,
      parties,
      benchmarks,
    });
    for (const item of items) expect(prompt).toContain(item.name);
    for (const party of parties) expect(prompt).not.toContain(party.name);
    expect(prompt).not.toContain('"sellingPrice"');
  });

  it('voice prompt carries the verbatim-name rules', async () => {
    const { shop, items, parties } = await seeded();
    const prompt = new GeminiService({ apiKey: 'k' }).buildVoicePrompt(
      { shop, items, parties },
      undefined,
      [],
    );
    expect(prompt).toContain('write itemText as heard');
    expect(prompt).toContain('copy rawText from your transcript');
  });

  it('voice prompt renders every worked example from the example list', async () => {
    const { shop, items, parties } = await seeded();
    const prompt = new GeminiService({ apiKey: 'k' }).buildVoicePrompt(
      { shop, items, parties },
      undefined,
      [],
    );
    for (const example of VOICE_PROMPT_EXAMPLES) expect(prompt).toContain(example.said);
    const ids = VOICE_PROMPT_EXAMPLES.map((e) => e.id);
    expect(ids).toContain('village-rate');
    expect(ids).toContain('char-char-sau');
  });
});

describe('AI reports meaning: rateUnit and verbatim names (spec 4.1, 4.3)', () => {
  it('readGeminiExtraction keeps rateUnit on a line', () => {
    const extraction = readGeminiExtraction({
      transcript: '3 kilo kele, 1 kilo kela 50 rupe',
      lines: [{ rawText: '3 kilo kele', itemText: 'kele', qty: 3, unit: 'Kg', unitRate: 50, rateUnit: 'Kg' }],
    });
    expect(extraction.lines[0]?.rateUnit).toBe('Kg');
    expect(extraction.lines[0]?.unitRate).toBe(50);
  });

  it('village rate: 3 kilo at 50 per kilo is one line worth 150, not flagged', async () => {
    const result = await parseReply(
      {
        transcript: '3 kilo kele, 1 kilo kela 50 rupe',
        lines: [
          {
            rawText: '3 kilo kele, 1 kilo kela 50 rupe',
            itemText: 'kele',
            qty: 3,
            unit: 'Kg',
            unitRate: 50,
            rateUnit: 'Kg',
            spokenAmount: null,
            action: 'ADD',
          },
        ],
      },
      (base) => [keleItem(base)],
    );
    expect(result.lines).toHaveLength(1);
    const line = result.lines[0]!;
    expect(line.matchedItem?.id).toBe('item-kele');
    expect(line.parsedQty).toBe(3);
    expect(line.draftLine?.rate).toBe(50);
    expect(result.draftLines[0]!.rate * result.draftLines[0]!.qty).toBe(150);
    expect(line.status).toBe('AUTO_MATCH');
    expect(result.estimatedTotal).toBe(150);
  });

  it('a rate per kilo for an item sold per piece: 2 Kg kept as said at the spoken rate, CLARIFY', async () => {
    const result = await parseReply(
      {
        transcript: '2 kilo anda, 50 rupe kilo',
        lines: [
          {
            rawText: '2 kilo anda, 50 rupe kilo',
            itemText: 'anda',
            qty: 2,
            unit: 'Kg',
            unitRate: 50,
            rateUnit: 'Kg',
          },
        ],
      },
      (base) => [andaItem(base)],
    );
    const line = result.lines[0]!;
    expect(line.status).toBe('CLARIFY');
    // Kg is not the item's unit (Pcs): the unit is kept as said and the spoken rate applies to it; checked.
    expect(line.reason).toContain("unit differs from the item's unit");
    expect(result.estimatedTotal).toBe(100);
  });

  it('a reply whose itemText is as heard keeps the AI qty when the phrase says otherwise', async () => {
    const result = await parseReply(
      {
        transcript: '3 kilo kele',
        lines: [{ rawText: '3 kilo kele', itemText: 'kele', qty: 3, unit: 'Kg' }],
      },
      (base) => [keleItem(base)],
    );
    expect(result.lines[0]?.parsedQty).toBe(3);
  });

  it('two-part spoken total: "char char sau" gives 400 on each line', async () => {
    const result = await parseReply({
      transcript: 'do vimal do tansen char char sau rupaye',
      lines: [
        { rawText: 'do vimal', itemText: 'vimal', qty: 2, spokenAmount: 400 },
        { rawText: 'do tansen', itemText: 'tansen', qty: 2, spokenAmount: 400 },
      ],
    });
    expect(result.lines).toHaveLength(2);
    for (const line of result.lines) {
      expect(line.parsedQty).toBe(2);
      expect(line.spokenAmount).toBe(400);
    }
  });

  it('party resolution still works from the AI partyText and the khata cue', async () => {
    const result = await parseReply({
      transcript: 'ramesh ji ke khate mein 2 kilo cheeni',
      paymentMode: 'CREDIT',
      partyText: 'ramesh ji',
      lines: [{ rawText: '2 kilo cheeni', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
    });
    expect(result.party?.decision).toBe('AUTO_MATCH');
    expect(result.party?.party?.name).toBe('Ramesh Sharma');
  });
});
