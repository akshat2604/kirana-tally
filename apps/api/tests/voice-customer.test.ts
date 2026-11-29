import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { seedDemoKiranaShop } from '../src/db/seed.js';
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

function geminiReturning(body: unknown): GeminiService {
  const fetchFn = (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  return new GeminiService({ apiKey: 'test-key', fetchFn });
}

describe('customer cue phrases and spokenName', () => {
  const parse = async (body: unknown, text: string) =>
    geminiReturning(body).parseVoiceOrder({ text, fillUnresolvedLines: true }, await demoCtx());

  it('keeps the spoken name for "<name> customer name" and "party name <name>" cues', async () => {
    const suffix = await parse(
      { transcript: 't', partyText: 'Mahendra ji Jain customer name', lines: [{ rawText: 'cheeni 2 kilo', itemText: 'cheeni', qty: 2, unit: 'Kg' }] },
      'cheeni 2 kilo, Mahendra ji Jain customer name',
    );
    expect(suffix.party?.spokenName).toBe('Mahendra ji Jain');
    expect(suffix.party?.decision).not.toBe('AUTO_MATCH');
    const prefix = await parse({ transcript: 't', partyText: 'party name Mahendra ji Jain', lines: [] }, 't');
    expect(prefix.party).toMatchObject({ spokenName: 'Mahendra ji Jain' });
  });

  it('returns spokenName for a name heard by the deterministic extractor, without auto-creating a party', async () => {
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'naam Mahendra ji Jain, 2 kilo cheeni', fillUnresolvedLines: true },
      await demoCtx(),
    );
    expect(res.party?.spokenName).toBe('Mahendra ji Jain');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.decision).not.toBe('AUTO_MATCH');
  });
});

describe('voice bill: a customer name is never lost to a look-alike item or a weak party match', () => {
  const parse = async (partyText: string, transcript: string) =>
    geminiReturning({
      transcript,
      partyText,
      lines: [
        { rawText: 'sawla 2 kilo', itemText: 'sawla', qty: 2, unit: 'Kg' },
        { rawText: 'lehsun 120 rupaye', itemText: 'lehsun', spokenAmount: 120 },
      ],
    }).parseVoiceOrder({ transcript, fillUnresolvedLines: true }, await demoCtx());

  it('"Amni Jain" (Gemini partyText) keeps the spoken name as UNKNOWN, never dropped', async () => {
    const res = await parse('Amni Jain', 'amni jain sawla 2 kilo lehsun 120 rupaye');
    expect(res.party).toMatchObject({ decision: 'UNKNOWN', spokenName: 'Amni Jain', candidates: [] });
    expect(res.party?.party).toBeUndefined();
    expect(res.draftStatus).toBe('PENDING_CLARIFICATION');
  });

  it('"Mahendra ji Jain" drops look-alike candidates scoring below 0.6 and keeps the spoken name', async () => {
    const res = await parse('Mahendra ji Jain', 'Mahendra ji Jain ke liye sawla 2 kilo lehsun 120 rupaye');
    expect(res.party?.spokenName).toBe('Mahendra ji Jain');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.candidates.every((c) => c.score >= 0.6)).toBe(true);
  });
});

describe('voice bill: one item under two names is one line', () => {
  const parseLines = async (lines: unknown[]) =>
    geminiReturning({ transcript: 't', lines }).parseVoiceOrder(
      { text: 't', fillUnresolvedLines: true },
      await demoCtx(),
    );

  it('collapses "cheeni 2 kg" and "sugar 2 kg" (same item, same qty and unit) into one line', async () => {
    const res = await parseLines([
      { rawText: 'cheeni 2 kilo', itemText: 'cheeni', qty: 2, unit: 'Kg' },
      { rawText: 'sugar 2 kilo', itemText: 'sugar', qty: 2, unit: 'Kg' },
    ]);
    expect(res.lines).toHaveLength(1);
    expect(res.draftLines).toEqual([expect.objectContaining({ itemId: 'item-cheeni-loose', qty: 2 })]);
  });

  it('keeps two lines for the same item when the rupee amounts differ', async () => {
    const res = await parseLines([
      { rawText: 'cheeni 500 ki', itemText: 'cheeni', spokenAmount: 500 },
      { rawText: 'cheeni ki bori 5000', itemText: 'cheeni ki bori', spokenAmount: 5000 },
    ]);
    expect(res.lines).toHaveLength(2);
  });

  it('keeps two identical spoken lines as two lines', async () => {
    const res = await parseLines([
      { rawText: 'sugar 2 kilo', itemText: 'sugar', qty: 2, unit: 'Kg' },
      { rawText: 'sugar 2 kilo', itemText: 'sugar', qty: 2, unit: 'Kg' },
    ]);
    expect(res.lines).toHaveLength(2);
  });

  it('tells Gemini in the prompt that each item appears once, under any name', async () => {
    const prompts: string[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const req = JSON.parse(String(init?.body)) as { contents: Array<{ parts: Array<{ text?: string }> }> };
      prompts.push(req.contents[0]!.parts.map((p) => p.text ?? '').join('\n'));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ transcript: 't', lines: [] }) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;
    await new GeminiService({ apiKey: 'test-key', fetchFn }).parseVoiceOrder({ text: 'maggi' }, await demoCtx());
    expect(prompts[0]).toContain('Each item appears ONCE in lines.');
    expect(prompts[0]).toContain('Never output the same item again under another name, synonym, translation or spelling');
  });
});

describe('voice bill: the customer is set only with a cue word or an exact name', () => {
  const parseVoice = async (transcript: string, partyText: string | null, lines: unknown[]) =>
    geminiReturning({ transcript, partyText, lines }).parseVoiceOrder(
      { transcript, fillUnresolvedLines: true },
      await demoCtx(),
    );
  const cheeni = { rawText: '2 kilo cheeni', itemText: 'cheeni', qty: 2, unit: 'Kg' };

  it('auto-sets the customer when a cue word (ke khate mein) and a strong match are both present', async () => {
    const res = await parseVoice('Ramesh ji ke khate mein 2 kilo cheeni', 'Ramesh ji', [cheeni]);
    expect(res.party).toMatchObject({ decision: 'AUTO_MATCH', party: expect.objectContaining({ name: 'Ramesh Sharma' }) });
    expect(res.lines.map((l) => l.itemText)).toEqual(['cheeni']);
  });

  it('auto-sets the customer when the full spoken name is exactly the party name, with no cue', async () => {
    const res = await parseVoice('Ramesh Sharma 2 kilo cheeni', 'Ramesh Sharma', [cheeni]);
    expect(res.party).toMatchObject({ decision: 'AUTO_MATCH', party: expect.objectContaining({ name: 'Ramesh Sharma' }) });
  });

  it('a weak name with no cue word is only a suggestion, never auto-set', async () => {
    const res = await parseVoice('Ramesh 2 kilo cheeni', 'Ramesh', [cheeni]);
    expect(res.party?.decision).toBe('CLARIFY');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.candidates.map((c) => c.partyName)).toContain('Ramesh Sharma');
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftStatus).toBe('PENDING_CLARIFICATION');
  });

  it('an ambiguous "Sharma" with no cue is a suggestion naming both Sharmas (typed text, fallback parser)', async () => {
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'Sharma, 2 kilo cheeni' },
      await demoCtx(),
    );
    expect(res.party?.decision).toBe('CLARIFY');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.candidates.map((c) => c.partyName)).toEqual(
      expect.arrayContaining(['Ramesh Sharma', 'Suresh Sharma']),
    );
    expect(res.lines.map((l) => l.itemText)).toEqual(['cheeni']);
  });

  it('typed "Ramesh ji ke khate mein" sets the customer through the fallback parser', async () => {
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'Ramesh ji ke khate mein 2 kilo cheeni' },
      await demoCtx(),
    );
    expect(res.party).toMatchObject({ decision: 'AUTO_MATCH', party: expect.objectContaining({ name: 'Ramesh Sharma' }) });
    expect(res.lines.map((l) => l.itemText)).toEqual(['cheeni']);
  });

  it('a spoken word that is also an item stays an item and never becomes the customer', async () => {
    const res = await parseVoice('cheeni ji 2 kilo', 'cheeni', [cheeni]);
    expect(res.party).toBeNull();
    expect(res.draftLines).toEqual([expect.objectContaining({ itemId: 'item-cheeni-loose', qty: 2 })]);
  });
});

describe('voice bill: a customer name that only sounds like an item is not a line', () => {
  it('"maggi 2, Suresh" is one maggi line and Suresh Sharma as a suggestion, never Saras Desi Ghee', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'maggi 2, Suresh', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]).toMatchObject({ status: 'AUTO_MATCH' });
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ qty: 2 });
    expect(res.draftLines.some((l) => /ghee/i.test(l.itemName))).toBe(false);
    expect(res.party?.decision).toBe('CLARIFY');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.candidates.map((c) => c.partyName)).toContain('Suresh Sharma');
  });
});

describe('voice bill: explicit customer labels', () => {
  it('"atta 1, customer Ramesh Sharma" auto-sets Ramesh Sharma with the label as the cue', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'atta 1, customer Ramesh Sharma', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.party).toMatchObject({ decision: 'AUTO_MATCH', party: expect.objectContaining({ name: 'Ramesh Sharma' }) });
    expect(res.lines.map((l) => l.itemText)).toEqual(['atta']);
  });

  it('an ambiguous name with a label stays a suggestion whose candidates carry id and name for the app', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'atta 1, grahak Sharma', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.party?.decision).toBe('CLARIFY');
    expect(res.party?.party).toBeUndefined();
    expect(res.party?.candidates.length).toBeGreaterThanOrEqual(2);
    expect(res.party?.candidates[0]).toMatchObject({ partyName: expect.any(String), partyId: expect.any(String) });
  });
});

describe('voice bill: "chai patti" is a generic phrase', () => {
  it('"chai patti 1" is a checked best guess for Tata Tea, not AUTO_MATCH', async () => {
    const ctx = await demoCtx();
    const res = await new GeminiService({ apiKey: '' }).parseVoiceOrder(
      { text: 'chai patti 1', fillUnresolvedLines: true },
      ctx,
    );
    expect(res.lines[0]).toMatchObject({ status: 'CLARIFY', clarificationType: 'ITEM_AMBIGUOUS' });
    expect(res.draftLines[0]).toMatchObject({ itemName: 'Tata Tea Premium 250g', qty: 1 });
  });
});

describe('POST /ai/parse-voice: party suggestions for the app', () => {
  let app: FastifyInstance;
  let token = '';
  const base = `/api/shops/${DEMO_SHOP_ID}`;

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

  it('"maggi 2, Suresh" returns Suresh Sharma as a candidate with id and name, and one maggi line', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/ai/parse-voice`,
      headers: { authorization: `Bearer ${token}` },
      payload: { text: 'maggi 2, Suresh' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const parsed = res.json().parsed as {
      party: { decision: string; candidates: Array<{ partyId: string; partyName: string }> } | null;
      lines: Array<{ itemText?: string }>;
    };
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.party?.decision).toBe('CLARIFY');
    expect(parsed.party?.candidates).toEqual(
      expect.arrayContaining([expect.objectContaining({ partyName: 'Suresh Sharma', partyId: expect.any(String) })]),
    );
  });
});
