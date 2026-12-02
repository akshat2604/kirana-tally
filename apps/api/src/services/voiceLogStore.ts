import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { logBackground } from '../platform/logging.js';
import {
  catalogVersion,
  sha256Hex,
  type SaveVoiceAudioInput,
  type VoiceLogAudio,
  type VoiceLogChannel,
  type VoiceLogCartLine,
  type VoiceLogLabel,
  type VoiceLogParsedLine,
  type VoiceLogQuery,
  type VoiceLogRecord,
  type VoiceLogStore,
} from '@kirana/knowledge';

/**
 * File-based voice training log (append-only):
 *   <root>/audio/<shopId>/<yyyy-mm>/<id>.<ext>      recordings and photos
 *   <root>/records/<shopId>/<yyyy-mm>.jsonl         one record per line, then label lines:
 *       {"type":"label","id":"...","label":{...}}
 * `list` and `get` fold label lines into their record (last label wins). Labels go to the file of
 * the month they were added, so a record can be labeled later without rewriting anything.
 */

const MONTH_RE = /^\d{4}-\d{2}/;

function monthOf(iso: string): string {
  return MONTH_RE.test(iso) ? iso.slice(0, 7) : 'unknown';
}

/** Keeps ids and shop ids usable as path segments (no traversal, no separators). */
function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, '_');
  if (!cleaned || cleaned.startsWith('.')) throw new Error(`Unsafe voice-log path segment: ${value}`);
  return cleaned;
}

export function extensionForMimeType(mimeType: string): string {
  const mime = mimeType.toLowerCase().split(';')[0]!.trim();
  const known: Record<string, string> = {
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mpeg': 'mp3',
    'audio/3gpp': '3gp',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
  };
  return known[mime] ?? 'bin';
}

/**
 * A voice log store that can also give back the saved recording and thin out old ones.
 * `readAudio` returns null when the record has no audio or its file/blob is gone.
 */
export interface VoiceLogStoreWithAudio extends VoiceLogStore {
  readAudio(shopId: string, id: string): Promise<Uint8Array | null>;
  pruneAudio(shopId: string, keep?: number): Promise<number>;
  /** One record by id alone (admin pages know the id, not the shop). */
  find(id: string): Promise<VoiceLogRecord | null>;
}

interface LabelLine {
  type: 'label';
  id: string;
  label: VoiceLogLabel;
}

function isLabelLine(value: unknown): value is LabelLine {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'label';
}

export class FileVoiceLogStore implements VoiceLogStoreWithAudio {
  private readonly maxAudioPerShop: number;

  /** `maxAudioPerShop` (voiceLog.maxAudioPerShop, spec 4.7): unpinned audio kept per shop. */
  constructor(
    private readonly rootDir: string,
    options: { maxAudioPerShop?: number } = {},
  ) {
    this.maxAudioPerShop = options.maxAudioPerShop ?? 100;
  }

  private audioDir(shopId: string, month: string): string {
    return path.join(this.rootDir, 'audio', safeSegment(shopId), month);
  }

  private recordsFile(shopId: string, month: string): string {
    return path.join(this.rootDir, 'records', safeSegment(shopId), `${month}.jsonl`);
  }

  async saveAudio(input: SaveVoiceAudioInput): Promise<VoiceLogAudio> {
    const month = monthOf(input.createdAt);
    const ext = extensionForMimeType(input.mimeType);
    const fileName = `${safeSegment(input.id)}.${ext}`;
    const dir = this.audioDir(input.shopId, month);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, fileName), input.bytes);
    // Spec 4.7: keep at most 100 unpinned recordings per shop. A prune failure never fails the save.
    await this.pruneAudio(input.shopId, this.maxAudioPerShop).catch(() => 0);
    return {
      path: path.posix.join('audio', safeSegment(input.shopId), month, fileName),
      mimeType: input.mimeType,
      bytes: input.bytes.byteLength,
      sha256: sha256Hex(input.bytes),
    };
  }

  /**
   * Deletes the oldest audio files of one shop beyond `keep`, by modification time. Ids listed in
   * `<rootDir>/pinned.json` (replay cases) are never deleted and do not count toward `keep`.
   * Text records are untouched. Returns the number of files deleted.
   */
  async pruneAudio(shopId: string, keep = this.maxAudioPerShop): Promise<number> {
    const pinned = await this.readPinnedIds();
    const shopDir = path.join(this.rootDir, 'audio', safeSegment(shopId));
    let months: string[];
    try {
      months = await readdir(shopDir);
    } catch {
      return 0;
    }
    const candidates: Array<{ file: string; mtimeMs: number }> = [];
    for (const month of months) {
      const monthDir = path.join(shopDir, month);
      let files: string[];
      try {
        files = await readdir(monthDir);
      } catch {
        continue; // not a directory
      }
      for (const name of files) {
        const id = name.replace(/\.[^.]+$/, '');
        if (pinned.has(id)) continue;
        const file = path.join(monthDir, name);
        try {
          candidates.push({ file, mtimeMs: (await stat(file)).mtimeMs });
        } catch {
          // removed while listing: nothing to count
        }
      }
    }
    const excess = candidates.length - keep;
    if (excess <= 0) return 0;
    candidates.sort((a, b) => a.mtimeMs - b.mtimeMs || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    let deleted = 0;
    for (const candidate of candidates.slice(0, excess)) {
      try {
        await unlink(candidate.file);
        deleted += 1;
      } catch {
        // already gone
      }
    }
    return deleted;
  }

  private async readPinnedIds(): Promise<Set<string>> {
    try {
      const parsed: unknown = JSON.parse(await readFile(path.join(this.rootDir, 'pinned.json'), 'utf8'));
      return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
    } catch {
      return new Set();
    }
  }

  async readAudio(shopId: string, id: string): Promise<Uint8Array | null> {
    const record = await this.get(shopId, id);
    if (!record?.audio) return null;
    const root = path.resolve(this.rootDir);
    const file = path.resolve(root, record.audio.path);
    if (!file.startsWith(root + path.sep)) return null;
    try {
      return new Uint8Array(await readFile(file));
    } catch {
      return null;
    }
  }

  async find(id: string): Promise<VoiceLogRecord | null> {
    return (await this.list()).find((r) => r.id === id) ?? null;
  }

  async append(record: VoiceLogRecord): Promise<void> {
    const file = this.recordsFile(record.shopId, monthOf(record.createdAt));
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8');
  }

  async attachLabel(shopId: string, id: string, label: VoiceLogLabel): Promise<boolean> {
    if (!(await this.get(shopId, id))) return false;
    const file = this.recordsFile(shopId, monthOf(label.labeledAt));
    await mkdir(path.dirname(file), { recursive: true });
    const line: LabelLine = { type: 'label', id, label };
    await appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
    return true;
  }

  async get(shopId: string, id: string): Promise<VoiceLogRecord | null> {
    const all = await this.readShop(shopId);
    return all.find((r) => r.id === id) ?? null;
  }

  async list(query: VoiceLogQuery = {}): Promise<VoiceLogRecord[]> {
    const shopIds = query.shopId ? [query.shopId] : await this.listShopIds();
    const out: VoiceLogRecord[] = [];
    for (const shopId of shopIds) {
      out.push(...(await this.readShop(shopId)));
    }
    return out
      .filter((r) => (query.since ? r.createdAt >= query.since : true))
      .filter((r) => (query.labeledOnly ? Boolean(r.label) : true))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  }

  private async listShopIds(): Promise<string[]> {
    try {
      return await readdir(path.join(this.rootDir, 'records'));
    } catch {
      return [];
    }
  }

  /** Reads every monthly file of one shop and folds label lines into their records. */
  private async readShop(shopId: string): Promise<VoiceLogRecord[]> {
    const dir = path.join(this.rootDir, 'records', safeSegment(shopId));
    let files: string[];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).sort();
    } catch {
      return [];
    }
    const records = new Map<string, VoiceLogRecord>();
    const labels = new Map<string, VoiceLogLabel>();
    for (const file of files) {
      const text = await readFile(path.join(dir, file), 'utf8');
      for (const raw of text.split('\n')) {
        if (!raw.trim()) continue;
        let obj: unknown;
        try {
          obj = JSON.parse(raw);
        } catch {
          // A torn last line after a crash: skip it, the rest of the file is still valid.
          continue;
        }
        if (isLabelLine(obj)) {
          labels.set(obj.id, obj.label);
        } else {
          const record = obj as VoiceLogRecord;
          records.set(record.id, record);
        }
      }
    }
    return [...records.values()].map((r) => {
      const label = labels.get(r.id);
      return label ? { ...r, label } : r;
    });
  }
}

// ---------------------------------------------------------------------------
// Capture helper used by the AI routes. Never throws: a logging failure must not fail a bill.
// ---------------------------------------------------------------------------

export interface VoiceLogCapture {
  shopId: string;
  channel: VoiceLogChannel;
  language?: string;
  /** Recording (voice) or photo bytes. */
  media?: { bytes: Buffer; mimeType: string };
  inputText?: string;
  transcript: string;
  parserSource: 'GEMINI' | 'FALLBACK';
  model: string;
  rawModelOutput?: unknown;
  parsedLines: VoiceLogParsedLine[];
  currentCart?: VoiceLogCartLine[];
  catalogItemIds: string[];
}

/** Writes one record. Returns its id, or null when logging is off or failed. */
export async function captureVoiceLog(
  store: VoiceLogStore | undefined,
  capture: VoiceLogCapture,
): Promise<string | null> {
  if (!store) return null;
  try {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const audio = capture.media
      ? await store.saveAudio({
          shopId: capture.shopId,
          id,
          createdAt,
          bytes: capture.media.bytes,
          mimeType: capture.media.mimeType,
        })
      : undefined;
    const record: VoiceLogRecord = {
      id,
      shopId: capture.shopId,
      createdAt,
      channel: capture.channel,
      ...(capture.language ? { language: capture.language } : {}),
      ...(audio ? { audio } : {}),
      ...(capture.inputText ? { inputText: capture.inputText } : {}),
      transcript: capture.transcript,
      parserSource: capture.parserSource,
      model: capture.model,
      ...(capture.rawModelOutput !== undefined ? { rawModelOutput: capture.rawModelOutput } : {}),
      parsedLines: capture.parsedLines,
      ...(capture.currentCart?.length ? { currentCartContext: capture.currentCart } : {}),
      catalogVersion: catalogVersion(capture.catalogItemIds),
    };
    await store.append(record);
    return id;
  } catch (err) {
    logBackground(err, { job: 'voice-log-append' });
    return null;
  }
}
