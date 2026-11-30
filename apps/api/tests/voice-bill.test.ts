import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { seedDemoKiranaShop } from '../src/db/seed.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';
import { MOCK_TALLY_ITEMS } from '../src/services/tallyMasterSource.js';
import { canonicalPriceKey } from '@kirana/shared';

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

describe('mock Tally masters', () => {
  it('seeds the demo shop through the real Tally XML importer, keeping Tally aliases', async () => {
    const ctx = await demoCtx();
    expect(ctx.items.length).toBe(7 + MOCK_TALLY_ITEMS.length);
    const parle = ctx.items.find((i) => i.tallyName === 'Parle-G Biscuit 100g');
    expect(parle).toMatchObject({ gstSlab: 5, hsnCode: '1905', baseUnit: 'Pkt', sellingPrice: 10 });
    expect(parle!.aliases).toContain('parle g');
    expect(ctx.items.find((i) => i.name === 'Toor Dal Loose')?.isLooseItem).toBe(true);
    expect(ctx.parties.some((p) => p.name === 'Rajasthan Dal Mill' && p.role === 'SUPPLIER')).toBe(true);
  });
});

describe('voice bill: unknown items and spoken corrections', () => {
  it('bills items not in the catalog as new items instead of dropping them', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'chocolate 50, 2 kilo cheeni', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.draftLines).toHaveLength(2);
    // "chocolate" only fuzzily resembles "Colgate": it must not be guessed as Colgate.
    expect(res.draftLines[0]).toMatchObject({ itemId: 'new_chocolate', itemName: 'Chocolate', qty: 1, rate: 50 });
    expect(res.lines[0]).toMatchObject({ isNewItem: true, action: 'ADD' });
    expect(res.draftLines[1]).toMatchObject({ itemId: 'item-cheeni-loose', qty: 2 });
    expect(res.estimatedTotal).toBe(138);
  });

  it('keeps the old behaviour (no guessed lines) when fill mode is off, as WhatsApp uses', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder({ text: 'chocolate 50' }, ctx);
    expect(res.draftLines).toHaveLength(0);
    expect(res.lines[0]?.status).toBe('CLARIFY');
  });

  it('applies corrections inside one recording (fallback parser)', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: '2 kilo cheeni, nahi nahi 3 kilo, 2 maggi, maggi hata do, ek parle g', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.draftLines.map((l) => [l.itemName, l.qty])).toEqual([
      ['Sugar (Loose Cheeni)', 3],
      ['Parle-G Biscuit 100g', 1],
    ]);
  });

  it('returns SET / REMOVE actions that refer back to items already on the cart', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      {
        text: 'atta 2 ki jagah 5, kurkure nahi chahiye',
        fillUnresolvedLines: true,
        currentCart: [
          { itemId: 'item-atta-10kg', itemName: 'Aashirvaad Shudh Chakki Atta 10Kg', qty: 2, unit: 'Bag' },
          { itemId: 'new_kurkure', itemName: 'Kurkure', qty: 1, unit: 'Pcs' },
        ],
      },
      ctx,
    );
    expect(res.lines.map((l) => [l.action, l.targetItemId])).toEqual([
      ['SET', 'item-atta-10kg'],
      ['REMOVE', 'new_kurkure'],
    ]);
    expect(res.lines[0]?.draftLine).toMatchObject({ qty: 5, unit: 'Bag' });
    expect(res.draftLines).toHaveLength(1);
  });

  it('sends the cart to Gemini and honours its actions, consolidating same-recording corrections', async () => {
    const ctx = await demoCtx();
    let prompt = '';
    const gemini = geminiReturning(
      {
        transcript: 'cheeni 3 kilo kar do, do kurkure bees ke, lux ek... nahi do',
        lines: [
          { rawText: 'cheeni 3 kilo kar do', itemText: 'cheeni', qty: 3, unit: 'Kg', action: 'SET' },
          { rawText: 'do kurkure bees ke', itemText: 'kurkure', qty: 2, spokenAmount: 20, action: 'add' },
          { rawText: 'lux ek', itemText: 'lux sabun', qty: 1, action: 'ADD' },
          { rawText: 'nahi do', itemText: 'lux sabun', qty: 2, action: 'SET' },
        ],
      },
      (p) => (prompt = p),
    );
    const res = await gemini.parseVoiceOrder(
      {
        audioBase64: Buffer.from('fake').toString('base64'),
        mimeType: 'audio/m4a',
        fillUnresolvedLines: true,
        currentCart: [{ itemId: 'item-cheeni-loose', itemName: 'Sugar (Loose Cheeni)', qty: 1, unit: 'Kg' }],
      },
      ctx,
    );
    expect(prompt).toContain('ALREADY on the bill');
    expect(prompt).toContain('Sugar (Loose Cheeni): 1 Kg');
    expect(res.lines.map((l) => [l.action, l.draftLine?.itemName, l.draftLine?.qty])).toEqual([
      ['SET', 'Sugar (Loose Cheeni)', 3],
      ['ADD', 'Kurkure', 2],
      ['ADD', 'Lux International Soap 100g', 2],
    ]);
    expect(res.lines[1]?.draftLine).toMatchObject({ itemId: 'new_kurkure', rate: 10 });
  });
});

describe('voice bill over HTTP: new items are saved to inventory when billed', () => {
  let app: FastifyInstance;
  let token = '';
  const base = `/api/shops/${DEMO_SHOP_ID}`;
  const auth = () => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ({ app } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
      logger: false,
    }));
    await app.ready();
    const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
    const verify = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone: DEMO_OWNER_PHONE, otp: otp.json().devOtp, deviceId: 'counter-v', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
    });
    token = verify.json().token;
  });

  afterAll(async () => {
    await app.close();
  });

  it('parse-voice fills unknown items on counter bills and accepts the current cart', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/ai/parse-voice`,
      headers: auth(),
      payload: {
        text: 'kaju 200, maggi hata do',
        currentCart: [{ itemId: 'item-maggi-70g', itemName: 'Maggi 2-Minute Noodles 70g', qty: 2, unit: 'Pkt' }],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const lines = res.json().parsed.lines as Array<{ action: string; targetItemId?: string; isNewItem?: boolean }>;
    expect(lines).toEqual([
      expect.objectContaining({ action: 'ADD', targetItemId: 'new_kaju', isNewItem: true }),
      expect.objectContaining({ action: 'REMOVE', targetItemId: 'item-maggi-70g' }),
    ]);
    expect(res.json().draft.lines).toHaveLength(1);
  });

  it('finalizing a bill with a new item creates it (gstPending) and Tally preflight asks for its GST', async () => {
    const sync = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(),
      payload: {
        invoices: [
          {
            clientEventId: '22222222-2222-4222-8222-222222222222',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [
              {
                itemId: 'new_kaju',
                itemName: 'Kaju',
                qty: 1,
                unit: 'Pcs',
                rate: 200,
                isTaxInclusive: true,
                gstSlab: 5,
              },
            ],
          },
        ],
      },
    });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json().results[0].invoice.grandTotal).toBe(200);

    const item = await app.inject({ method: 'GET', url: `${base}/items/new_kaju`, headers: auth() });
    expect(item.statusCode, item.body).toBe(200);
    expect(item.json().item ?? item.json()).toMatchObject({ name: 'Kaju', gstPending: true, sellingPrice: 200 });

    const preflight = await app.inject({ method: 'GET', url: `${base}/tally/preflight`, headers: auth() });
    const pending = preflight.json().pendingGstItems as Array<{ id?: string; itemId?: string }>;
    expect(pending.some((p) => (p.id ?? p.itemId) === 'new_kaju')).toBe(true);
  });
});

describe('voice bill: qty x rate = amount', () => {
  const SARIYA_TRANSCRIPT = {
    transcript: 'Mahendra ji Jain ke khate mein 16mm sariya 2 kilo 10000 rupaye, 12mm sariya 5 kilo 10000 rupaye',
    partyText: 'Mahendra ji Jain',
    lines: [
      { rawText: '16mm sariya 2 kilo 10000 rupaye', itemText: '16mm sariya', qty: 2, unit: 'Kg', spokenAmount: 10000, unitRate: 5000 },
      { rawText: '12mm sariya 5 kilo 10000 rupaye', itemText: '12mm sariya', qty: 5, unit: 'Kg', spokenAmount: 10000, unitRate: 2000 },
      { rawText: 'sugar loose 2 kilo', itemText: 'sugar loose', qty: 2, unit: 'Kg' },
      { rawText: 'peda bunni 200 rupaye', itemText: 'peda bunni', spokenAmount: 200 },
    ],
  };

  it('bills the real sariya transcript as 4 lines, each sariya line totalling its spoken amount', async () => {
    const res = await geminiReturning(SARIYA_TRANSCRIPT).parseVoiceOrder(
      { text: SARIYA_TRANSCRIPT.transcript, fillUnresolvedLines: true },
      await demoCtx(),
    );
    expect(res.lines).toHaveLength(4);
    const [sariya16, sariya12] = res.lines;
    expect(sariya16!.draftLine).toMatchObject({ qty: 2, rate: 5000 });
    expect(sariya12!.draftLine).toMatchObject({ qty: 5, rate: 2000 });
    expect(round(sariya16!.draftLine!.qty * sariya16!.draftLine!.rate)).toBe(10000);
    expect(round(sariya12!.draftLine!.qty * sariya12!.draftLine!.rate)).toBe(10000);
    expect(sariya16!.reason).not.toMatch(/said/);
    expect(sariya12!.reason).not.toMatch(/said/);
    // Not auto-set: a name not in the shop is never a customer without the owner's confirmation.
    expect(res.party?.spokenName).toBe('Mahendra ji Jain');
    expect(res.party?.decision).not.toBe('AUTO_MATCH');
  });

  it('flags a qty x rate mismatch as a checked guess and keeps the line', async () => {
    const [line] = (await geminiReturning({
      transcript: 't',
      lines: [{ rawText: '16mm sariya 2 kilo 50 rupaye 500', itemText: '16mm sariya', qty: 2, unit: 'Kg', unitRate: 50, spokenAmount: 500 }],
    }).parseVoiceOrder({ text: 't', fillUnresolvedLines: true }, await demoCtx())).lines;
    expect(line).toMatchObject({ status: 'CLARIFY' });
    expect(line!.reason).toContain('said ₹500 but 2 × ₹50 = ₹100');
    expect(line!.draftLine).toMatchObject({ qty: 2, rate: 50 });
    expect(round(line!.draftLine!.qty * line!.draftLine!.rate)).toBe(100);
  });

  it('derives qty from amount / rate when only the rate and amount were said', async () => {
    const [line] = (await geminiReturning({
      transcript: 't',
      lines: [{ rawText: '16mm sariya 10000 rupaye 5000 kilo', itemText: '16mm sariya', unitRate: 5000, spokenAmount: 10000 }],
    }).parseVoiceOrder({ text: 't', fillUnresolvedLines: true }, await demoCtx())).lines;
    expect(line!.draftLine).toMatchObject({ qty: 2, rate: 5000 });
    expect(line!.status).toBe('UNKNOWN');
    expect(line!.reason).not.toMatch(/said/);
  });

  it('flags a new item whose rate is far from the usual benchmark price', async () => {
    const ctx = await demoCtx();
    const benchmarks = [
      {
        id: 'bm-12mm',
        canonicalKey: canonicalPriceKey('12mm sariya', 'Kg'),
        unit: 'Kg',
        avgSellingPrice: 60,
        minPrice: 55,
        maxPrice: 65,
        shopCount: 3,
        sampleCount: 9,
      },
    ];
    const parse = (bms: typeof benchmarks) =>
      geminiReturning(SARIYA_TRANSCRIPT).parseVoiceOrder(
        { text: SARIYA_TRANSCRIPT.transcript, fillUnresolvedLines: true },
        { ...ctx, benchmarks: bms },
      );
    const flagged = (await parse(benchmarks)).lines[1]!;
    expect(flagged.status).toBe('CLARIFY');
    expect(flagged.reason).toContain('usual ~₹60/Kg');
    expect(flagged.draftLine).toMatchObject({ qty: 5, rate: 2000 });

    const unflagged = (await parse([])).lines[1]!;
    expect(unflagged.reason).not.toMatch(/usual/);
    expect(unflagged.status).toBe('UNKNOWN');
  });
});

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

describe('loose goods: "one <item> ₹amount" from Gemini', () => {
  const parse = async (lines: unknown[]) =>
    (await geminiReturning({ transcript: 't', lines }).parseVoiceOrder(
      { text: 't', fillUnresolvedLines: true },
      await demoCtx(),
    )).draftLines;

  it('derives weight from the amount when only "one" was said, but respects a spoken kilo', async () => {
    const [byAmount] = await parse([{ rawText: 'one sugar 500', itemText: 'sugar', qty: 1, unit: null, spokenAmount: 500 }]);
    expect(byAmount).toMatchObject({ qty: 11.364, unit: 'Kg', rate: 44, overrideLineTotal: 500 });
    const [byWeight] = await parse([{ rawText: '1 kilo sugar 500', itemText: 'sugar', qty: 1, unit: 'Kg', spokenAmount: 500 }]);
    expect(byWeight).toMatchObject({ qty: 1, rate: 500 });
  });
});

describe('voice bill: one spoken item is never billed twice', () => {
  const parseLines = async (lines: unknown[], ctx?: ShopCatalogContext) =>
    geminiReturning({ transcript: 't', lines }).parseVoiceOrder(
      { text: 't', fillUnresolvedLines: true },
      ctx ?? (await demoCtx()),
    );

  it('collapses a Devanagari and a Latin copy of the same line into one line', async () => {
    const res = await parseLines([
      { rawText: 'चीनी 2 kilo', itemText: 'चीनी', qty: 2, unit: 'Kg' },
      { rawText: 'cheeni 2 kilo', itemText: 'cheeni', qty: 2, unit: 'Kg' },
    ]);
    expect(res.lines).toHaveLength(1);
    expect(res.draftLines).toEqual([expect.objectContaining({ itemId: 'item-cheeni-loose', qty: 2 })]);
  });

  it('collapses a Devanagari chai line with its English tea copy', async () => {
    const res = await parseLines([
      { rawText: 'चाय 1 pkt', itemText: 'चाय', qty: 1, unit: 'Pkt' },
      { rawText: 'tea 1 pkt', itemText: 'tea', qty: 1, unit: 'Pkt' },
    ]);
    expect(res.lines).toHaveLength(1);
  });

  it('keeps two same-script mentions of the same item as two lines', async () => {
    const res = await parseLines([
      { rawText: 'maggi', itemText: 'maggi', qty: 1, unit: 'Pkt' },
      { rawText: 'maggi', itemText: 'maggi', qty: 1, unit: 'Pkt' },
    ]);
    expect(res.lines).toHaveLength(2);
  });

  it('does not collapse different-script lines with different quantities', async () => {
    const res = await parseLines([
      { rawText: 'चीनी 2 kilo', itemText: 'चीनी', qty: 2, unit: 'Kg' },
      { rawText: 'cheeni 3 kilo', itemText: 'cheeni', qty: 3, unit: 'Kg' },
    ]);
    expect(res.lines).toHaveLength(2);
  });
});

describe('voice bill: a bare generic word is not silently matched to a branded item', () => {
  const teaCtx = async (aliases: string[] = []): Promise<ShopCatalogContext> => {
    const ctx = await demoCtx();
    const items = ctx.items.map((i) =>
      i.name.toLowerCase().includes('tata tea') || i.tallyName?.toLowerCase().includes('tata tea')
        ? { ...i, aliases: [...i.aliases, ...aliases] }
        : i,
    );
    return { ...ctx, items };
  };

  it('"tea" against "Tata Tea" is a best guess flagged for check, not AUTO_MATCH', async () => {
    const ctx = await teaCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'tea 2 pkt', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines[0]).toMatchObject({ status: 'CLARIFY', clarificationType: 'ITEM_AMBIGUOUS' });
    expect(res.lines[0]?.reason).toMatch(/^Best guess for "tea"/);
    expect(res.lines[0]?.itemCandidates[0]?.itemName).toMatch(/Tata Tea/);
    expect(res.draftLines[0]).toMatchObject({ qty: 2 });
  });

  it('"tea" stays AUTO_MATCH when the shop taught the alias "tea" on that item', async () => {
    const ctx = await teaCtx(['tea']);
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'tea 2 pkt', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines[0]?.status).toBe('AUTO_MATCH');
  });

  it('brand words keep their behaviour: "maggi" still AUTO_MATCH', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'maggi 2', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines[0]?.status).toBe('AUTO_MATCH');
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-maggi-70g', qty: 2 });
  });
});

describe('server refuses to bill an unverified draft', () => {
  it('lists unclear items, the unconfirmed customer and new items', async () => {
    const { draftVerificationChecks } = await import('../src/services/billing.js');
    expect(
      draftVerificationChecks({
        partyId: undefined,
        clarificationMeta: { rawPartyText: 'shrma ji', lineClarifications: [{ lineIndex: 1, candidateItemIds: [], status: 'CLARIFY' }] },
        lines: [
          { itemId: 'new_kurkure', itemName: 'Kurkure', qty: 2, unit: 'Pcs', rate: 10, isTaxInclusive: true, gstSlab: 12 },
          { itemId: 'item-maggi-70g', itemName: 'Maggi', qty: 1, unit: 'Pkt', rate: 0, isTaxInclusive: true, gstSlab: 12 },
        ],
      } as never),
    ).toEqual(['1 unclear item to pick', 'customer "shrma ji" to confirm', 'Kurkure (new item)', 'Maggi (no price)']);
  });
});

describe('voice bill: spoken weight vs pack items and alternate units', () => {
  async function parseOne(text: string) {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text, fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines).toHaveLength(1);
    return { line: res.lines[0]!, draft: res.draftLines[0]! };
  }

  it('keeps a spoken "5 kilo" as 5 Kg on a 10Kg atta bag (Bag item), checked, never 0.5 Bag', async () => {
    const { line, draft } = await parseOne('atta 5 kilo');
    expect(draft).toMatchObject({ itemName: 'Aashirvaad Shudh Chakki Atta 10Kg', qty: 5, unit: 'Kg', conversionFactor: 1, baseQty: 5, baseUnit: 'Bag' });
    expect(line.status).toBe('CLARIFY');
    expect(line.reason).toMatch(/unit differs from the item's unit/);
  });

  it('keeps "20 kilo" of the 10Kg atta bag as 20 Kg, checked, never 2 Bag', async () => {
    const { line, draft } = await parseOne('atta 20 kilo');
    expect(draft).toMatchObject({ qty: 20, unit: 'Kg', conversionFactor: 1, baseQty: 20 });
    expect(line.status).toBe('CLARIFY');
  });

  it('keeps "3 kilo" of the atta bag as 3 Kg, checked', async () => {
    const { line, draft } = await parseOne('atta 3 kilo');
    expect(draft).toMatchObject({ qty: 3, unit: 'Kg', conversionFactor: 1, baseQty: 3 });
    expect(line.status).toBe('CLARIFY');
  });

  it('keeps "2 kilo" of the 1Kg Surf pack as 2 Kg, checked, never 2 Pkt', async () => {
    const { line, draft } = await parseOne('surf 2 kilo');
    expect(draft).toMatchObject({ itemName: 'Surf Excel Easy Wash 1Kg', qty: 2, unit: 'Kg', conversionFactor: 1, baseQty: 2 });
    expect(line.status).toBe('CLARIFY');
  });

  it('keeps a spoken bori as Bag on a Kg item with no Bag alternate: "1 bori cheeni"', async () => {
    const ctx = await demoCtx();
    // Strip alternates from Kg items so the Kg item has no Bag unit of its own.
    ctx.items = ctx.items.map((i) => (i.baseUnit === 'Kg' ? { ...i, alternateUnits: [] } : i));
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: '1 bori cheeni', fillUnresolvedLines: true },
      ctx,
    );
    const draft = res.draftLines[0]!;
    expect(draft).toMatchObject({ qty: 1, unit: 'Bag', conversionFactor: 1, baseQty: 1, baseUnit: 'Kg' });
    expect(res.lines[0]?.status).toBe('CLARIFY');
    expect(res.lines[0]?.reason).toMatch(/unit differs from the item's unit/);
  });

  it("bills \"2 box maggi\" at the item's own Box alternate price (unchanged)", async () => {
    const ctx = await demoCtx();
    const item = ctx.items.find((i) => i.alternateUnits?.some((a) => a.unit === 'Box'))!;
    const box = item.alternateUnits!.find((a) => a.unit === 'Box')!;
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: `2 box ${item.name.split(' ')[0]}`, fillUnresolvedLines: true },
      ctx,
    );
    expect(res.draftLines[0]).toMatchObject({ qty: 2, unit: 'Box', conversionFactor: box.conversionFactor, baseUnit: item.baseUnit });
    expect(res.lines[0]?.status).toBe('AUTO_MATCH');
  });

  it('uses the item\'s Carton alternate (1 Carton = 48 Pkt) for "ek parle g carton"', async () => {
    const { line, draft } = await parseOne('ek parle g carton');
    expect(draft).toMatchObject({ itemName: 'Parle-G Biscuit 100g', qty: 1, unit: 'Carton', conversionFactor: 48, baseQty: 48, baseUnit: 'Pkt' });
    expect(draft.rate).toBe(480);
    expect(line.status).toBe('AUTO_MATCH');
  });

  it('strips a Hindi linker before the pack word: "ek parle g ka carton"', async () => {
    const { draft } = await parseOne('ek parle g ka carton');
    expect(draft).toMatchObject({ itemName: 'Parle-G Biscuit 100g', unit: 'Carton', conversionFactor: 48 });
  });
});

describe('voice bill: per-unit rate spoken with the item is not an amount and not part of the name', () => {
  async function parseText(text: string) {
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text, fillUnresolvedLines: true },
      await demoCtx(),
    );
    return { res, draft: res.draftLines[0]! };
  }

  it('"kaju 250 gram 1000 rupaye kilo": new item "Kaju", 0.25 Kg at 1000, total 250', async () => {
    const { res, draft } = await parseText('kaju 250 gram 1000 rupaye kilo');
    expect(res.lines).toHaveLength(1);
    expect(draft).toMatchObject({ itemId: 'new_kaju', itemName: 'Kaju', qty: 0.25, unit: 'Kg', rate: 1000 });
    expect(draft.overrideLineTotal).toBeUndefined();
    expect(round3(draft.qty * draft.rate)).toBe(250);
  });

  it('"cheeni 2 kilo 44 rupaye kilo": Sugar 2 Kg at 44', async () => {
    const { draft } = await parseText('cheeni 2 kilo 44 rupaye kilo');
    expect(draft).toMatchObject({ itemId: 'item-cheeni-loose', qty: 2, unit: 'Kg', rate: 44 });
  });

  it('"do kilo cheeni 44 ke bhav se": 2 Kg at 44', async () => {
    const { draft } = await parseText('do kilo cheeni 44 ke bhav se');
    expect(draft).toMatchObject({ itemId: 'item-cheeni-loose', qty: 2, unit: 'Kg', rate: 44 });
  });

  it('"chawal 3 kilo, 60 rupees per kg": 3 Kg at 60, rate kept out of the name', async () => {
    const { res } = await parseText('chawal 3 kilo, 60 rupees per kg');
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ qty: 3, unit: 'Kg', rate: 60 });
    expect(res.draftLines[0]!.itemName).not.toMatch(/\d|kilo|rupees|per/i);
  });

  it('"badam aadha kilo 800 kilo wala": 0.5 Kg at 800', async () => {
    const { draft } = await parseText('badam aadha kilo 800 kilo wala');
    expect(draft).toMatchObject({ itemName: 'Badam Almond Loose', qty: 0.5, unit: 'Kg', rate: 800 });
  });

  it('"50 rupaye ki cheeni" stays a total amount: qty from the shop rate, line total 50', async () => {
    const { draft } = await parseText('50 rupaye ki cheeni');
    expect(draft).toMatchObject({ itemId: 'item-cheeni-loose', unit: 'Kg', rate: 44, overrideLineTotal: 50 });
    expect(round3(draft.qty)).toBe(1.136);
  });

  it('"kaju 200" (a plain amount) is unchanged: new item at 200 total', async () => {
    const { draft } = await parseText('kaju 200');
    expect(draft).toMatchObject({ itemName: 'Kaju', qty: 1, rate: 200 });
  });

  it('fake Gemini returning the price in the item text: still a clean name at the rate', async () => {
    const res = await geminiReturning({
      transcript: 'kaju 1000 rupaye kilo',
      lines: [
        {
          rawText: 'kaju 250 gram 1000 rupaye kilo',
          itemText: 'kaju 1000 rupaye kilo',
          qty: 0.25,
          unit: 'Kg',
          spokenAmount: null,
          unitRate: null,
        },
      ],
    }).parseVoiceOrder(
      { text: 'kaju 250 gram 1000 rupaye kilo', fillUnresolvedLines: true },
      await demoCtx(),
    );
    expect(res.draftLines[0]).toMatchObject({ itemId: 'new_kaju', itemName: 'Kaju', qty: 0.25, unit: 'Kg', rate: 1000 });
  });
});

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

describe('voice bill: sizes, bottles and customer names said without a comma', () => {
  async function parseAll(text: string) {
    const ctx = await demoCtx();
    return new GeminiService({ apiKey: '' }).parseVoiceOrder({ text, fillUnresolvedLines: true }, ctx);
  }

  it('"16 mm area" keeps the size in the product name, not as a quantity of "mm"', async () => {
    const res = await parseAll('16 mm area');
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]!.status).not.toBe('AUTO_MATCH');
    expect(res.draftLines[0]).toMatchObject({ qty: 1, unit: 'Pcs' });
    expect(res.draftLines[0]!.itemName).toMatch(/^16 mm area$/i);
  });

  it('"2 bottle maggi" reads 2 as a count of bottles/packets, not as part of the name', async () => {
    const res = await parseAll('2 bottle maggi');
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-maggi-70g', qty: 2 });
  });

  it('a customer said at the end of a clause, without a comma, is set and removed from the item', async () => {
    const res = await parseAll('2 kilo cheeni Ramesh ji ke khate mein');
    expect(res.party).toMatchObject({ decision: 'AUTO_MATCH' });
    expect(res.lines[0]!.status).toBe('AUTO_MATCH');
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-cheeni-loose', qty: 2, unit: 'Kg' });
  });

  it('an ambiguous name at the end ("Suresh ke khate mein") is a customer suggestion, never an item', async () => {
    const res = await parseAll('maggi 2 Suresh ke khate mein');
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-maggi-70g', qty: 2 });
    expect(JSON.stringify(res.lines)).not.toMatch(/suresh ke khate/i);
    expect(res.party?.decision).not.toBe('UNKNOWN');
  });

  it('"500 ml oil 2 bottle" is 2 bottles of 500 ml oil, not 0.5 litre', async () => {
    const res = await parseAll('500 ml oil 2 bottle');
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ qty: 2 });
    expect(res.draftLines[0]!.itemName).toMatch(/500 ml oil/i);
    expect(res.lines[0]!.status).not.toBe('AUTO_MATCH');
  });

  it('a party name Gemini returns as an item line becomes a customer suggestion, not an item', async () => {
    const lines = [
      {
        rawText: 'maggi 2 Maheshwari Wholesale Traders',
        itemText: 'Maheshwari Wholesale Traders',
        qty: 2,
        unit: null,
        spokenAmount: null,
        unitRate: null,
      },
      { rawText: 'maggi 2', itemText: 'maggi', qty: 2, unit: null, spokenAmount: null, unitRate: null },
    ];
    const res = await geminiReturning({ transcript: 'maggi 2 Maheshwari Wholesale Traders', lines }).parseVoiceOrder(
      { text: 'maggi 2 Maheshwari Wholesale Traders', fillUnresolvedLines: true },
      await demoCtx(),
    );
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-maggi-70g', qty: 2 });
    expect(JSON.stringify(res.draftLines)).not.toMatch(/Maheshwari/i);
    expect(res.party?.decision).not.toBe('UNKNOWN');
  });
});
