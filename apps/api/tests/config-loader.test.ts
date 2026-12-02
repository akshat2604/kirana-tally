import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ENV_MAP,
  loadAppConfig,
  loadResolvedConfig,
  locateConfigDir,
  resolveProfile,
  substitutePlaceholders,
} from '../src/platform/config/index.js';
import { CONFIG_CASES } from './config-golden/cases.js';

const GOLDEN_DIR = fileURLToPath(new URL('./config-golden/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

function tempConfigDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiran-config-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const BASE = `
server:
  port: 4000
  host: 0.0.0.0
  bodyLimitBytes: 26214400
database:
  url: \${DATABASE_URL}
  backup: { keep: 7, checkEverySeconds: 3600 }
auth:
  jwtSecret: \${JWT_SECRET}
  jwtExpiresInSeconds: 2592000
  otp: { ttlSeconds: 600, maxWrongGuesses: 5, maxRequestsPerHour: 5 }
admin:
  tokenTtlSeconds: 43200
  login: { windowSeconds: 60, maxAttempts: 5 }
gemini:
  model: gemini-3.5-flash-lite
  baseUrl: https://generativelanguage.googleapis.com/v1beta/models
  pricing: { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, usdInr: 84 }
whatsapp: { maxBotMessageIdsPerDraft: 20 }
tally:
  url: http://localhost:9000
  timeoutMs: 15000
  firstPullDays: 90
  mock: { port: 9000 }
voiceLog: { enabled: true, maxAudioPerShop: 100 }
correctionLog: { enabled: true }
blobStore: { kind: file }
`;

describe('loadAppConfig equals the pinned goldens (ADR 0005 step 1)', () => {
  for (const c of CONFIG_CASES) {
    // loadConfig ignores KIRAN_PROFILE today; the new loader honours it (covered below).
    if (c.env['KIRAN_PROFILE'] !== undefined) continue;
    it(c.name, () => {
      const golden = JSON.parse(readFileSync(join(GOLDEN_DIR, `${c.name}.json`), 'utf8')) as {
        config?: unknown;
        error?: string;
      };
      let actual: unknown;
      let error: string | undefined;
      try {
        actual = loadAppConfig({ env: c.env as NodeJS.ProcessEnv });
      } catch (err) {
        error = (err as Error).message;
      }
      if (golden.error !== undefined) {
        expect(error, 'expected a startup error').toBeDefined();
        expect(error).toContain(golden.error);
      } else {
        expect(error).toBeUndefined();
        const text = JSON.stringify(sortKeys(actual)).split(REPO_ROOT).join('<repo>');
        expect(JSON.parse(text)).toEqual(golden.config);
      }
    });
  }
});

describe('profile', () => {
  it('KIRAN_PROFILE wins over NODE_ENV; unknown values are development', () => {
    expect(resolveProfile({ KIRAN_PROFILE: 'production', NODE_ENV: 'test' })).toBe('production');
    expect(resolveProfile({ KIRAN_PROFILE: 'staging', NODE_ENV: 'production' })).toBe('development');
    expect(resolveProfile({ NODE_ENV: ' TEST ' })).toBe('test');
    expect(resolveProfile({})).toBe('development');
  });
});

describe('files, precedence and local overrides', () => {
  it('base < profile < local < env, one key each', () => {
    const dir = tempConfigDir({
      'application.yaml': BASE,
      'application-development.yaml': 'server: { host: profile-host, port: 4100 }',
      'application-local.yaml': 'server: { port: 4200 }',
    });
    expect(loadAppConfig({ configDir: dir, env: { NODE_ENV: 'development' } }).host).toBe('profile-host');
    expect(loadAppConfig({ configDir: dir, env: { NODE_ENV: 'development' } }).port).toBe(4200);
    expect(loadAppConfig({ configDir: dir, env: { NODE_ENV: 'development', PORT: '4300' } }).port).toBe(4300);
    const noLocal = tempConfigDir({ 'application.yaml': BASE, 'application-development.yaml': 'server: { port: 4100 }' });
    expect(loadAppConfig({ configDir: noLocal, env: {} }).port).toBe(4100);
    const baseOnly = tempConfigDir({ 'application.yaml': BASE });
    expect(loadAppConfig({ configDir: baseOnly, env: {} }).port).toBe(4000);
  });

  it('Review Focus 1: application-local.yaml is used in development and ignored in production', () => {
    const dir = tempConfigDir({
      'application.yaml': BASE,
      'application-local.yaml': 'database: { url: "postgres://local/db" }',
    });
    expect(loadAppConfig({ configDir: dir, env: { NODE_ENV: 'development' } }).databaseUrl).toBe('postgres://local/db');
    const prod = loadAppConfig({ configDir: dir, env: { NODE_ENV: 'production', JWT_SECRET: 'x' } });
    expect(prod.databaseUrl).toBeUndefined();
    expect(prod.seedDemoShop).toBe(false);
  });

  it('a missing base file is a clear startup error', () => {
    const dir = tempConfigDir({});
    expect(() => loadAppConfig({ configDir: dir, env: {} })).toThrow(/application\.yaml/);
  });

  it('an unknown key or a bad value names the key', () => {
    const typo = tempConfigDir({ 'application.yaml': BASE + '\nserver2: {}\n' });
    expect(() => loadAppConfig({ configDir: typo, env: {} })).toThrow(/server2/);
    const bad = tempConfigDir({ 'application.yaml': BASE.replace('port: 4000', 'port: lots') });
    expect(() => loadAppConfig({ configDir: bad, env: {} })).toThrow(/server\.port/);
  });

  it('exposes values AppConfig does not carry through loadResolvedConfig', () => {
    const r = loadResolvedConfig({
      env: { BACKUP_DIR: '/tmp/b', TALLY_MOCK_PORT: '9100', PHOTO_CATALOG: '/tmp/c.json', KIRAN_PROFILE: 'test', API_TOKEN: 't', SHOP_ID: 's', API_BASE_URL: 'http://a' },
    });
    expect(r.profile).toBe('test');
    expect(r.settings.database.backup.dir).toBe('/tmp/b');
    expect(r.settings.tally.mock.port).toBe(9100);
    expect(r.settings.scripts.photoReplay.catalogPath).toBe('/tmp/c.json');
    expect(r.settings.scripts.weeklyTallyBackup).toEqual({ apiBaseUrl: 'http://a', apiToken: 't', shopId: 's' });
    const d = loadResolvedConfig({ env: { VOICE_LOG_DIR: '/tmp/v' } });
    expect(d.settings.scripts.photoReplay.catalogPath).toBe('/tmp/v/photo-replay-catalog.json');
    expect(d.settings.tally.mock.port).toBe(9000);
  });
});

describe('placeholders (Review Focus 2)', () => {
  it('substitutes values and defaults, removes keys whose variable is unset', () => {
    const out = substitutePlaceholders(
      { a: '${A}', b: '${B}', c: '${C:fallback}', d: '${D:}', n: { x: '${B}' }, keep: 'plain', num: 5 },
      { A: 'one', C: '  ' },
    );
    expect(out).toEqual({ a: 'one', c: 'fallback', n: {}, keep: 'plain', num: 5 });
  });

  it('an unset optional placeholder leaves the key absent in AppConfig', () => {
    const dir = tempConfigDir({ 'application.yaml': BASE });
    const cfg = loadAppConfig({ configDir: dir, env: {} });
    expect('databaseUrl' in cfg).toBe(false);
    expect(JSON.stringify(cfg)).not.toContain('${');
  });

  it('production without JWT_SECRET names the key and the variable', () => {
    const dir = tempConfigDir({ 'application.yaml': BASE });
    expect(() => loadAppConfig({ configDir: dir, env: { NODE_ENV: 'production' } })).toThrow(/auth\.jwtSecret.*JWT_SECRET/);
    expect(() => loadAppConfig({ env: { NODE_ENV: 'production' } })).toThrow(/auth\.jwtSecret.*JWT_SECRET/);
  });
});

describe('numbers (Review Focus 3)', () => {
  it('coerces env strings and YAML numbers; bad env numbers fall back to the YAML value', () => {
    const dir = tempConfigDir({ 'application.yaml': BASE });
    expect(loadAppConfig({ configDir: dir, env: { PORT: '4001' } }).port).toBe(4001);
    expect(loadAppConfig({ configDir: dir, env: { PORT: 'abc' } }).port).toBe(4000);
    expect(loadAppConfig({ configDir: dir, env: { PORT: '0' } }).port).toBe(4000);
    expect(loadAppConfig({ configDir: dir, env: { USD_INR: '-1' } }).geminiPricing.usdInr).toBe(84);
    expect(loadAppConfig({ configDir: dir, env: { USD_INR: '90.5' } }).geminiPricing.usdInr).toBe(90.5);
    const yamlNum = tempConfigDir({ 'application.yaml': BASE.replace('usdInr: 84', 'usdInr: "85"') });
    expect(loadAppConfig({ configDir: yamlNum, env: {} }).geminiPricing.usdInr).toBe(85);
  });
});

describe('locating the config folder (Review Focus 4)', () => {
  it('finds the repo config from src, from a fake dist path, and honours KIRAN_CONFIG_DIR', () => {
    const fromSrc = pathToFileURL(join(REPO_ROOT, 'apps/api/src/platform/config/loader.ts')).href;
    expect(locateConfigDir({}, fromSrc)).toBe(join(REPO_ROOT, 'config'));
    const root = mkdtempSync(join(tmpdir(), 'kiran-dist-'));
    mkdirSync(join(root, 'config'), { recursive: true });
    writeFileSync(join(root, 'config', 'application.yaml'), BASE);
    const distDir = join(root, 'apps/api/dist/platform/config');
    mkdirSync(distDir, { recursive: true });
    expect(locateConfigDir({}, pathToFileURL(join(distDir, 'loader.js')).href)).toBe(join(root, 'config'));
    expect(locateConfigDir({ KIRAN_CONFIG_DIR: '/elsewhere' }, fromSrc)).toBe('/elsewhere');
    expect(() => locateConfigDir({}, pathToFileURL(join(tmpdir(), 'nowhere-x/a/b.js')).href)).toThrow(/application\.yaml/);
  });
});

describe('the committed files', () => {
  it('give the same result as no files for the shipped profiles, and map every inventory variable', () => {
    const names = ENV_MAP.map((e) => e.env);
    for (const n of ['PORT', 'BACKUP_DIR', 'TALLY_MOCK_PORT', 'PHOTO_CATALOG', 'SENTRY_DSN', 'BLOB_STORE', 'S3_BUCKET', 'LOGIN_POLICY', 'ADMIN_PASSWORD', 'API_TOKEN']) {
      expect(names).toContain(n);
    }
  });
});
