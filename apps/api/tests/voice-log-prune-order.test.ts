import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import type { VoiceLogRecord } from '@kirana/knowledge';
import { MemoryBlobStore, S3BlobStore, type S3Like } from '../src/platform/blobStore.js';
import { dbSchema, voiceLogRecords } from '../src/db/schema.js';
import { PostgresVoiceLogStore } from '../src/services/voiceLogPostgres.js';

describe('Postgres voice log: the cap-100 prune on save', () => {
  it('never deletes the recording just saved; drops the oldest unpinned; keeps pinned', async () => {
    const client = await PGlite.create();
    const db = drizzle(client, { schema: dbSchema });
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../drizzle') });
    const store = new PostgresVoiceLogStore(db, new MemoryBlobStore());
    // Same order as captureVoiceLog: audio first, record after.
    for (let i = 0; i < 102; i += 1) {
      const id = `r${String(i).padStart(3, '0')}`;
      const createdAt = new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString();
      const audio = await store.saveAudio({ shopId: 'a', id, createdAt, bytes: Buffer.from([i]), mimeType: 'audio/mp4' });
      const record = { id, shopId: 'a', createdAt, channel: 'COUNTER_APP', audio, transcript: id } as unknown as VoiceLogRecord;
      await store.append(record);
      if (i === 0) await db.update(voiceLogRecords).set({ pinned: true }).where(eq(voiceLogRecords.id, id));
    }
    expect(await store.readAudio('a', 'r101')).not.toBeNull(); // newest
    expect(await store.readAudio('a', 'r100')).not.toBeNull();
    expect(await store.readAudio('a', 'r000')).not.toBeNull(); // pinned
    expect(await store.readAudio('a', 'r001')).toBeNull(); // oldest unpinned
    expect(await store.readAudio('a', 'r002')).not.toBeNull();
    await client.close();
  }, 60_000);
});

describe('S3BlobStore', () => {
  it('get returns null when the response has no Body', async () => {
    const client: S3Like = { send: async () => ({}) };
    const s = new S3BlobStore({ endpoint: 'http://x', region: 'r', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's', client });
    expect(await s.get('voice-log/a/x.m4a')).toBeNull();
  });
});
