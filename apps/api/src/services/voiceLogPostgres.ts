import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import {
  sha256Hex,
  type SaveVoiceAudioInput,
  type VoiceLogAudio,
  type VoiceLogLabel,
  type VoiceLogQuery,
  type VoiceLogRecord,
} from '@kirana/knowledge';
import type { BlobStore } from '../platform/blobStore.js';
import { voiceLogLabels, voiceLogRecords, type dbSchema } from '../db/schema.js';
import { extensionForMimeType, type VoiceLogStoreWithAudio } from './voiceLogStore.js';

/** A list never returns more than this many records (newest kept), so one call stays bounded. */
const MAX_LIST = 5000;

/** Sorts after any ISO timestamp. */
const NO_ROW_YET = '\uffff';

type Db = PgDatabase<any, typeof dbSchema>;

function blobPrefix(shopId: string): string {
  return `voice-log/${shopId.replace(/[^A-Za-z0-9_-]/g, '_')}/`;
}

function blobKey(shopId: string, id: string, mimeType: string): string {
  return `${blobPrefix(shopId)}${id.replace(/[^A-Za-z0-9_-]/g, '_')}.${extensionForMimeType(mimeType)}`;
}

/** Voice log in Postgres (records + labels) with recordings in a blob store. */
export class PostgresVoiceLogStore implements VoiceLogStoreWithAudio {
  private readonly maxAudioPerShop: number;

  /** `maxAudioPerShop` (voiceLog.maxAudioPerShop, spec 4.7): unpinned audio kept per shop. */
  constructor(
    private readonly db: Db,
    private readonly blobs: BlobStore,
    options: { maxAudioPerShop?: number } = {},
  ) {
    this.maxAudioPerShop = options.maxAudioPerShop ?? 100;
  }

  async saveAudio(input: SaveVoiceAudioInput): Promise<VoiceLogAudio> {
    const key = blobKey(input.shopId, input.id, input.mimeType);
    await this.blobs.put(key, input.bytes, input.mimeType);
    await this.pruneAudio(input.shopId, this.maxAudioPerShop).catch(() => 0);
    return {
      path: key,
      mimeType: input.mimeType,
      bytes: input.bytes.byteLength,
      sha256: sha256Hex(input.bytes),
    };
  }

  async append(record: VoiceLogRecord): Promise<void> {
    await this.db
      .insert(voiceLogRecords)
      .values({ id: record.id, shopId: record.shopId, createdAt: record.createdAt, record })
      .onConflictDoUpdate({
        target: voiceLogRecords.id,
        set: { shopId: record.shopId, createdAt: record.createdAt, record },
      });
  }

  async attachLabel(shopId: string, id: string, label: VoiceLogLabel): Promise<boolean> {
    const found = await this.db
      .select({ id: voiceLogRecords.id })
      .from(voiceLogRecords)
      .where(and(eq(voiceLogRecords.shopId, shopId), eq(voiceLogRecords.id, id)))
      .limit(1);
    if (found.length === 0) return false;
    await this.db
      .insert(voiceLogLabels)
      .values({ id: randomUUID(), recordId: id, shopId, at: label.labeledAt, label });
    return true;
  }

  async get(shopId: string, id: string): Promise<VoiceLogRecord | null> {
    const rows = await this.db
      .select()
      .from(voiceLogRecords)
      .where(and(eq(voiceLogRecords.shopId, shopId), eq(voiceLogRecords.id, id)))
      .limit(1);
    return (await this.fold(rows))[0] ?? null;
  }

  async find(id: string): Promise<VoiceLogRecord | null> {
    const rows = await this.db.select().from(voiceLogRecords).where(eq(voiceLogRecords.id, id)).limit(1);
    return (await this.fold(rows))[0] ?? null;
  }

  async list(query: VoiceLogQuery = {}): Promise<VoiceLogRecord[]> {
    const conditions = [
      ...(query.shopId ? [eq(voiceLogRecords.shopId, query.shopId)] : []),
      ...(query.since ? [gte(voiceLogRecords.createdAt, query.since)] : []),
      ...(query.labeledOnly
        ? [
            sql`exists (select 1 from ${voiceLogLabels} where ${voiceLogLabels.shopId} = ${voiceLogRecords.shopId} and ${voiceLogLabels.recordId} = ${voiceLogRecords.id})`,
          ]
        : []),
    ];
    const rows = await this.db
      .select()
      .from(voiceLogRecords)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(voiceLogRecords.createdAt))
      .limit(MAX_LIST);
    return (await this.fold(rows)).sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
    );
  }

  /** Folds the latest label into each record. */
  private async fold(rows: Array<{ id: string; record: unknown }>): Promise<VoiceLogRecord[]> {
    if (rows.length === 0) return [];
    const labelRows = await this.db
      .select()
      .from(voiceLogLabels)
      .where(
        inArray(
          voiceLogLabels.recordId,
          rows.map((r) => r.id),
        ),
      );
    const latest = new Map<string, { at: string; label: VoiceLogLabel }>();
    for (const row of labelRows) {
      const prev = latest.get(row.recordId);
      if (!prev || row.at >= prev.at) latest.set(row.recordId, { at: row.at, label: row.label as VoiceLogLabel });
    }
    return rows.map((row) => {
      const record = row.record as VoiceLogRecord;
      const label = latest.get(row.id)?.label;
      return label ? { ...record, label } : record;
    });
  }

  /** Marks records as pinned (their audio is never pruned). Returns how many were newly pinned. */
  async setPinned(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const changed = await this.db
      .update(voiceLogRecords)
      .set({ pinned: true })
      .where(and(inArray(voiceLogRecords.id, ids), eq(voiceLogRecords.pinned, false)))
      .returning({ id: voiceLogRecords.id });
    return changed.length;
  }

  async readAudio(shopId: string, id: string): Promise<Uint8Array | null> {
    const record = await this.get(shopId, id);
    if (!record?.audio) return null;
    return this.blobs.get(record.audio.path);
  }

  /**
   * Deletes the oldest unpinned audio blobs of one shop beyond `keep`. Pinned ids (the `pinned`
   * column) never count and are never deleted. Text records stay. Returns blobs deleted.
   */
  async pruneAudio(shopId: string, keep = this.maxAudioPerShop): Promise<number> {
    const keys = await this.blobs.list(blobPrefix(shopId));
    if (keys.length <= keep) return 0;
    const rows = await this.db
      .select({ id: voiceLogRecords.id, createdAt: voiceLogRecords.createdAt, pinned: voiceLogRecords.pinned })
      .from(voiceLogRecords)
      .where(eq(voiceLogRecords.shopId, shopId));
    const info = new Map(rows.map((r) => [r.id, r]));
    const candidates = keys
      .map((key) => {
        const id = key.slice(key.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
        const row = info.get(id);
        // A blob with no row yet is the one being saved (audio is stored before its record): newest.
        return { key, pinned: row?.pinned ?? false, createdAt: row?.createdAt ?? NO_ROW_YET };
      })
      .filter((c) => !c.pinned)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.key < b.key ? -1 : 1));
    const excess = candidates.length - keep;
    if (excess <= 0) return 0;
    let deleted = 0;
    for (const c of candidates.slice(0, excess)) {
      try {
        await this.blobs.delete(c.key);
        deleted += 1;
      } catch {
        // already gone
      }
    }
    return deleted;
  }
}
