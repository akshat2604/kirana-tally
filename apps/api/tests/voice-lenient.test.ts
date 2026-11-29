import { describe, expect, it } from 'vitest';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, readGeminiExtraction } from '../src/services/gemini.js';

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

async function parseReply(reply: unknown) {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
  const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(text) });
  return gemini.parseVoiceOrder(
    { audioBase64: Buffer.from('fake-ogg-audio').toString('base64'), mimeType: 'audio/ogg' },
    { shop, items, parties, benchmarks },
  );
}

const GOOD_LINE = { rawText: '2 kilo cheeni', itemText: 'cheeni', qty: 2, unit: 'Kg' };

describe('Gemini reply is read field by field (spec 4.2)', () => {
  it.each([
    [
      'qty 0 on the bad line',
      { rawText: 'do kilo atta', itemText: 'atta', qty: 0 },
    ],
    [
      'text instead of a number for qty',
      { rawText: 'do kilo atta', itemText: 'atta', qty: 'do' },
    ],
    [
      'an empty rawText line with no other fields',
      { rawText: '' },
    ],
  ])('keeps the good line when the bad line has %s', async (_label, badLine) => {
    const result = await parseReply({
      transcript: '2 kilo cheeni, do kilo atta',
      lines: [GOOD_LINE, badLine],
    });
    expect(result.lines.some((l) => l.itemText === 'cheeni')).toBe(true);
    expect(result.lines.find((l) => l.itemText === 'cheeni')?.parsedQty).toBe(2);
  });

  it('keeps the good line when a top-level field is an unknown payment word', async () => {
    const result = await parseReply({
      transcript: '2 kilo cheeni, nakad',
      paymentMode: 'NAKAD',
      lines: [GOOD_LINE],
    });
    expect(result.lines.some((l) => l.itemText === 'cheeni')).toBe(true);
    expect(result.paymentMode).toBe('CASH');
  });

  it('ignores a date that is not YYYY-MM-DD and keeps the good line', async () => {
    const result = await parseReply({
      transcript: '2 kilo cheeni',
      invoiceDate: '29/11/2026',
      lines: [GOOD_LINE],
    });
    expect(result.lines.some((l) => l.itemText === 'cheeni')).toBe(true);
    expect(result.invoiceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.invoiceDate).not.toBe('29/11/2026');
  });

  it('accepts a numeric string quantity as a number', async () => {
    const result = await parseReply({
      transcript: '2 kilo cheeni',
      lines: [{ rawText: '2 kilo cheeni', itemText: 'cheeni', qty: '2', unit: 'Kg' }],
    });
    expect(result.lines.find((l) => l.itemText === 'cheeni')?.parsedQty).toBe(2);
  });

  it('an empty bad line adds nothing to unreadText', async () => {
    const result = await parseReply({
      transcript: '2 kilo cheeni',
      lines: [GOOD_LINE, { rawText: '' }],
    });
    expect(result.unreadText).toEqual([]);
  });

  it('a line with no usable item, qty, rate or total becomes an unreadText entry', async () => {
    const result = await parseReply({
      transcript: '2 kilo cheeni, do kilo',
      lines: [GOOD_LINE, { rawText: 'do kilo', qty: 'do' }],
    });
    expect(result.lines.some((l) => l.rawText === 'do kilo')).toBe(false);
    expect(result.unreadText).toEqual(['do kilo']);
  });

  it('a reply that is not JSON becomes one unreadText entry, with no lines and no throw', async () => {
    const result = await parseReply('Transcript: do kilo cheeni');
    expect(result.lines).toEqual([]);
    expect(result.unreadText).toEqual(['Transcript: do kilo cheeni']);
  });

  it('readGeminiExtraction never throws for an object with bad fields', () => {
    const extraction = readGeminiExtraction({
      transcript: 42,
      voucherType: 'BANANA',
      lines: [null, 'x', { rawText: 'a', qty: -3, spokenAmount: 'abc' }],
      unreadText: ['left over'],
    });
    expect(extraction.lines).toEqual([]);
    expect(extraction.unreadText).toEqual(['a', 'left over']);
  });
});

/** Fake Gemini that answers with the given steps in order; 'THROW' simulates a network error. */
function fakeGeminiSequence(steps: Array<number | 'THROW' | { ok: unknown }>) {
  const calls: number[] = [];
  const fetchFn = (async () => {
    calls.push(calls.length);
    const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
    if (step === 'THROW') throw new TypeError('fetch failed');
    if (typeof step === 'number') {
      return new Response(JSON.stringify({ error: { message: 'boom' } }), {
        status: step,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(step.ok), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const GOOD_REPLY = {
  candidates: [
    { content: { parts: [{ text: JSON.stringify({ transcript: '2 kilo cheeni', lines: [GOOD_LINE] }) }] } },
  ],
};

async function parseWithFetch(fetchFn: typeof fetch) {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  const gemini = new GeminiService({ apiKey: 'test-key', fetchFn });
  return gemini.parseVoiceOrder(
    { audioBase64: Buffer.from('fake-ogg-audio').toString('base64'), mimeType: 'audio/ogg' },
    { shop, items, parties, benchmarks },
  );
}

describe('Gemini call retries once on 5xx or network error (spec 4.5)', () => {
  it('retries after a 503 and returns the good reply on the second try', async () => {
    const { fetchFn, calls } = fakeGeminiSequence([503, { ok: GOOD_REPLY }]);
    const result = await parseWithFetch(fetchFn);
    expect(calls).toHaveLength(2);
    expect(result.lines.some((l) => l.itemText === 'cheeni')).toBe(true);
  });

  it('retries once after a network error', async () => {
    const { fetchFn, calls } = fakeGeminiSequence(['THROW', { ok: GOOD_REPLY }]);
    await parseWithFetch(fetchFn);
    expect(calls).toHaveLength(2);
  });

  it('does not retry a 400 reply: one call, then it throws', async () => {
    const { fetchFn, calls } = fakeGeminiSequence([400]);
    await expect(parseWithFetch(fetchFn)).rejects.toThrow(/400/);
    expect(calls).toHaveLength(1);
  });

  it('gives up after the second 5xx: two calls, then it throws', async () => {
    const { fetchFn, calls } = fakeGeminiSequence([503, 500]);
    await expect(parseWithFetch(fetchFn)).rejects.toThrow(/50\d/);
    expect(calls).toHaveLength(2);
  });
});
