import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import { dbSchema, voiceLogRecords } from '../src/db/schema.js';
import { MemoryBlobStore } from '../src/platform/blobStore.js';
import { PostgresVoiceLogStore } from '../src/services/voiceLogPostgres.js';
import { PostgresCorrectionLogStore } from '../src/services/correctionLogPostgres.js';
import { importLogs } from '../src/services/logImport.js';

const AUDIO = new Uint8Array([1, 2, 3, 4, 5, 250]);

function record(id: string, shopId: string, createdAt: string, audioPath?: string) {
  return {
    id,
    shopId,
    createdAt,
    channel: 'COUNTER_VOICE',
    transcript: `t-${id}`,
    model: 'm',
    parsedLines: [],
    ...(audioPath ? { audio: { path: audioPath, mimeType: 'audio/mp4', bytes: AUDIO.length, sha256: 'x' } } : {}),
  };
}
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

let dir: string;
let client: PGlite;
let db: ReturnType<typeof drizzle<typeof dbSchema>>;
let blobs: MemoryBlobStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'logimport-'));
  const vl = path.join(dir, 'voice-log');
  await mkdir(path.join(vl, 'records', 'shop-a'), { recursive: true });
  await mkdir(path.join(vl, 'records', 'shop-b'), { recursive: true });
  await mkdir(path.join(vl, 'audio', 'shop-a', '2026-11'), { recursive: true });
  await writeFile(path.join(vl, 'audio', 'shop-a', '2026-11', 'r1.m4a'), AUDIO);
  await writeFile(
    path.join(vl, 'records', 'shop-a', '2026-11.jsonl'),
    jsonl([
      record('r1', 'shop-a', '2026-11-03T10:00:00.000Z', 'audio/shop-a/2026-11/r1.m4a'),
      record('r2', 'shop-a', '2026-11-04T10:00:00.000Z', 'audio/shop-a/2026-11/gone.m4a'),
      { type: 'label', id: 'r1', label: { labeledAt: '2026-11-05T00:00:00.000Z', source: 'FINAL_BILL', invoiceId: 'inv1', invoiceNumber: '26-27/C-0001', finalLines: [], diffs: [], addedByOwner: [] } },
    ]) + '{"torn',
  );
  await writeFile(path.join(vl, 'records', 'shop-b', '2026-11.jsonl'), jsonl([record('r3', 'shop-b', '2026-11-06T10:00:00.000Z')]));
  await writeFile(path.join(vl, 'pinned.json'), JSON.stringify(['r1']));
  await mkdir(path.join(dir, 'corrections', 'shop-a'), { recursive: true });
  await writeFile(
    path.join(dir, 'corrections', 'shop-a', '2026-11.jsonl'),
    jsonl([
      { id: 'c1', shopId: 'shop-a', at: '2026-11-03T11:00:00.000Z', kind: 'ITEM_RENAMED', entity: { type: 'item', id: 'i' }, before: 'a', after: 'b' },
      { id: 'c2', shopId: 'shop-a', at: '2026-11-03T12:00:00.000Z', kind: 'ITEM_RENAMED', entity: { type: 'item', id: 'i' }, before: 'b', after: 'c' },
    ]),
  );
  client = await PGlite.create();
  db = drizzle(client, { schema: dbSchema });
  await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../drizzle') });
  blobs = new MemoryBlobStore();
});

afterEach(async () => {
  await client.close();
  await rm(dir, { recursive: true, force: true });
});

describe('importLogs', () => {
  it('moves records, labels, audio, pins and corrections, and is repeatable', async () => {
    const voice = new PostgresVoiceLogStore(db as never, blobs);
    const corrections = new PostgresCorrectionLogStore(db as never);
    const params = {
      voiceLogDir: path.join(dir, 'voice-log'),
      correctionsDir: path.join(dir, 'corrections'),
      target: { voice, corrections },
    };
    const before = await readFile(path.join(dir, 'voice-log', 'records', 'shop-a', '2026-11.jsonl'), 'utf8');

    const first = await importLogs(params);
    expect(first).toMatchObject({ records: 3, labels: 1, audio: 1, pinned: 1, corrections: 2, skipped: 0, missingAudio: 1 });

    expect(await voice.readAudio('shop-a', 'r1')).toEqual(AUDIO);
    expect((await voice.get('shop-a', 'r1'))?.label?.invoiceNumber).toBe('26-27/C-0001');
    const r2 = await voice.get('shop-a', 'r2');
    expect(r2?.audio).toBeUndefined();
    expect(await voice.get('shop-b', 'r3')).not.toBeNull();
    const [row] = await db.select().from(voiceLogRecords).where(eq(voiceLogRecords.id, 'r1'));
    expect(row?.pinned).toBe(true);
    expect((await corrections.list('shop-a')).map((e) => e.id)).toEqual(['c1', 'c2']);

    const second = await importLogs(params);
    expect(second).toMatchObject({ records: 0, labels: 0, audio: 0, pinned: 0, corrections: 0, missingAudio: 0 });
    expect(second.skipped).toBe(3 + 1 + 2);
    expect(await voice.list()).toHaveLength(3);
    expect(await corrections.list('shop-a')).toHaveLength(2);

    expect(await readFile(path.join(dir, 'voice-log', 'records', 'shop-a', '2026-11.jsonl'), 'utf8')).toBe(before);
  });
  it('keeps the audio of a pinned record while pruning a shop with more than 100 recordings', async () => {
    const vl = path.join(dir, 'voice-log');
    await mkdir(path.join(vl, 'audio', 'shop-c'), { recursive: true });
    const rows = [];
    for (let i = 0; i < 105; i += 1) {
      const id = `c${String(i).padStart(3, '0')}`;
      await writeFile(path.join(vl, 'audio', 'shop-c', `${id}.m4a`), AUDIO);
      rows.push(record(id, 'shop-c', `2026-10-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`, `audio/shop-c/${id}.m4a`));
    }
    await mkdir(path.join(vl, 'records', 'shop-c'), { recursive: true });
    await writeFile(path.join(vl, 'records', 'shop-c', '2026-10.jsonl'), jsonl(rows) + '{"id":5}\n');
    await writeFile(path.join(vl, 'pinned.json'), JSON.stringify(['c000']));
    const voice = new PostgresVoiceLogStore(db as never, blobs);
    const corrections = new PostgresCorrectionLogStore(db as never);
    const result = await importLogs({ voiceLogDir: vl, target: { voice, corrections } });
    expect(result.invalid).toBe(1);
    expect(await voice.readAudio('shop-c', 'c000')).not.toBeNull();
    expect(await voice.readAudio('shop-c', 'c104')).not.toBeNull();
    expect(await voice.readAudio('shop-c', 'c001')).toBeNull();
    const kept = (await blobs.list('')).filter((k) => k.includes('shop-c'));
    expect(kept).toHaveLength(101);
  });
});
