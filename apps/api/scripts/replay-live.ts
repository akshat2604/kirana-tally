/**
 * Live replay: runs the cases that have recorded audio through the real Gemini and scores them.
 *
 *   GEMINI_API_KEY=... npm run replay:live            (from the repo root)
 *
 * Reads recordings from data/voice-log (override with VOICE_LOG_DIR). Writes pinned.json (record ids
 * with audio, so the audio pruner keeps them) and data/voice-log/replay-last.json (scores of this run).
 * Prints the cases that scored worse than the previous run. Not run in CI.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadResolvedConfig } from '../src/platform/config/index.js';
import { fileURLToPath } from 'node:url';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService } from '../src/services/gemini.js';
import { scoreCase, type ReplayCase } from '../tests/voice-replay/score.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES_DIR = path.join(here, '..', 'tests', 'voice-replay', 'cases');
const RESOLVED = loadResolvedConfig();
const VOICE_ROOT = RESOLVED.config.voiceLogDir;

interface StoredRecord {
  id: string;
  type?: string;
  audio?: { path: string; mimeType: string };
}

function loadCases(): ReplayCase[] {
  return readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(CASES_DIR, f), 'utf8')) as ReplayCase);
}

/** Record id -> its audio file, read from every monthly records file (labels are skipped). */
function indexRecordings(): Map<string, StoredRecord> {
  const index = new Map<string, StoredRecord>();
  const recordsRoot = path.join(VOICE_ROOT, 'records');
  if (!existsSync(recordsRoot)) return index;
  for (const shop of readdirSync(recordsRoot)) {
    for (const file of readdirSync(path.join(recordsRoot, shop))) {
      if (!file.endsWith('.jsonl')) continue;
      for (const line of readFileSync(path.join(recordsRoot, shop, file), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const record = JSON.parse(line) as StoredRecord;
        if (record.type !== 'label') index.set(record.id, record);
      }
    }
  }
  return index;
}

async function main(): Promise<void> {
  const apiKey = RESOLVED.config.geminiApiKey;
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not set; the live replay needs the real Gemini.');
    process.exit(1);
  }

  const records = indexRecordings();
  const audioCases = loadCases()
    .filter((c) => c.status !== 'skipped')
    .map((c) => ({ c, record: records.get(c.recordId) }))
    .filter((x): x is { c: ReplayCase; record: StoredRecord & { audio: { path: string; mimeType: string } } } => {
      if (!x.record?.audio) return false;
      return existsSync(path.join(VOICE_ROOT, x.record.audio.path));
    });

  mkdirSync(VOICE_ROOT, { recursive: true });
  writeFileSync(path.join(VOICE_ROOT, 'pinned.json'), JSON.stringify(audioCases.map((x) => x.c.recordId), null, 2));

  const lastPath = path.join(VOICE_ROOT, 'replay-last.json');
  const previous: Record<string, number> = existsSync(lastPath)
    ? (JSON.parse(readFileSync(lastPath, 'utf8')) as { scores?: Record<string, number> }).scores ?? {}
    : {};

  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const ctx = {
    shop,
    items: await repo.listStockItems(shop.id),
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
  };
  const gemini = new GeminiService({ apiKey, model: RESOLVED.config.geminiModel });

  // `--live-only`: only confirmed cases marked replay: "live". `--only=<id,id>`: just those cases.
  // The pinned list above always covers every case with audio, so the pruner never deletes the rest.
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
  const onlyIds = onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim()).filter(Boolean)) : undefined;
  const liveOnly = process.argv.includes('--live-only');
  const toRun = audioCases.filter(
    ({ c }) => (!onlyIds || onlyIds.has(c.id)) && (!liveOnly || (c.status === 'confirmed' && c.replay === 'live')),
  );

  const scores: Record<string, number> = {};
  for (const { c, record } of toRun) {
    const audioBase64 = readFileSync(path.join(VOICE_ROOT, record.audio.path)).toString('base64');
    const result = await gemini.parseVoiceOrder({ audioBase64, mimeType: record.audio.mimeType, fillUnresolvedLines: true }, ctx);
    const score = scoreCase(c, result);
    scores[c.id] = score.lineScore;
    console.info(`${c.id}  ${score.lineScore.toFixed(2)}  [${c.status}]`);
    for (const failure of score.failures) console.info(`    - ${failure}`);
  }

  const worse = toRun
    .map((x) => x.c.id)
    .filter((id) => id in previous && scores[id]! < previous[id]! - 1e-9);
  console.info(
    worse.length > 0
      ? `Worse than last run (${worse.length}): ${worse.join(', ')}`
      : 'No case is worse than the last run.',
  );
  writeFileSync(lastPath, JSON.stringify({ at: new Date().toISOString(), scores: { ...previous, ...scores } }, null, 2));
  console.info(`Scores written to ${lastPath}`);
  console.info(`Ran ${toRun.length}; cases with audio: ${audioCases.length} of ${loadCases().length}.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
