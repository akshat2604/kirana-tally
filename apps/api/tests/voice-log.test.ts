import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';

const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

/** Gemini stub: returns the same JSON for every call. */
function geminiStub(body: unknown): typeof fetch {
  return (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
}

const CANNED = {
  transcript: 'Ramesh ji ko 2 kilo cheeni, phone 9876543210',
  voucherType: 'SALES',
  paymentMode: 'CASH',
  partyText: null,
  lines: [{ rawText: 'cheeni 2 kilo', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
};

async function login(app: FastifyInstance, deviceId: string): Promise<string> {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  const { devOtp } = otpRes.json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: devOtp,
      deviceId,
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

async function buildWith(voiceLogDir: string, voiceLogEnabled: boolean) {
  return buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      geminiApiKey: 'test-key',
      voiceLogEnabled,
      voiceLogDir,
    },
    fetchImpl: geminiStub(CANNED),
    logger: false,
  });
}

let dir: string;
let app: FastifyInstance;
let token: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'kiran-voice-log-'));
  ({ app } = await buildWith(dir, true));
  await app.ready();
  token = await login(app, 'voice-log-counter');
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function parseVoice(payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: `${base}/ai/parse-voice`,
    headers: auth(token),
    payload,
  });
}

describe('voice training log', () => {
  it('parse-voice writes a record and the audio into the log directory and returns voiceLogId', async () => {
    const res = await parseVoice({ audioBase64: Buffer.from('fake-m4a').toString('base64'), mimeType: 'audio/mp4' });
    expect(res.statusCode, res.body).toBe(201);
    const voiceLogId = res.json().voiceLogId as string;
    expect(voiceLogId).toMatch(/^[0-9a-f-]{36}$/);
    // The raw model JSON is kept in the log, not sent to the client.
    expect(res.json().parsed.rawModelOutput).toBeUndefined();

    const recordsDir = path.join(dir, 'records', DEMO_SHOP_ID);
    const files = await readdir(recordsDir);
    expect(files).toHaveLength(1);
    const lines = (await readFile(path.join(recordsDir, files[0]!), 'utf8')).trim().split('\n');
    const record = JSON.parse(lines.find((l) => l.includes(voiceLogId))!);
    expect(record).toMatchObject({
      id: voiceLogId,
      shopId: DEMO_SHOP_ID,
      channel: 'COUNTER_APP',
      parserSource: 'GEMINI',
      model: 'gemini-3.5-flash-lite',
      transcript: CANNED.transcript,
      rawModelOutput: expect.objectContaining({ lines: CANNED.lines }),
      parsedLines: [expect.objectContaining({ itemText: 'cheeni', qty: 2, unit: 'Kg' })],
      audio: expect.objectContaining({ mimeType: 'audio/mp4', bytes: 'fake-m4a'.length }),
    });
    expect(record.audio.path).toMatch(new RegExp(`^audio/${DEMO_SHOP_ID}/\\d{4}-\\d{2}/${voiceLogId}\\.m4a$`));
    const audioBytes = await readFile(path.join(dir, record.audio.path), 'utf8');
    expect(audioBytes).toBe('fake-m4a');
  });

  it('syncing a bill with voiceLogIds labels the record; export returns ndjson without phone numbers', async () => {
    const parsed = await parseVoice({ transcript: 'cheeni do kilo' });
    const voiceLogId = parsed.json().voiceLogId as string;
    expect(voiceLogId).toBeTruthy();

    const items = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(token) });
    const sugar = (items.json().items as Array<Record<string, unknown>>).find(
      (i) => i.id === 'item-cheeni-loose',
    )!;
    const sync = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(token),
      payload: {
        invoices: [
          {
            clientEventId: '22222222-2222-4222-8222-222222222222',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            voiceLogIds: [voiceLogId],
            lines: [
              {
                itemId: sugar.id,
                itemName: sugar.name,
                qty: 3,
                unit: sugar.baseUnit,
                rate: sugar.sellingPrice,
                isTaxInclusive: true,
                gstSlab: sugar.gstSlab,
              },
            ],
          },
        ],
      },
    });
    expect(sync.statusCode, sync.body).toBe(200);
    const invoiceNumber = sync.json().results[0].invoice.invoiceNumber as string;

    const exported = await app.inject({
      method: 'GET',
      url: `${base}/voice-log/export?labeledOnly=true`,
      headers: auth(token),
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-type']).toContain('application/x-ndjson');
    const rows = exported.body.trim().split('\n').map((l) => JSON.parse(l));
    const row = rows.find((r) => r.id === voiceLogId);
    expect(row).toMatchObject({
      labeled: true,
      target: {
        invoiceNumber,
        lines: [expect.objectContaining({ itemId: 'item-cheeni-loose', qty: 3 })],
        diffs: [expect.objectContaining({ parsedIndex: 0 })],
      },
    });
    expect(exported.body).not.toMatch(/9876543210/);
  });

  it('export with since= drops older records', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${base}/voice-log/export?since=2999-01-01`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('');
  });

  it('export rejects requests without a valid token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${base}/voice-log/export`,
      headers: auth('not-a-counter-token'),
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('voice training log turned off', () => {
  it('VOICE_LOG=off writes nothing and returns voiceLogId null', async () => {
    const offDir = await mkdtemp(path.join(tmpdir(), 'kiran-voice-log-off-'));
    const off = await buildWith(offDir, false);
    try {
      await off.app.ready();
      const offToken = await login(off.app, 'voice-log-off');
      const res = await off.app.inject({
        method: 'POST',
        url: `${base}/ai/parse-voice`,
        headers: auth(offToken),
        payload: { transcript: 'cheeni do kilo', audioBase64: Buffer.from('x').toString('base64') },
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().voiceLogId).toBeNull();
      await expect(readdir(offDir)).resolves.toEqual([]);
    } finally {
      await off.app.close();
      await rm(offDir, { recursive: true, force: true });
    }
  });
});

describe('voice recording cap (spec 4.7)', () => {
  it('keeps the newest 100 unpinned recordings per shop; pinned replay recordings are never deleted', async () => {
    const capDir = await mkdtemp(path.join(tmpdir(), 'kiran-voice-cap-'));
    try {
      const store = new FileVoiceLogStore(capDir);
      const shopId = 'cap-shop';
      // Two pinned cases (oldest) plus 103 unpinned recordings: 105 files in all.
      await writeFile(path.join(capDir, 'pinned.json'), JSON.stringify(['pin-0', 'pin-1']), 'utf8');
      const ids = ['pin-0', 'pin-1', ...Array.from({ length: 103 }, (_, i) => `rec-${String(i).padStart(3, '0')}`)];
      const base = 1_600_000_000; // seconds; explicit mtimes make "oldest" well defined
      for (let i = 0; i < ids.length; i++) {
        const saved = await store.saveAudio({
          shopId,
          id: ids[i]!,
          createdAt: '2026-11-29T10:00:00.000Z',
          bytes: Buffer.from(`audio-${i}`),
          mimeType: 'audio/mp4',
        });
        await utimes(path.join(capDir, saved.path), base + i, base + i);
      }
      await store.pruneAudio(shopId, 100);

      const monthDir = path.join(capDir, 'audio', shopId, '2026-11');
      const remaining = (await readdir(monthDir)).map((f) => f.replace(/\.m4a$/, '')).sort();
      const unpinned = remaining.filter((id) => !id.startsWith('pin-'));
      expect(unpinned).toHaveLength(100);
      expect(remaining).toContain('pin-0');
      expect(remaining).toContain('pin-1');
      expect(remaining).toHaveLength(102);
      // The three oldest unpinned recordings are gone; the newest 100 remain.
      expect(remaining).not.toContain('rec-000');
      expect(remaining).not.toContain('rec-001');
      expect(remaining).not.toContain('rec-002');
      expect(remaining).toContain('rec-003');
      expect(remaining).toContain('rec-102');

      // Text records are not part of the audio cap: the records file is left exactly as it was.
      const recordsFile = path.join(capDir, 'records', shopId, '2026-11.jsonl');
      await mkdir(path.dirname(recordsFile), { recursive: true });
      const recordsText = '{"id":"text-only"}\n';
      await writeFile(recordsFile, recordsText, 'utf8');
      await store.pruneAudio(shopId, 100);
      await expect(readFile(recordsFile, 'utf8')).resolves.toBe(recordsText);
    } finally {
      await rm(capDir, { recursive: true, force: true });
    }
  });

  it('pruneAudio returns 0 when nothing is over the cap and tolerates a missing pinned.json', async () => {
    const smallDir = await mkdtemp(path.join(tmpdir(), 'kiran-voice-small-'));
    try {
      const store = new FileVoiceLogStore(smallDir);
      await store.saveAudio({
        shopId: 'small-shop',
        id: 'only-one',
        createdAt: '2026-11-29T10:00:00.000Z',
        bytes: Buffer.from('x'),
        mimeType: 'audio/mp4',
      });
      await expect(store.pruneAudio('small-shop', 100)).resolves.toBe(0);
    } finally {
      await rm(smallDir, { recursive: true, force: true });
    }
  });
});
