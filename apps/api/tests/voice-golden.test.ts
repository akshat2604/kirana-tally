import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, type AiParseResult } from '../src/services/gemini.js';
import type { ReplayCase } from './voice-replay/score.js';

/**
 * Golden voice harness (refactor Phase 0). Every input the voice tests use is run through
 * (a) the deterministic fallback parser (GeminiService with no key) and (b) GeminiService with a
 * stubbed Gemini reply (the replay cases' modelOutput). The full AiParseResult is snapshotted with
 * sorted keys. Snapshots live in tests/voice-golden/. Expectations must not be edited to make a
 * refactor pass; a diff here means the refactor changed behaviour.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES_DIR = path.join(HERE, 'voice-replay', 'cases');
const FIXED_DATE = '2026-12-01';
const UUID_GLOBAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TS_GLOBAL = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;

/** Plain (non-replay) voice inputs, collected from voice-*.test.ts and ai-wa-pdf.test.ts. */
const TEXT_INPUTS: readonly string[] = [
  '2 forchun tel aur 1 box lux, shrma ji ra khata mein',
  '2 kilo anda, 50 rupe kilo',
  '2 kilo cheeni aur 5 kilo atta',
  '2 kilo cheeni',
  '2 kilo cheeni, do kilo atta',
  '2 kilo cheeni, do kilo',
  '2 kilo cheeni, nakad',
  '2 maggi',
  '2 maggi, Rahul ke liye',
  '2 maggi, Ramesh Sharma',
  '3 kilo kele',
  '3 kilo kele, 1 kilo kela 50 rupe',
  'Mahendra ji Jain ke khate mein 16mm sariya 2 kilo 10000 rupaye, 12mm sariya 5 kilo 10000 rupaye',
  'Maheshwari Wholesale Traders - 2 Box Fortune Oil @ 2100',
  'Ramesh ji ko 2 kilo cheeni, phone 9876543210',
  'cheeni 3 kilo kar do, do kurkure bees ke, lux ek... nahi do',
  'cheeni do kilo',
  'do vimal do tansen char char sau rupaye',
  'forchun tel 2',
  'forchun tel 290\n50',
  'forchun tel 290\ncheeni 50\n220\n28',
  'kaju 1000 rupaye kilo',
  'maggi 2 Maheshwari Wholesale Traders',
  'ramesh ji ke khate mein 2 kilo cheeni',
  't',
  'voice order',
  '2 forchun tel, item A 1950',
  '2 kilo cheeni, nahi nahi 3 kilo, 2 maggi, maggi hata do, ek parle g',
  '2 kurkure masala, 1 indori poha',
  '2 layz magic masala',
  '2 maggi, customer Rahul',
  '2 maggi, for Rahul',
  '2 maggi, Suresh',
  '50 rupees for sugar',
  'Ramesh ji ke khate mein 2 kilo cheeni',
  'Sharma, 2 kilo cheeni',
  'atta 1, customer Ramesh Sharma',
  'atta 1, grahak Sharma',
  'atta 2 ki jagah 5, kurkure nahi chahiye',
  'chai patti 1',
  'chocolate 50',
  'chocolate 50, 2 kilo cheeni',
  'forchun tel 290, pachas rupiya ri cheeni, item A 1950, ramesh bhaiya ke khate mein',
  'kaju 200, maggi hata do',
  'kaju 250 gram 1000 rupaye kilo',
  'maggi 2 Maheshwari Wholesale Traders',
  'maggi 2, Suresh',
  'maggi 2',
  'maggi',
  'naam Mahendra ji Jain, 2 kilo cheeni',
  'tea 2 pkt',
  '1 bori cheeni',
  '1 box lux',
  '1 kilo sugar 500',
  '1 unclear item to pick',
  '12mm sariya 5 kilo 10000 rupaye',
  '12mm sariya',
  '16 mm area',
  '16mm sariya 10000 rupaye 5000 kilo',
  '16mm sariya 2 kilo 10000 rupaye',
  '16mm sariya 2 kilo 50 rupaye 500',
  '16mm sariya',
  '2 bottle maggi',
  '2 packet forchun tel',
  '2 kilo cheeni bolo',
  '2 maggi',
  '3 kilo kele',
  '500 ml oil 2 bottle',
  'amni jain sawla 2 kilo lehsun 120 rupaye',
  'atta 20 kilo',
  'atta 3 kilo',
  'atta 5 kilo',
  'badam aadha kilo 800 kilo wala',
  'cheeni 2 kilo 44 rupaye kilo',
  'cheeni 2 kilo',
  'cheeni 3 kilo kar do',
  'cheeni 3 kilo',
  'cheeni 50 rupaye 30',
  'cheeni 50 rupaye',
  'cheeni 50',
  'cheeni 500 ki',
  'cheeni ji 2 kilo',
  'cheeni ki bori 5000',
  'do kilo cheeni 44 ke bhav se',
  'kaju 1000 rupaye kilo',
  'kaju 200',
  'lehsun 120 rupaye',
  'lux sabun 220',
  'one sugar 500',
  'peda bunni 200 rupaye',
  'sawla 2 kilo',
  'sugar 2 kilo',
  'sugar loose 2 kilo',
  'surf 2 kilo',
  'tea 1 pkt',
  'chawal 3 kilo, 60 rupees per kg',
  'forchun tel 2',
];

/** Recorded replays: transcript + stubbed Gemini reply (modelOutput). */
function loadReplayCases(): ReplayCase[] {
  return readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(CASES_DIR, f), 'utf8')) as ReplayCase);
}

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
  return { shop, items, parties, benchmarks };
}

/** Sorted-key, placeholder-normalised JSON. Random ids and timestamps become fixed tokens. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  if (typeof value === "string") {
    return value.replace(UUID_GLOBAL, "<uuid>").replace(ISO_TS_GLOBAL, "<timestamp>");
  }
  return value;
}

function snapshotOf(input: unknown, result: AiParseResult): string {
  return `${JSON.stringify(canonical({ input, result }), null, 2)}\n`;
}

const replayCases = loadReplayCases();

describe('golden voice harness: deterministic fallback parser (no Gemini key)', () => {
  it.each(TEXT_INPUTS.map((text, i) => [i, text] as const))('fallback text #%i', async (i, text) => {
    const ctx = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const result = await gemini.parseVoiceOrder({ transcript: text, invoiceDate: FIXED_DATE, fillUnresolvedLines: true }, ctx);
    await expect(snapshotOf({ transcript: text }, result)).toMatchFileSnapshot(
      `voice-golden/fallback/text-${String(i).padStart(3, '0')}.json`,
    );
  });

  it.each(replayCases.map((c) => [c.id, c] as const))('fallback replay %s', async (_id, c) => {
    const ctx = await seeded();
    const gemini = new GeminiService({ apiKey: '' });
    const result = await gemini.parseVoiceOrder({ transcript: c.transcript, invoiceDate: FIXED_DATE, fillUnresolvedLines: true }, ctx);
    await expect(snapshotOf({ transcript: c.transcript }, result)).toMatchFileSnapshot(`voice-golden/fallback/replay-${c.id}.json`);
  });
});

describe('golden voice harness: GeminiService with a stubbed reply (replay modelOutput)', () => {
  it.each(replayCases.map((c) => [c.id, c] as const))('gemini replay %s', async (_id, c) => {
    const ctx = await seeded();
    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(JSON.stringify(c.modelOutput)) });
    const result = await gemini.parseVoiceOrder({ transcript: c.transcript, invoiceDate: FIXED_DATE, fillUnresolvedLines: true }, ctx);
    await expect(snapshotOf({ transcript: c.transcript, modelOutput: c.modelOutput }, result)).toMatchFileSnapshot(
      `voice-golden/gemini/replay-${c.id}.json`,
    );
  });
});
