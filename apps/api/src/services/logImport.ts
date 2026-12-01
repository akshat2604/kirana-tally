import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { VoiceLogLabel, VoiceLogRecord } from '@kirana/knowledge';
import type { CorrectionEvent, CorrectionLogStore } from './correctionLog.js';
import type { VoiceLogStoreWithAudio } from './voiceLogStore.js';

/** A voice log that can also flag pinned records (the Postgres store). */
export type ImportVoiceTarget = VoiceLogStoreWithAudio & { setPinned?(ids: string[]): Promise<number> };

export interface ImportLogsParams {
  voiceLogDir?: string;
  correctionsDir?: string;
  target: { voice: ImportVoiceTarget; corrections: CorrectionLogStore };
}

export interface ImportLogsResult {
  records: number;
  labels: number;
  audio: number;
  pinned: number;
  corrections: number;
  /** Records, labels and corrections already in the target. */
  skipped: number;
  /** Records imported without audio because the file was missing. */
  missingAudio: number;
  /** Lines that parsed but had the wrong shape (not counted as records or corrections). */
  invalid: number;
}

/** Streams the JSON objects of one JSONL file; a torn or empty line is skipped. */
async function* jsonLines(file: string): AsyncGenerator<unknown> {
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const raw of rl) {
    if (!raw.trim()) continue;
    try {
      yield JSON.parse(raw);
    } catch {
      continue;
    }
  }
}

async function subdirs(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

async function jsonlFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).sort().map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

async function readPinned(root: string): Promise<Set<string>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(root, 'pinned.json'), 'utf8'));
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

async function readAudioFile(root: string, relative: string): Promise<Uint8Array | null> {
  const base = path.resolve(root);
  const file = path.resolve(base, relative);
  if (!file.startsWith(base + path.sep)) return null;
  try {
    if (!(await stat(file)).isFile()) return null;
    return new Uint8Array(await readFile(file));
  } catch {
    return null;
  }
}

/**
 * Copies the file voice log and correction log into other stores (Postgres + blob store).
 * Read-only on the source. Safe to repeat: ids already in the target are skipped.
 */
export async function importLogs(params: ImportLogsParams): Promise<ImportLogsResult> {
  const out: ImportLogsResult = { records: 0, labels: 0, audio: 0, pinned: 0, corrections: 0, skipped: 0, missingAudio: 0, invalid: 0 };
  const { voice, corrections } = params.target;

  if (params.voiceLogDir) {
    const root = params.voiceLogDir;
    const pinnedIds = await readPinned(root);
    const labels = new Map<string, { shopId: string; label: VoiceLogLabel }>();

    for (const shopDir of await subdirs(path.join(root, 'records'))) {
      for (const file of await jsonlFiles(path.join(root, 'records', shopDir))) {
        for await (const obj of jsonLines(file)) {
          const o = obj as { type?: string; id?: string; label?: VoiceLogLabel };
          if (!o || typeof o !== 'object' || typeof o.id !== 'string') {
            out.invalid += 1;
            continue;
          }
          if (o.type === 'label') {
            const prev = labels.get(o.id);
            if (o.label && (!prev || o.label.labeledAt >= prev.label.labeledAt)) {
              labels.set(o.id, { shopId: shopDir, label: o.label });
            }
            continue;
          }
          const record = obj as VoiceLogRecord;
          if (typeof record.shopId !== 'string' || typeof record.createdAt !== 'string') {
            out.invalid += 1;
            continue;
          }
          if (await voice.find(record.id)) {
            out.skipped += 1;
            continue;
          }
          let toWrite: VoiceLogRecord = record;
          if (record.audio) {
            const bytes = await readAudioFile(root, record.audio.path);
            if (bytes) {
              const saved = await voice.saveAudio({
                shopId: record.shopId,
                id: record.id,
                createdAt: record.createdAt,
                bytes,
                mimeType: record.audio.mimeType,
              });
              toWrite = { ...record, audio: saved };
              out.audio += 1;
            } else {
              const { audio: _gone, ...rest } = record;
              toWrite = rest;
              out.missingAudio += 1;
            }
          }
          await voice.append(toWrite);
          out.records += 1;
          // Pin before the next audio save, whose prune must never delete this record's audio.
          if (pinnedIds.has(record.id) && voice.setPinned) out.pinned += await voice.setPinned([record.id]);
        }
      }
    }

    for (const [id, { shopId, label }] of labels) {
      const existing = await voice.get(shopId, id);
      if (!existing) continue;
      if (existing.label && existing.label.labeledAt >= label.labeledAt) {
        out.skipped += 1;
        continue;
      }
      if (await voice.attachLabel(shopId, id, label)) out.labels += 1;
    }

    // Pinned flags apply to every pinned id now in the target, including ones from an earlier run.
    if (voice.setPinned && pinnedIds.size > 0) out.pinned += await voice.setPinned([...pinnedIds]);
  }

  if (params.correctionsDir) {
    for (const shopDir of await subdirs(params.correctionsDir)) {
      const known = new Set((await corrections.list(shopDir)).map((e) => e.id));
      for (const file of await jsonlFiles(path.join(params.correctionsDir, shopDir))) {
        for await (const obj of jsonLines(file)) {
          const event = obj as CorrectionEvent;
          if (!event || typeof event.id !== 'string' || typeof event.at !== 'string' || typeof event.shopId !== 'string') {
            out.invalid += 1;
            continue;
          }
          if (known.has(event.id)) {
            out.skipped += 1;
            continue;
          }
          await corrections.append(event);
          known.add(event.id);
          out.corrections += 1;
        }
      }
    }
  }
  return out;
}
