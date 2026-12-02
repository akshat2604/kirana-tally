// ADR 0005 group 2: AI, recording, body-size and WhatsApp limits come from config.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { locateConfigDir } from '../src/platform/config/index.js';
import { buildServer } from '../src/server.js';
import { GeminiService } from '../src/services/voice/client.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';

let app: FastifyInstance | undefined;
const dirs: string[] = [];

afterEach(async () => {
  await app?.close();
  app = undefined;
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

function configWith(localYaml: string) {
  const dir = mkdtempSync(join(tmpdir(), 'kiran-ai-group-'));
  dirs.push(dir);
  for (const f of ['application.yaml', 'application-test.yaml']) {
    writeFileSync(join(dir, f), readFileSync(join(locateConfigDir({}), f), 'utf8'));
  }
  writeFileSync(join(dir, 'application-local.yaml'), localYaml);
  return loadConfig({ NODE_ENV: 'test', KIRAN_CONFIG_DIR: dir } as NodeJS.ProcessEnv);
}

describe('defaults equal the values the code used to hold', () => {
  it('has the old values', () => {
    const c = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    expect(c.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(c.geminiBaseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect(c.voiceLogMaxAudioPerShop).toBe(100);
    expect(c.bodyLimitBytes).toBe(25 * 1024 * 1024);
    expect(c.whatsappMaxBotMessageIdsPerDraft).toBe(20);
  });
});

describe('overrides take effect', () => {
  it('voiceLog.maxAudioPerShop: 2 keeps only 2 recordings', async () => {
    const config = configWith('voiceLog:\n  maxAudioPerShop: 2\n');
    expect(config.voiceLogMaxAudioPerShop).toBe(2);
    const dir = await mkdtemp(join(tmpdir(), 'kiran-ai-voicelog-'));
    dirs.push(dir);
    const store = new FileVoiceLogStore(dir, { maxAudioPerShop: config.voiceLogMaxAudioPerShop });
    for (const id of ['a1', 'a2', 'a3']) {
      await store.saveAudio({
        shopId: 'shop-x',
        id,
        createdAt: '2026-12-01T10:00:00.000Z',
        mimeType: 'audio/mp4',
        bytes: Buffer.from(id),
      });
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(await store.pruneAudio('shop-x', 2)).toBe(0);
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(join(dir, 'audio', 'shop-x', '2026-12'))).toHaveLength(2);
  });

  it('server.bodyLimitBytes: 1024 rejects a 2 KB body with 413', async () => {
    const config = configWith('server:\n  bodyLimitBytes: 1024\n');
    const built = await buildServer({ config: { ...config, seedDemoShop: true, databaseUrl: undefined }, logger: false });
    app = built.app;
    await app.ready();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/request-otp',
      payload: { phone: '9829012345', pad: 'x'.repeat(2048) },
    });
    expect(res.statusCode).toBe(413);
  });

  it('gemini.baseUrl is used for requests', async () => {
    const config = configWith('gemini:\n  baseUrl: https://gemini.example.test/models\n');
    let seen = '';
    const fetchFn = (async (url: string) => {
      seen = String(url);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"lines":[]}' }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const gemini = new GeminiService({
      apiKey: 'k',
      model: config.geminiModel,
      apiBaseUrl: config.geminiBaseUrl,
      fetchFn,
    });
    await gemini
      .parseVoiceOrder({ text: 'maggi' }, { items: [], parties: [] } as never)
      .catch(() => undefined);
    expect(seen.startsWith('https://gemini.example.test/models/')).toBe(true);
  });
});
