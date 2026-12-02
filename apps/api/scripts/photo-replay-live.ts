/**
 * Photo replay: runs every case in tests/photo-replay/cases through the real Gemini (photo path,
 * KACHA_BILL mode as the phone sends slips) and scores it against the expected answers.
 *
 *   npm run photo:replay -- [--runs N] [--temperature T] [--no-photo-rules] [--only=id,id]
 *
 * Needs GEMINI_API_KEY (from the root .env). Photos come from data/voice-log (override with
 * VOICE_LOG_DIR); the shop catalog from <VOICE_LOG_DIR>/photo-replay-catalog.json (override with
 * PHOTO_CATALOG). Writes the scores of this run to <VOICE_LOG_DIR>/photo-replay-last.json.
 * Not run in CI: each run calls Gemini once per case.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadResolvedConfig } from '../src/platform/config/index.js';
import { fileURLToPath } from 'node:url';
import type { StockItem } from '@kirana/shared';
import { GeminiService } from '../src/services/gemini.js';
import type { AiParseResult, ShopCatalogContext } from '../src/services/voice/types.js';
import {
  overallScore,
  scorePhotoCase,
  type PhotoCaseScore,
  type PhotoObservation,
  type PhotoObservedLine,
  type PhotoReplayCase,
} from '../tests/photo-replay/score.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES_DIR = path.join(here, '..', 'tests', 'photo-replay', 'cases');
const RESOLVED = loadResolvedConfig();
const VOICE_ROOT = RESOLVED.config.voiceLogDir;
const CATALOG_PATH = RESOLVED.settings.scripts.photoReplay.catalogPath ?? path.join(VOICE_ROOT, 'photo-replay-catalog.json');
const SHOP_ID = 'shop-bhuta-pan';

interface Args {
  runs: number;
  temperature: number | undefined;
  photoRules: boolean;
  only: Set<string> | undefined;
}

function parseArgs(argv: string[]): Args {
  const value = (name: string): string | undefined => {
    const hit = argv.find((a) => a === name || a.startsWith(`${name}=`));
    if (!hit) return undefined;
    if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
    return argv[argv.indexOf(hit) + 1];
  };
  const runsRaw = value('--runs');
  const tempRaw = value('--temperature');
  const onlyRaw = value('--only');
  const runs = runsRaw === undefined ? 1 : Math.max(1, Math.floor(Number(runsRaw)));
  if (!Number.isFinite(runs)) throw new Error('--runs needs a number');
  const temperature = tempRaw === undefined ? undefined : Number(tempRaw);
  if (temperature !== undefined && !(temperature >= 0 && temperature <= 2)) {
    throw new Error('--temperature needs a number between 0 and 2');
  }
  return {
    runs,
    temperature,
    photoRules: !argv.includes('--no-photo-rules'),
    only: onlyRaw ? new Set(onlyRaw.split(',').map((s) => s.trim()).filter(Boolean)) : undefined,
  };
}

function loadCases(): PhotoReplayCase[] {
  return readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(CASES_DIR, f), 'utf8')) as PhotoReplayCase);
}

interface PhotoRecord {
  id: string;
  channel?: string;
  audio?: { path: string; mimeType: string };
}

/** Record id -> photo record (channel PHOTO) from every monthly records file. */
function indexPhotoRecords(): Map<string, PhotoRecord & { audio: { path: string; mimeType: string } }> {
  const index = new Map<string, PhotoRecord & { audio: { path: string; mimeType: string } }>();
  const recordsRoot = path.join(VOICE_ROOT, 'records');
  if (!existsSync(recordsRoot)) return index;
  for (const shop of readdirSync(recordsRoot)) {
    for (const file of readdirSync(path.join(recordsRoot, shop))) {
      if (!file.endsWith('.jsonl')) continue;
      for (const line of readFileSync(path.join(recordsRoot, shop, file), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const record = JSON.parse(line) as PhotoRecord;
        if (record.channel === 'PHOTO' && record.audio) {
          index.set(record.id, record as PhotoRecord & { audio: { path: string; mimeType: string } });
        }
      }
    }
  }
  return index;
}

interface RawRow {
  rawText?: string;
  itemText?: string | null;
  qty?: number | null;
  unit?: string | null;
  spokenAmount?: number | null;
  unitRate?: number | null;
  hsnCode?: string | null;
}

/**
 * What the app kept from one photo. Text, rate and HSN are the model's reading (raw reply, before
 * the photo clean-up); qty, unit, total and the matched item are what the app will use.
 * The raw row is found by its rawText (the clean-up can remove payment-note rows, which shifts indexes).
 */
export function observePhoto(result: AiParseResult): PhotoObservation {
  const raw = (result.rawModelOutput ?? {}) as { invoiceDate?: string | null; paymentMode?: string | null; lines?: RawRow[] };
  const rawLines = raw.lines ?? [];
  const lines: PhotoObservedLine[] = result.lines.map((line) => {
    const rawLine = rawLines.find((r) => (r.rawText ?? '') === line.rawText) ?? rawLines[line.lineIndex];
    return {
      rawText: line.rawText,
      itemText: line.itemText ?? rawLine?.itemText ?? '',
      qty: line.parsedQty ?? null,
      unit: line.parsedUnit ?? null,
      rate: rawLine?.unitRate ?? null,
      total: line.spokenAmount ?? rawLine?.spokenAmount ?? null,
      hsnCode: rawLine?.hsnCode ?? null,
      matchedName: line.matchedItem?.name ?? null,
    };
  });
  return {
    invoiceDate: raw.invoiceDate ?? null,
    paymentMode: raw.paymentMode ?? null,
    lines,
  };
}

function round(n: number): string {
  return n.toFixed(2);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = RESOLVED.config.geminiApiKey;
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not set; the photo replay needs the real Gemini.');
    process.exit(1);
  }
  if (!existsSync(CATALOG_PATH)) {
    console.error(`Catalog file missing: ${CATALOG_PATH}`);
    process.exit(1);
  }

  const items = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as StockItem[];
  const ctx: ShopCatalogContext = {
    shop: { id: SHOP_ID, name: 'Bhuta Pan', gstMode: 'REGULAR', stateCode: '08' },
    items,
    parties: [],
    benchmarks: [],
  };
  const records = indexPhotoRecords();
  const cases = loadCases().filter((c) => !args.only || args.only.has(c.id));
  const gemini = new GeminiService({ apiKey, model: RESOLVED.config.geminiModel, temperature: args.temperature });

  const label = [
    args.photoRules ? 'rules' : 'no-rules',
    `temp=${args.temperature ?? 0.1}`,
    `runs=${args.runs}`,
  ].join(' ');
  console.info(`Photo replay: ${cases.length} cases, ${label}, catalog ${items.length} items`);

  // scores[caseId][run] = case score
  const scores = new Map<string, PhotoCaseScore[]>();
  const failuresSeen = new Map<string, Set<string>>();
  const runTotals: number[] = [];

  for (let run = 1; run <= args.runs; run += 1) {
    const perRun: PhotoCaseScore[] = [];
    for (const c of cases) {
      const record = records.get(c.recordId);
      let caseScore: PhotoCaseScore;
      if (!record) {
        caseScore = { ...scorePhotoCase(c, { invoiceDate: null, paymentMode: null, lines: [] }), score: 0, failures: [`no photo record ${c.recordId}`] };
      } else {
        const imagePath = path.join(VOICE_ROOT, record.audio.path);
        const imageBase64 = readFileSync(imagePath).toString('base64');
        try {
          const result = await gemini.parseBillImage(
            {
              imageBase64,
              mimeType: record.audio.mimeType,
              mode: 'KACHA_BILL',
              fillUnresolvedLines: true,
              photoRules: args.photoRules,
            },
            ctx,
          );
          caseScore = scorePhotoCase(c, observePhoto(result));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          caseScore = { ...scorePhotoCase(c, { invoiceDate: null, paymentMode: null, lines: [] }), score: 0, failures: [`error: ${message.slice(0, 200)}`] };
        }
      }
      perRun.push(caseScore);
      const list = scores.get(c.id) ?? [];
      list.push(caseScore);
      scores.set(c.id, list);
      const seen = failuresSeen.get(c.id) ?? new Set<string>();
      for (const f of caseScore.failures) seen.add(f);
      failuresSeen.set(c.id, seen);
    }
    runTotals.push(overallScore(perRun));
    console.info(`run ${run}: overall ${round(overallScore(perRun))}`);
  }

  console.info('');
  console.info(`case${' '.repeat(28)}${Array.from({ length: args.runs }, (_, i) => `run${i + 1}`.padStart(7)).join('')}   mean  range`);
  const caseMeans: number[] = [];
  const caseRanges: number[] = [];
  for (const c of cases) {
    const list = scores.get(c.id) ?? [];
    const values = list.map((s) => s.score);
    const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
    const range = Math.max(...values) - Math.min(...values);
    caseMeans.push(mean);
    caseRanges.push(range);
    console.info(
      `${c.id.padEnd(32)}${values.map((v) => round(v).padStart(7)).join('')}  ${round(mean).padStart(5)} ${round(range).padStart(6)}`,
    );
  }
  const overallMean = runTotals.reduce((a, b) => a + b, 0) / Math.max(1, runTotals.length);
  const runSpread = Math.max(...runTotals) - Math.min(...runTotals);
  const meanCaseRange = caseRanges.reduce((a, b) => a + b, 0) / Math.max(1, caseRanges.length);
  console.info('');
  console.info(`OVERALL ${label}: mean ${round(overallMean)}`);
  console.info(`  run totals: ${runTotals.map(round).join(', ')}  (spread between runs ${round(runSpread)})`);
  console.info(`  same photo, different answers: mean per-case range ${round(meanCaseRange)}`);

  console.info('');
  console.info('Failures seen (any run):');
  for (const c of cases) {
    const seen = [...(failuresSeen.get(c.id) ?? [])];
    if (seen.length === 0) {
      console.info(`- ${c.id}: none`);
      continue;
    }
    console.info(`- ${c.id}:`);
    for (const f of seen.slice(0, 12)) console.info(`    ${f}`);
    if (seen.length > 12) console.info(`    ... ${seen.length - 12} more`);
  }

  mkdirSync(VOICE_ROOT, { recursive: true });
  const outPath = path.join(VOICE_ROOT, 'photo-replay-last.json');
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        label,
        photoRules: args.photoRules,
        temperature: args.temperature ?? 0.1,
        runs: args.runs,
        runTotals,
        overallMean,
        cases: Object.fromEntries(cases.map((c) => [c.id, scores.get(c.id)?.map((s) => ({ score: s.score, failures: s.failures }))])),
      },
      null,
      2,
    ),
  );
  console.info(`Written ${outPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
