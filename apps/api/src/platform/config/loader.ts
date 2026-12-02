import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { ENV_MAP, type EnvMapEntry } from './envMap.js';
import { locateConfigDir } from './locate.js';
import { AppConfigSchema, SettingsSchema, type AppConfig, type Profile, type Settings } from './schema.js';
import { substitutePlaceholders } from './substitute.js';

export interface LoadOptions {
  env?: NodeJS.ProcessEnv;
  configDir?: string;
  /** Take the profile from NODE_ENV only, as `loadConfig` always has (KIRAN_PROFILE is switched on in a later step). */
  ignoreKiranProfile?: boolean;
  /** Force the profile (config:print --profile); beats KIRAN_PROFILE and NODE_ENV. */
  profile?: string;
}

export interface ResolvedConfig {
  config: AppConfig;
  settings: Settings;
  profile: Profile;
}

const DEV_JWT_SECRET = 'kiran-local-dev-jwt-secret-change-in-production';
const DEFAULT_VERIFY_TOKEN = 'kiran-whatsapp-verify-token';
/** loader.ts lives in <repo>/apps/api/{src,dist}/platform/config/. */
const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url)).replace(/\/$/, '');

function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseProfile(value: string | undefined): Profile {
  const norm = value?.trim().toLowerCase();
  if (norm === 'production') return 'production';
  if (norm === 'test') return 'test';
  return 'development';
}

/** `KIRAN_PROFILE`, else `NODE_ENV`; anything else is development. */
export function resolveProfile(env: NodeJS.ProcessEnv): Profile {
  return parseProfile(cleanEnv(env['KIRAN_PROFILE']) ?? env['NODE_ENV']);
}

type Tree = Record<string, unknown>;

function isTree(v: unknown): v is Tree {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const prev = out[k];
    out[k] = isTree(prev) && isTree(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

function setPath(tree: Tree, path: string, value: unknown): void {
  const parts = path.split('.');
  let node = tree;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (isTree(next)) node = next;
    else {
      const created: Tree = {};
      node[part] = created;
      node = created;
    }
  }
  node[parts[parts.length - 1] as string] = value;
}

function readFileTree(file: string, env: NodeJS.ProcessEnv): Tree {
  const parsed = parse(readFileSync(file, 'utf8')) as unknown;
  const substituted = substitutePlaceholders(parsed ?? {}, env);
  if (!isTree(substituted)) throw new Error(`${file}: the top level must be a mapping`);
  return substituted;
}

/** The value an environment variable gives its key, or `undefined` when it does not fit (ignored). */
function envValue(entry: EnvMapEntry, raw: string | undefined): unknown {
  const text = cleanEnv(raw);
  if (text === undefined) return undefined;
  switch (entry.kind ?? 'string') {
    case 'int': {
      const n = Number.parseInt(text, 10);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    }
    case 'number': {
      const n = Number(text);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    }
    case 'lower':
      return text.toLowerCase();
    case 'seed':
      return text.toLowerCase() === 'true' || text === '1';
    case 'offFlag':
      return text.toLowerCase() === 'off' ? false : undefined;
    default:
      return text;
  }
}

function formatIssues(error: import('zod').ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

export type ConfigSource = 'base' | 'profile' | 'local' | 'env';

export interface MergedTree {
  tree: Record<string, unknown>;
  /** Which layer last set each leaf key (dotted path). */
  sources: Record<string, ConfigSource>;
  profile: Profile;
}

function markLeaves(tree: Tree, source: ConfigSource, sources: Record<string, ConfigSource>, prefix = ''): void {
  for (const [k, v] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isTree(v)) markLeaves(v, source, sources, path);
    else sources[path] = source;
  }
}

/** Files and environment merged into one settings tree, not yet checked, with the layer of every key. */
export function loadMergedTree(opts: LoadOptions = {}): MergedTree {
  const env0 = opts.env ?? process.env;
  const env = opts.ignoreKiranProfile ? { ...env0, KIRAN_PROFILE: undefined } : env0;
  const profile = opts.profile ? parseProfile(opts.profile) : resolveProfile(env);
  const dir = opts.configDir ?? locateConfigDir(env);
  const sources: Record<string, ConfigSource> = {};

  const baseFile = join(dir, 'application.yaml');
  if (!existsSync(baseFile)) throw new Error(`config file not found: ${baseFile}`);
  let tree = readFileTree(baseFile, env);
  markLeaves(tree, 'base', sources);
  const profileFile = join(dir, `application-${profile}.yaml`);
  if (existsSync(profileFile)) {
    const t = readFileTree(profileFile, env);
    tree = deepMerge(tree, t);
    markLeaves(t, 'profile', sources);
  }
  const localFile = join(dir, 'application-local.yaml');
  if (profile !== 'production' && existsSync(localFile)) {
    const t = readFileTree(localFile, env);
    tree = deepMerge(tree, t);
    markLeaves(t, 'local', sources);
  }
  for (const entry of ENV_MAP) {
    const value = envValue(entry, env[entry.env]);
    if (value !== undefined) {
      setPath(tree, entry.path, value);
      sources[entry.path] = 'env';
    }
  }
  return { tree, sources, profile };
}

/** Merged files + environment, checked, with the derived settings filled in. Pure apart from file reads. */
export function loadResolvedConfig(opts: LoadOptions = {}): ResolvedConfig {
  const { tree, profile } = loadMergedTree(opts);

  const parsed = SettingsSchema.safeParse(tree);
  if (!parsed.success) throw new Error(`invalid configuration: ${formatIssues(parsed.error)}`);
  const s = parsed.data;

  // Derived values, computed the way loadConfig always has.
  const jwtSecret = s.auth.jwtSecret ?? (profile === 'production' ? undefined : DEV_JWT_SECRET);
  if (jwtSecret === undefined) {
    throw new Error('auth.jwtSecret: JWT_SECRET must be set in production');
  }
  const policy = s.auth.loginPolicy?.trim().toLowerCase();
  const loginPolicy =
    policy === 'open' || policy === 'members-only' ? policy : profile === 'production' ? 'members-only' : 'open';
  const seedDemoShop = s.database.seedDemoShop ?? (!s.database.url && profile !== 'production');

  const kind = s.blobStore.kind.trim().toLowerCase();
  if (kind !== 'file' && kind !== 's3') throw new Error(`BLOB_STORE must be "file" or "s3", got "${kind}"`);
  const blobStore: AppConfig['blobStore'] =
    kind === 'file'
      ? { kind: 'file' }
      : (() => {
          const need = (name: string, value: string | undefined): string => {
            if (!value) throw new Error(`${name} must be set when BLOB_STORE=s3`);
            return value;
          };
          const s3 = s.blobStore.s3;
          return {
            kind: 's3' as const,
            endpoint: need('S3_ENDPOINT', s3.endpoint),
            region: need('S3_REGION', s3.region),
            bucket: need('S3_BUCKET', s3.bucket),
            accessKeyId: need('S3_ACCESS_KEY_ID', s3.accessKeyId),
            secretAccessKey: need('S3_SECRET_ACCESS_KEY', s3.secretAccessKey),
          };
        })();

  // A log is on unless switched off; under the test profile it also needs an explicit folder.
  const logOn = (enabled: boolean, dir: string | undefined) => enabled && (profile !== 'test' || dir !== undefined);
  const voiceLogDir = s.voiceLog.dir ?? join(REPO_ROOT, 'data', 'voice-log');
  const correctionLogDir = s.correctionLog.dir ?? join(REPO_ROOT, 'data', 'corrections');

  const settings: Settings = {
    ...s,
    scripts: {
      ...s.scripts,
      photoReplay: {
        catalogPath: s.scripts.photoReplay.catalogPath ?? join(voiceLogDir, 'photo-replay-catalog.json'),
      },
    },
  };

  const config = AppConfigSchema.parse({
    port: s.server.port,
    host: s.server.host,
    nodeEnv: profile,
    loginPolicy,
    ...(s.database.url ? { databaseUrl: s.database.url } : {}),
    jwtSecret,
    jwtExpiresInSeconds: s.auth.jwtExpiresInSeconds,
    otpTtlSeconds: s.auth.otp.ttlSeconds,
    otpMaxWrongGuesses: s.auth.otp.maxWrongGuesses,
    otpMaxRequestsPerHour: s.auth.otp.maxRequestsPerHour,
    adminTokenTtlSeconds: s.admin.tokenTtlSeconds,
    adminLoginWindowSeconds: s.admin.login.windowSeconds,
    adminLoginMaxAttempts: s.admin.login.maxAttempts,
    ...(s.auth.tempMasterOtp ? { tempMasterOtp: s.auth.tempMasterOtp } : {}),
    ...(s.gemini.apiKey ? { geminiApiKey: s.gemini.apiKey } : {}),
    geminiModel: s.gemini.model,
    geminiBaseUrl: s.gemini.baseUrl,
    bodyLimitBytes: s.server.bodyLimitBytes,
    voiceLogMaxAudioPerShop: s.voiceLog.maxAudioPerShop,
    whatsappMaxBotMessageIdsPerDraft: s.whatsapp.maxBotMessageIdsPerDraft,
    ...(s.whatsapp.phoneNumberId ? { whatsappPhoneNumberId: s.whatsapp.phoneNumberId } : {}),
    ...(s.whatsapp.accessToken ? { whatsappAccessToken: s.whatsapp.accessToken } : {}),
    whatsappVerifyToken: s.whatsapp.verifyToken ?? DEFAULT_VERIFY_TOKEN,
    ...(s.whatsapp.appSecret ? { whatsappAppSecret: s.whatsapp.appSecret } : {}),
    seedDemoShop,
    geminiPricing: s.gemini.pricing,
    tallyUrl: s.tally.url,
    tallyTimeoutMs: s.tally.timeoutMs,
    tallyFirstPullDays: s.tally.firstPullDays,
    backupKeep: s.database.backup.keep,
    backupCheckEverySeconds: s.database.backup.checkEverySeconds,
    voiceLogEnabled: logOn(s.voiceLog.enabled, s.voiceLog.dir),
    voiceLogDir,
    correctionLogEnabled: logOn(s.correctionLog.enabled, s.correctionLog.dir),
    correctionLogDir,
    blobStore,
    ...(s.admin.password ? { adminPassword: s.admin.password } : {}),
    ...(s.sentry.dsn ? { sentryDsn: s.sentry.dsn } : {}),
  });

  return { config, settings, profile };
}

/** The flat `AppConfig` the API uses; see `loadResolvedConfig` for the full settings tree. */
export function loadAppConfig(opts: LoadOptions = {}): AppConfig {
  return loadResolvedConfig(opts).config;
}
