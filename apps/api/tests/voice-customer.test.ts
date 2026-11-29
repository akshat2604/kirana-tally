import { describe, expect, it } from 'vitest';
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
