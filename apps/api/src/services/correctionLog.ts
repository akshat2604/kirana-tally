import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { logBackground } from '../platform/logging.js';

/**
 * Correction log (append-only): every correction the shopkeeper makes is one labelled event.
 * Files: <dir>/<shopId>/<yyyy-mm>.jsonl, one JSON event per line. Events are never rewritten.
 * A failed write never fails the user's action: callers use `recordCorrection`, which swallows errors.
 */

export type CorrectionKind =
  | 'PARTY_MERGED'
  | 'PARTY_NOT_DUPLICATE'
  | 'PARTY_RENAMED'
  | 'PARTY_ALIAS_ADDED'
  | 'PARTY_CREATED_ON_PHONE'
  | 'ITEM_CREATED_AT_COUNTER'
  | 'ITEM_RENAMED'
  | 'ITEM_MERGED'
  | 'ITEM_ALIAS_ADDED'
  | 'LINE_CORRECTED'
  | 'LINE_PAKKA_TOGGLED';

export interface CorrectionEvent {
  id: string;
  shopId: string;
  /** ISO timestamp. */
  at: string;
  deviceId?: string;
  kind: CorrectionKind;
  entity: { type: string; id: string };
  before: unknown;
  after: unknown;
  context?: unknown;
}

/** Inclusive date range; both bounds are YYYY-MM-DD. */
export interface CorrectionRange {
  from?: string;
  to?: string;
}

export interface CorrectionLogStore {
  /** `dedupe`: the id was chosen by the caller, so a repeated id must not be written twice. */
  append(event: CorrectionEvent, opts?: { dedupe?: boolean }): Promise<void>;
  list(shopId: string, range?: CorrectionRange): Promise<CorrectionEvent[]>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Event day as YYYY-MM-DD (UTC, from the ISO timestamp). */
function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

function inRange(event: CorrectionEvent, range: CorrectionRange): boolean {
  const day = dayOf(event.at);
  if (range.from && day < range.from) return false;
  if (range.to && day > range.to) return false;
  return true;
}

function byTime(a: CorrectionEvent, b: CorrectionEvent): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
}

/** Keeps ids and shop ids usable as path segments (no traversal, no separators). */
function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, '_');
  if (!cleaned || cleaned.startsWith('.')) throw new Error(`Unsafe correction-log path segment: ${value}`);
  return cleaned;
}

export class MemoryCorrectionLogStore implements CorrectionLogStore {
  private readonly events: CorrectionEvent[] = [];

  async append(event: CorrectionEvent, opts: { dedupe?: boolean } = {}): Promise<void> {
    if (opts.dedupe && this.events.some((e) => e.id === event.id)) return; // repeated id: already logged
    this.events.push(structuredClone(event));
  }

  async list(shopId: string, range: CorrectionRange = {}): Promise<CorrectionEvent[]> {
    return this.events
      .filter((e) => e.shopId === shopId && inRange(e, range))
      .sort(byTime)
      .map((e) => structuredClone(e));
  }
}

export class FileCorrectionLogStore implements CorrectionLogStore {
  constructor(private readonly dir: string) {}

  private shopDir(shopId: string): string {
    return path.join(this.dir, safeSegment(shopId));
  }

  async append(event: CorrectionEvent, opts: { dedupe?: boolean } = {}): Promise<void> {
    const month = event.at.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`Correction event has no valid time: ${event.at}`);
    const dir = this.shopDir(event.shopId);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${month}.jsonl`);
    // Only caller-chosen ids can repeat (a job that ran twice); random ids skip the file read.
    // Two concurrent appends of one id in this process could both pass; the job runs once at a
    // time per job, and Postgres (the production store) rejects the repeat by primary key.
    if (opts.dedupe && (await this.hasId(file, event.id))) return;
    await appendFile(file, `${JSON.stringify(event)}\n`, 'utf8');
  }

  private async hasId(file: string, id: string): Promise<boolean> {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      return false;
    }
    const needle = JSON.stringify(id);
    for (const raw of text.split('\n')) {
      if (!raw.includes(needle)) continue;
      try {
        if ((JSON.parse(raw) as CorrectionEvent).id === id) return true;
      } catch {
        // torn line
      }
    }
    return false;
  }

  async list(shopId: string, range: CorrectionRange = {}): Promise<CorrectionEvent[]> {
    const dir = this.shopDir(shopId);
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      return [];
    }
    // Skip month files that cannot hold any event in range.
    const fromMonth = range.from?.slice(0, 7);
    const toMonth = range.to?.slice(0, 7);
    const monthFiles = files
      .filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f))
      .filter((f) => {
        const month = f.slice(0, 7);
        return (!fromMonth || month >= fromMonth) && (!toMonth || month <= toMonth);
      })
      .sort();

    const out: CorrectionEvent[] = [];
    for (const file of monthFiles) {
      const text = await readFile(path.join(dir, file), 'utf8');
      for (const raw of text.split('\n')) {
        if (!raw.trim()) continue;
        let event: CorrectionEvent;
        try {
          event = JSON.parse(raw) as CorrectionEvent;
        } catch {
          continue; // torn last line after a crash
        }
        if (event && typeof event.at === 'string' && inRange(event, range)) out.push(event);
      }
    }
    return out.sort(byTime);
  }
}

/** True when the value is a YYYY-MM-DD date bound. Used by the export route to validate input. */
export function isDateBound(value: string): boolean {
  return DATE_RE.test(value);
}

/**
 * Writes one correction event. Fills `id` and `at` (unless given). Never throws: a logging failure
 * must not fail the user's action. No store (logging off) is a no-op.
 */
export async function recordCorrection(
  ctx: { correctionLog?: CorrectionLogStore },
  input: Omit<CorrectionEvent, 'id' | 'at'> & { at?: string; id?: string },
): Promise<void> {
  if (!ctx.correctionLog) return;
  try {
    const event: CorrectionEvent = {
      ...input,
      id: input.id ?? randomUUID(),
      at: input.at ?? new Date().toISOString(),
    };
    await ctx.correctionLog.append(event, { dedupe: input.id !== undefined });
  } catch (err) {
    logBackground(err, { job: 'correction-log-append' });
  }
}
