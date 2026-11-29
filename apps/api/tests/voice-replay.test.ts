import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService } from '../src/services/gemini.js';
import { scoreCase, type ReplayCase } from './voice-replay/score.js';

const CASES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'voice-replay', 'cases');

function loadCases(): ReplayCase[] {
  return readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(CASES_DIR, f), 'utf8')) as ReplayCase);
}

/** Fake Gemini: returns the logged model reply as the text part, whatever the request. */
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

const draftReport: string[] = [];

describe('voice replay set (spec 4.8)', () => {
  const cases = loadCases();

  it('has one case file per logged recording with usable speech', () => {
    expect(cases.length).toBe(15);
    for (const c of cases) {
      expect(['draft', 'confirmed', 'skipped']).toContain(c.status);
      expect(c.recordId).toBe(c.id);
    }
  });

  // Skipped cases (owner: not a useful test) are kept for the record but never replayed.
  it.each(cases.filter((c) => c.status !== 'skipped').map((c) => [c.id, c] as const))('replays %s', async (_id, c) => {
    const ctx = await seeded();
    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: fakeGeminiReply(JSON.stringify(c.modelOutput)) });
    const result = await gemini.parseVoiceOrder({ transcript: c.transcript, fillUnresolvedLines: true }, ctx);
    const score = scoreCase(c, result);
    // A confirmed `replay: "live"` case is right only with a fresh AI reply (the saved one predates the
    // current prompt): enforced by `npm run replay:live`, reported here.
    if (c.status === 'confirmed' && c.replay !== 'live') {
      expect({ lineScore: score.lineScore, failures: score.failures }).toEqual({ lineScore: 1, failures: [] });
    } else {
      draftReport.push(
        `${c.id} [${c.status}${c.replay === 'live' ? ', live' : ''}] score ${score.lineScore.toFixed(2)}${score.failures.map((f) => `\n    - ${f}`).join('')}`,
      );
    }
  });

  afterAll(() => {
    if (draftReport.length > 0) console.info(`voice replay drafts (report only):\n${draftReport.join('\n')}`);
  });
});
