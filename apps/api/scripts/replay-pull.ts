/**
 * Pulls the owner's parser reviews (admin tool) into confirmed replay cases.
 *
 *   npm run replay:pull                  (from the repo root; real names kept)
 *   npm run replay:pull -- --mask        (names replaced by CUSTOMER_n placeholders)
 *
 * Needs DATABASE_URL: the reviews live in the admin database. Each unpulled review becomes
 * tests/voice-replay/cases/<voiceLogId>.json with status "confirmed"; the review is then marked pulled,
 * so a second run writes nothing new. Reviews whose recording is missing are reported and left unpulled.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VoiceLogRecord, VoiceLogStore } from '@kirana/knowledge';
import type { AdminStore, ParserReviewRow } from '../src/db/adminStore.js';
import { createRepository, PostgresRepository } from '../src/db/index.js';
import { loadConfig } from '../src/config.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';
import type { ReplayCase } from '../tests/voice-replay/score.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES_DIR = path.join(here, '..', 'tests', 'voice-replay', 'cases');

export interface PullOptions {
  /** Replace party names with CUSTOMER_n placeholders (per case, numbered in order of appearance). */
  maskNames?: boolean;
}

export interface PullResult {
  written: string[];
  skipped: string[];
}

type CaseExpected = ReplayCase['expected'];

/** Pulls every unpulled review into a case file. Only the newest unpulled review per recording is used. */
export async function pullReviews(
  store: AdminStore,
  voiceLog: Pick<VoiceLogStore, 'get'>,
  casesDir: string,
  options: PullOptions = {},
): Promise<PullResult> {
  const pending = await store.listParserReviews({ pulled: false });
  const newest = new Map<string, ParserReviewRow>();
  for (const review of pending) {
    const current = newest.get(review.voiceLogId);
    if (!current || review.reviewedAt > current.reviewedAt) newest.set(review.voiceLogId, review);
  }
  // A recording whose latest review is DISCARDED is junk: never pulled, and never written as a case.
  for (const [voiceLogId, review] of newest) {
    if (review.verdict === 'DISCARDED') newest.delete(voiceLogId);
  }

  const written: string[] = [];
  const skipped: string[] = [];
  const pulledIds: string[] = [];
  if (newest.size > 0) await mkdir(casesDir, { recursive: true });

  for (const [voiceLogId, review] of newest) {
    const record = await voiceLog.get(review.shopId, voiceLogId);
    if (!record) {
      skipped.push(voiceLogId);
      continue;
    }
    const built = buildCase(record, review, options.maskNames ?? false);
    await writeFile(path.join(casesDir, `${voiceLogId}.json`), `${JSON.stringify(built, null, 2)}\n`, 'utf8');
    written.push(voiceLogId);
    for (const r of pending) if (r.voiceLogId === voiceLogId) pulledIds.push(r.id);
  }

  await store.markReviewsPulled(pulledIds);
  return { written, skipped };
}

function buildCase(record: VoiceLogRecord, review: ParserReviewRow, maskNames: boolean): ReplayCase {
  const expected = toExpected(review);
  const modelOutput: unknown = record.rawModelOutput ?? null;
  let transcript = record.transcript;

  if (maskNames) {
    const names = collectNames(expected.party, modelOutput);
    const placeholders = new Map<string, string>();
    names.forEach((name, i) => placeholders.set(name.toLowerCase(), `CUSTOMER_${i + 1}`));
    if (names.length > 0) {
      const replace = masker(names, placeholders);
      transcript = replace(transcript);
      return {
        id: record.id,
        recordId: record.id,
        status: 'confirmed',
        transcript,
        modelOutput: mapStrings(modelOutput, replace),
        expected: mapStrings(expected, replace) as CaseExpected,
      };
    }
  }

  return {
    id: record.id,
    recordId: record.id,
    status: 'confirmed',
    transcript,
    modelOutput,
    expected,
  };
}

/** A FIXED review stores the owner's expected block; a CORRECT one stores the final bill lines. */
function toExpected(review: ParserReviewRow): CaseExpected {
  if (Array.isArray(review.expected)) {
    const lines = (review.expected as Array<{ itemName: string; qty: number; unit: string; rate: number; lineTotal: number }>).map(
      (l) => ({ item: l.itemName, qty: l.qty, unit: l.unit, rate: l.rate, total: l.lineTotal, action: 'ADD' as const }),
    );
    return { lines, unread: [] };
  }
  const block = (review.expected ?? {}) as Partial<CaseExpected>;
  return { ...block, lines: block.lines ?? [], unread: block.unread ?? [] };
}

/** Party names known for this recording, longest first so "Avni Jain Savla" is masked before "Avni Jain". */
function collectNames(expectedParty: unknown, modelOutput: unknown): string[] {
  const found: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.trim() && !found.some((f) => f.toLowerCase() === value.trim().toLowerCase())) {
      found.push(value.trim());
    }
  };
  add(expectedParty);
  if (modelOutput && typeof modelOutput === 'object') add((modelOutput as { partyText?: unknown }).partyText);
  return found.sort((a, b) => b.length - a.length);
}

function masker(names: string[], placeholders: Map<string, string>): (text: string) => string {
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(${names.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    'giu',
  );
  return (text) => text.replace(pattern, (match) => placeholders.get(match.toLowerCase()) ?? match);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapStrings(value: unknown, replace: (text: string) => string): any {
  if (typeof value === 'string') return replace(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, replace));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, replace)]));
  }
  return value;
}

async function main(): Promise<void> {
  const maskNames = process.argv.includes('--mask');
  const config = loadConfig();
  const repo = await createRepository(config);
  if (!(repo instanceof PostgresRepository)) {
    console.error('replay:pull needs DATABASE_URL: the parser reviews are stored in the admin database.');
    process.exit(1);
  }
  const result = await pullReviews(repo.createAdminStore(), new FileVoiceLogStore(config.voiceLogDir), CASES_DIR, {
    maskNames,
  });
  console.log(
    `replay:pull${maskNames ? ' (names masked)' : ''}: wrote ${result.written.length}, skipped ${result.skipped.length}`,
  );
  for (const id of result.written) console.log(`  wrote ${id}.json`);
  for (const id of result.skipped) console.log(`  skipped ${id} (recording not found)`);
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
