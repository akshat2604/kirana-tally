// One suite run against every log/blob implementation: file, memory, S3 (fake client), Postgres (PGlite).
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import type { VoiceLogLabel, VoiceLogRecord } from '@kirana/knowledge';
import { FileBlobStore, MemoryBlobStore, S3BlobStore, type BlobStore, type S3Like } from '../src/platform/blobStore.js';
import { loadBlobStoreSettings } from '../src/config.js';
import { dbSchema, voiceLogRecords } from '../src/db/schema.js';
import { FileVoiceLogStore, type VoiceLogStoreWithAudio } from '../src/services/voiceLogStore.js';
import { PostgresVoiceLogStore } from '../src/services/voiceLogPostgres.js';
import { FileCorrectionLogStore, MemoryCorrectionLogStore, type CorrectionEvent, type CorrectionLogStore } from '../src/services/correctionLog.js';
import { PostgresCorrectionLogStore } from '../src/services/correctionLogPostgres.js';
import { buildServer } from '../src/server.js';

/** Minimal S3 stand-in: objects in a Map, dispatching on the command's class name. */
function fakeS3(): S3Like {
  const objects = new Map<string, Uint8Array>();
  return {
    async send(command: unknown) {
      const c = command as { constructor: { name: string }; input: Record<string, any> };
      const { Key, Prefix, Body } = c.input;
      switch (c.constructor.name) {
        case 'PutObjectCommand':
          objects.set(Key, new Uint8Array(Body));
          return {};
        case 'GetObjectCommand': {
          const found = objects.get(Key);
          if (!found) throw Object.assign(new Error('nope'), { name: 'NoSuchKey' });
          return { Body: { transformToByteArray: async () => found } };
        }
        case 'DeleteObjectCommand':
          objects.delete(Key);
          return {};
        case 'ListObjectsV2Command':
          return { Contents: [...objects.keys()].filter((k) => k.startsWith(Prefix)).map((k) => ({ Key: k })), IsTruncated: false };
        default:
          throw new Error(`unexpected ${c.constructor.name}`);
      }
    },
  };
}

interface Handle<T> {
  store: T;
  close: () => Promise<void>;
}

const blobImpls: Array<[string, () => Promise<Handle<BlobStore>>]> = [
  ['memory', async () => ({ store: new MemoryBlobStore(), close: async () => {} })],
  [
    'file',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'blob-'));
      return { store: new FileBlobStore(dir), close: () => rm(dir, { recursive: true, force: true }) };
    },
  ],
  [
    's3 (fake client)',
    async () => ({
      store: new S3BlobStore({ endpoint: 'http://x', region: 'r', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', client: fakeS3() }),
      close: async () => {},
    }),
  ],
];

describe.each(blobImpls)('BlobStore (%s)', (_name, make) => {
  let h: Handle<BlobStore>;
  beforeEach(async () => {
    h = await make();
  });
  afterEach(async () => h.close());

  it('puts, gets, lists by prefix and deletes', async () => {
    await h.store.put('voice-log/shop-a/r1.m4a', new Uint8Array([1, 2, 3]), 'audio/mp4');
    await h.store.put('voice-log/shop-a/r2.m4a', new Uint8Array([4]), 'audio/mp4');
    await h.store.put('voice-log/shop-b/r3.m4a', new Uint8Array([5]), 'audio/mp4');
    expect([...(await h.store.get('voice-log/shop-a/r1.m4a'))!]).toEqual([1, 2, 3]);
    expect(await h.store.list('voice-log/shop-a/')).toEqual(['voice-log/shop-a/r1.m4a', 'voice-log/shop-a/r2.m4a']);
    await h.store.delete('voice-log/shop-a/r1.m4a');
    await h.store.delete('voice-log/shop-a/never-existed.m4a');
    expect(await h.store.get('voice-log/shop-a/r1.m4a')).toBeNull();
    expect(await h.store.list('voice-log/shop-a/')).toEqual(['voice-log/shop-a/r2.m4a']);
  });
});

async function pgDb() {
  const client = await PGlite.create();
  const db = drizzle(client, { schema: dbSchema });
  await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../drizzle') });
  return { db, client };
}

const voiceImpls: Array<[string, () => Promise<Handle<VoiceLogStoreWithAudio> & { blobs?: BlobStore; pin?: (id: string) => Promise<void> }>]> = [
  [
    'file',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'vl-'));
      return { store: new FileVoiceLogStore(dir), close: () => rm(dir, { recursive: true, force: true }) };
    },
  ],
  [
    'postgres + memory blobs',
    async () => {
      const { db, client } = await pgDb();
      const blobs = new MemoryBlobStore();
      return {
        store: new PostgresVoiceLogStore(db, blobs),
        blobs,
        pin: async (id) => {
          await db.update(voiceLogRecords).set({ pinned: true }).where(eq(voiceLogRecords.id, id));
        },
        close: () => client.close(),
      };
    },
  ],
];

function record(shopId: string, id: string, createdAt: string, audio?: VoiceLogRecord['audio']): VoiceLogRecord {
  return {
    id,
    shopId,
    createdAt,
    channel: 'COUNTER_APP',
    ...(audio ? { audio } : {}),
    transcript: `t-${id}`,
    parserSource: 'GEMINI',
    model: 'm',
    parsedLines: [],
  } as VoiceLogRecord;
}

const label = (labeledAt: string, invoiceNumber = 'N1'): VoiceLogLabel =>
  ({ labeledAt, source: 'FINAL_BILL', invoiceId: 'inv', invoiceNumber, finalLines: [], diffs: [], addedByOwner: [] }) as VoiceLogLabel;

describe.each(voiceImpls)('VoiceLogStore (%s)', (_name, make) => {
  let h: Awaited<ReturnType<(typeof voiceImpls)[number][1]>>;
  beforeEach(async () => {
    h = await make();
  }, 60_000);
  afterEach(async () => h.close());

  it('appends, gets and lists in time order, filtered by shop and since', async () => {
    const s = h.store;
    await s.append(record('a', 'r2', '2026-12-02T10:00:00.000Z'));
    await s.append(record('a', 'r1', '2026-12-01T10:00:00.000Z'));
    await s.append(record('b', 'r3', '2026-12-02T11:00:00.000Z'));
    expect((await s.list({ shopId: 'a' })).map((r) => r.id)).toEqual(['r1', 'r2']);
    expect((await s.list({ shopId: 'a', since: '2026-12-02T00:00:00.000Z' })).map((r) => r.id)).toEqual(['r2']);
    expect((await s.list()).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect((await s.get('a', 'r1'))?.transcript).toBe('t-r1');
    expect(await s.get('b', 'r1')).toBeNull();
    expect((await s.find('r3'))?.shopId).toBe('b');
    expect(await s.find('nope')).toBeNull();
  });

  it('folds the latest label into the record; a missing id returns false', async () => {
    const s = h.store;
    await s.append(record('a', 'r1', '2026-12-01T10:00:00.000Z'));
    expect(await s.attachLabel('a', 'r1', label('2026-12-01T11:00:00.000Z', 'OLD'))).toBe(true);
    expect(await s.attachLabel('a', 'r1', label('2026-12-01T12:00:00.000Z', 'NEW'))).toBe(true);
    expect(await s.attachLabel('a', 'missing', label('2026-12-01T12:00:00.000Z'))).toBe(false);
    expect((await s.get('a', 'r1'))?.label?.invoiceNumber).toBe('NEW');
    expect((await s.list({ shopId: 'a', labeledOnly: true })).map((r) => r.id)).toEqual(['r1']);
    await s.append(record('a', 'r2', '2026-12-01T13:00:00.000Z'));
    expect((await s.list({ shopId: 'a', labeledOnly: true })).map((r) => r.id)).toEqual(['r1']);
  });

  it('saves audio, reads it back, and returns null for a record with no audio', async () => {
    const s = h.store;
    const audio = await s.saveAudio({ shopId: 'a', id: 'r1', createdAt: '2026-12-01T10:00:00.000Z', bytes: Buffer.from([9, 8, 7]), mimeType: 'audio/mp4' });
    await s.append(record('a', 'r1', '2026-12-01T10:00:00.000Z', audio));
    await s.append(record('a', 'r2', '2026-12-01T10:05:00.000Z'));
    expect([...(await s.readAudio('a', 'r1'))!]).toEqual([9, 8, 7]);
    expect(await s.readAudio('a', 'r2')).toBeNull();
    expect(await s.readAudio('a', 'unknown')).toBeNull();
  });

  it('pruneAudio(shop, 2) with 3 recordings deletes the oldest unpinned and keeps pinned ones', async () => {
    const s = h.store;
    for (const [i, id] of ['p1', 'p2', 'p3'].entries()) {
      const createdAt = `2026-12-01T10:0${i}:00.000Z`;
      const audio = await s.saveAudio({ shopId: 'a', id, createdAt, bytes: Buffer.from([i]), mimeType: 'audio/mp4' });
      await s.append(record('a', id, createdAt, audio));
      if (!h.pin) await utimes(path.join((s as unknown as { rootDir: string }).rootDir, audio.path), new Date(2026, 11, 1, 10, i), new Date(2026, 11, 1, 10, i));
    }
    expect(await s.pruneAudio('a', 2)).toBe(1);
    expect(await s.readAudio('a', 'p1')).toBeNull();
    expect(await s.readAudio('a', 'p2')).not.toBeNull();
    expect(await s.readAudio('a', 'p3')).not.toBeNull();
  });

  it('pruneAudio never deletes a pinned recording', async () => {
    const s = h.store;
    if (!h.pin) return; // file store pins through pinned.json, covered by the existing voice-log tests
    for (const [i, id] of ['p1', 'p2', 'p3'].entries()) {
      const createdAt = `2026-12-01T10:0${i}:00.000Z`;
      const audio = await s.saveAudio({ shopId: 'a', id, createdAt, bytes: Buffer.from([i]), mimeType: 'audio/mp4' });
      await s.append(record('a', id, createdAt, audio));
    }
    await h.pin('p1');
    expect(await s.pruneAudio('a', 1)).toBe(1);
    expect(await s.readAudio('a', 'p1')).not.toBeNull();
    expect(await s.readAudio('a', 'p2')).toBeNull();
    expect(await s.readAudio('a', 'p3')).not.toBeNull();
  });

  it('uses blob key voice-log/<shop>/<id>.<ext>', async () => {
    if (!h.blobs) return;
    const audio = await h.store.saveAudio({ shopId: 'a', id: 'r1', createdAt: '2026-12-01T10:00:00.000Z', bytes: Buffer.from([1]), mimeType: 'audio/mp4' });
    expect(audio.path).toBe('voice-log/a/r1.m4a');
    expect(await h.blobs.list('voice-log/a/')).toEqual(['voice-log/a/r1.m4a']);
  });
});

const event = (id: string, shopId: string, at: string): CorrectionEvent => ({
  id,
  shopId,
  at,
  kind: 'ITEM_RENAMED',
  entity: { type: 'item', id: 'i1' },
  before: 'a',
  after: 'b',
});

const correctionImpls: Array<[string, () => Promise<Handle<CorrectionLogStore>>]> = [
  ['memory', async () => ({ store: new MemoryCorrectionLogStore(), close: async () => {} })],
  [
    'file',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'cl-'));
      return { store: new FileCorrectionLogStore(dir), close: () => rm(dir, { recursive: true, force: true }) };
    },
  ],
  [
    'postgres',
    async () => {
      const { db, client } = await pgDb();
      return { store: new PostgresCorrectionLogStore(db), close: () => client.close() };
    },
  ],
];

describe.each(correctionImpls)('CorrectionLogStore (%s)', (_name, make) => {
  let h: Handle<CorrectionLogStore>;
  beforeEach(async () => {
    h = await make();
  }, 60_000);
  afterEach(async () => h.close());

  it('lists one shop in time order and honours inclusive from/to days', async () => {
    const s = h.store;
    await s.append(event('e3', 'a', '2026-12-03T23:59:59.000Z'));
    await s.append(event('e1', 'a', '2026-12-01T00:00:00.000Z'));
    await s.append(event('e2', 'a', '2026-12-02T12:00:00.000Z'));
    await s.append(event('e4', 'a', '2026-12-04T00:00:00.000Z'));
    await s.append(event('x', 'b', '2026-12-02T12:00:00.000Z'));
    expect((await s.list('a')).map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect((await s.list('a', { from: '2026-12-02', to: '2026-12-03' })).map((e) => e.id)).toEqual(['e2', 'e3']);
    expect((await s.list('a', { to: '2026-12-01' })).map((e) => e.id)).toEqual(['e1']);
    expect((await s.list('a', { from: '2026-12-04' })).map((e) => e.id)).toEqual(['e4']);
  });
});

describe('blob store config', () => {
  it('defaults to file and names a missing S3 variable', () => {
    expect(loadBlobStoreSettings({})).toEqual({ kind: 'file' });
    expect(() => loadBlobStoreSettings({ BLOB_STORE: 's3', S3_ENDPOINT: 'e', S3_REGION: 'r', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k' })).toThrow(/S3_SECRET_ACCESS_KEY/);
    expect(loadBlobStoreSettings({ BLOB_STORE: 's3', S3_ENDPOINT: 'e', S3_REGION: 'r', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' }).kind).toBe('s3');
  });
});

describe('admin audio route reads through the store', () => {
  it('returns bytes and type for a record with audio, and 404 AUDIO_NOT_FOUND when the file is gone', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'adm-'));
    const { app, ctx } = await buildServer({
      config: { nodeEnv: 'test', voiceLogEnabled: true, voiceLogDir: dir, adminPassword: 'pw' },
      logger: false,
    });
    try {
      const token = (await app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: 'pw' } })).json().token as string;
      const store = ctx.voiceLog!;
      const audio = await store.saveAudio({ shopId: 'shop-demo-rajasthan', id: 'ra', createdAt: '2026-12-01T10:00:00.000Z', bytes: Buffer.from([1, 2, 3]), mimeType: 'audio/mp4' });
      await store.append(record('shop-demo-rajasthan', 'ra', '2026-12-01T10:00:00.000Z', audio));
      const ok = await app.inject({ method: 'GET', url: '/api/admin/recordings/ra/audio', headers: { authorization: `Bearer ${token}` } });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['content-type']).toContain('audio/mp4');
      expect([...ok.rawPayload]).toEqual([1, 2, 3]);
      await rm(path.join(dir, audio.path));
      const gone = await app.inject({ method: 'GET', url: '/api/admin/recordings/ra/audio', headers: { authorization: `Bearer ${token}` } });
      expect(gone.statusCode).toBe(404);
      expect(gone.json().code).toBe('AUDIO_NOT_FOUND');
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
