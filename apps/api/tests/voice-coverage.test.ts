import { describe, expect, it } from 'vitest';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService } from '../src/services/gemini.js';
import { findUnreadSpans } from '../src/services/voiceCoverage.js';

describe('findUnreadSpans (spec 4.4 coverage check)', () => {
  it('returns the part of the transcript no line used', () => {
    expect(findUnreadSpans('2 kilo cheeni aur 5 kilo atta', ['2 kilo cheeni'])).toEqual([
      '5 kilo atta',
    ]);
  });

  it('treats greetings and joiners as filler', () => {
    expect(findUnreadSpans('Ram Ram sa! Vimal do packet', ['Vimal do packet'])).toEqual([]);
  });

  it('normalises Devanagari digits and script', () => {
    expect(findUnreadSpans('२ किलो चीनी', ['2 kilo cheeni'])).toEqual([]);
  });

  it('accepts sound-alike spellings', () => {
    expect(findUnreadSpans('do kilo shakkar', ['do kilo shakar'])).toEqual([]);
  });

  it('reports a lone number that no line used', () => {
    expect(findUnreadSpans('cheeni 50 rupaye 30', ['cheeni 50 rupaye'])).toEqual(['30']);
  });

  it('accepts extra filler words from the caller', () => {
    expect(
      findUnreadSpans('2 kilo cheeni bolo', ['2 kilo cheeni'], ['bolo']),
    ).toEqual([]);
  });
});

/** Fake Gemini: returns `reply` as the model's text part, whatever the request. */
function fakeGeminiReply(reply: unknown): typeof fetch {
  const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
  return (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
}

async function parseReply(transcript: string, reply: unknown) {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(reply) });
  return gemini.parseVoiceOrder(
    { audioBase64: Buffer.from('fake-ogg-audio').toString('base64'), mimeType: 'audio/ogg', transcript },
    { shop, items, parties, benchmarks },
  );
}

describe('AI-sourced parse adds the coverage check to unreadText', () => {
  it('reports the transcript words that no returned line or AI unreadText covered', async () => {
    const result = await parseReply('2 kilo cheeni aur 5 kilo atta', {
      transcript: '2 kilo cheeni aur 5 kilo atta',
      lines: [{ rawText: '2 kilo cheeni', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
    });
    expect(result.source).toBe('GEMINI');
    expect(result.unreadText).toEqual(['5 kilo atta']);
  });

  it('keeps the AI unreadText and does not repeat words it already listed', async () => {
    const result = await parseReply('2 kilo cheeni aur 5 kilo atta', {
      transcript: '2 kilo cheeni aur 5 kilo atta',
      lines: [{ rawText: '2 kilo cheeni', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
      unreadText: ['5 kilo atta'],
    });
    expect(result.unreadText).toEqual(['5 kilo atta']);
  });
});
