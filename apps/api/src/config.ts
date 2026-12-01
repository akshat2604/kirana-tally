import { fileURLToPath } from 'node:url';

export type NodeEnv = 'development' | 'production' | 'test';

/**
 * open: any phone with a valid code can log in and gets a new shop (dev/test default).
 * members-only: only phones with a shop membership can log in (production default).
 */
export type LoginPolicy = 'open' | 'members-only';

/**
 * Gemini price placeholders used only for cost logging (`estimateGeminiCostInr`).
 * The defaults are NOT verified against Google's current price list; set the
 * env vars to the real rates for the model in use.
 */
export interface GeminiPricingConfig {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  usdInr: number;
}

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: NodeEnv;
  /** LOGIN_POLICY. Invalid or missing: members-only in production, open otherwise. */
  loginPolicy: LoginPolicy;
  databaseUrl?: string;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  geminiApiKey?: string;
  geminiModel: string;
  whatsappPhoneNumberId?: string;
  whatsappAccessToken?: string;
  whatsappVerifyToken: string;
  whatsappAppSecret?: string;
  seedDemoShop: boolean;
  geminiPricing: GeminiPricingConfig;
  /** TallyPrime HTTP XML server (TALLY_URL). Demo default: the local mock on port 9000. */
  tallyUrl: string;
  /**
   * Voice training log (VOICE_LOG=off disables). Recordings contain real customer voices:
   * keep the directory private, tell customers, and never commit it.
   */
  voiceLogEnabled: boolean;
  voiceLogDir: string;
  /**
   * Correction log (CORRECTION_LOG=off disables). Append-only record of every correction the
   * shopkeeper makes; kept on the server, never committed.
   */
  correctionLogEnabled: boolean;
  correctionLogDir: string;
  /**
   * ADMIN_PASSWORD. When unset, every /api/admin/* route is off (404).
   */
  adminPassword?: string;
  /** BLOB_STORE: where recordings and photos go. `file` uses `voiceLogDir`; `s3` is Spaces/S3. */
  blobStore: BlobStoreConfig;
  /** SENTRY_DSN. Error reporting is off when unset. */
  sentryDsn?: string;
}

export type BlobStoreConfig =
  | { kind: 'file' }
  | {
      kind: 's3';
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
    };

/** BLOB_STORE=file (default) or s3. s3 needs five S3_* variables; a missing one is a startup error. */
export function loadBlobStoreSettings(env: NodeJS.ProcessEnv): BlobStoreConfig {
  const kind = cleanOptionalEnv(env['BLOB_STORE'])?.toLowerCase() ?? 'file';
  if (kind === 'file') return { kind: 'file' };
  if (kind !== 's3') throw new Error(`BLOB_STORE must be "file" or "s3", got "${kind}"`);
  const need = (name: string): string => {
    const value = cleanOptionalEnv(env[name]);
    if (!value) throw new Error(`${name} must be set when BLOB_STORE=s3`);
    return value;
  };
  return {
    kind: 's3',
    endpoint: need('S3_ENDPOINT'),
    region: need('S3_REGION'),
    bucket: need('S3_BUCKET'),
    accessKeyId: need('S3_ACCESS_KEY_ID'),
    secretAccessKey: need('S3_SECRET_ACCESS_KEY'),
  };
}

/** Default voice-log folder: `<repo>/data/voice-log` (git-ignored via `data/`). */
export const DEFAULT_VOICE_LOG_DIR = fileURLToPath(
  new URL('../../../data/voice-log', import.meta.url),
);

/**
 * VOICE_LOG=off disables logging. Under NODE_ENV=test it is also off unless VOICE_LOG_DIR is set,
 * so test runs never write recordings into the repo.
 */
export function loadVoiceLogSettings(
  env: NodeJS.ProcessEnv,
  nodeEnv: NodeEnv,
): { voiceLogEnabled: boolean; voiceLogDir: string } {
  const flag = cleanOptionalEnv(env['VOICE_LOG'])?.toLowerCase();
  const explicitDir = cleanOptionalEnv(env['VOICE_LOG_DIR']);
  const enabled = flag !== 'off' && (nodeEnv !== 'test' || explicitDir !== undefined);
  return { voiceLogEnabled: enabled, voiceLogDir: explicitDir ?? DEFAULT_VOICE_LOG_DIR };
}

/** Default correction-log folder: `<repo>/data/corrections` (git-ignored via `data/`). */
export const DEFAULT_CORRECTION_LOG_DIR = fileURLToPath(
  new URL('../../../data/corrections', import.meta.url),
);

/**
 * CORRECTION_LOG=off disables logging. Under NODE_ENV=test it is also off unless CORRECTION_LOG_DIR
 * is set, so test runs never write into the repo.
 */
export function loadCorrectionLogSettings(
  env: NodeJS.ProcessEnv,
  nodeEnv: NodeEnv,
): { correctionLogEnabled: boolean; correctionLogDir: string } {
  const flag = cleanOptionalEnv(env['CORRECTION_LOG'])?.toLowerCase();
  const explicitDir = cleanOptionalEnv(env['CORRECTION_LOG_DIR']);
  const enabled = flag !== 'off' && (nodeEnv !== 'test' || explicitDir !== undefined);
  return {
    correctionLogEnabled: enabled,
    correctionLogDir: explicitDir ?? DEFAULT_CORRECTION_LOG_DIR,
  };
}

function cleanOptionalEnv(val: string | undefined): string | undefined {
  const trimmed = val?.trim();
  return trimmed ? trimmed : undefined;
}

function parseNodeEnv(val: string | undefined): NodeEnv {
  const norm = val?.trim().toLowerCase();
  if (norm === 'production') return 'production';
  if (norm === 'test') return 'test';
  return 'development';
}

/** Reads LOGIN_POLICY; anything other than `open` / `members-only` falls back to the NODE_ENV default. */
export function parseLoginPolicy(val: string | undefined, nodeEnv: NodeEnv): LoginPolicy {
  const norm = val?.trim().toLowerCase();
  if (norm === 'open' || norm === 'members-only') return norm;
  return nodeEnv === 'production' ? 'members-only' : 'open';
}

function parsePositiveInt(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parsePositiveNumber(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number(val.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const DEFAULT_GEMINI_PRICING: GeminiPricingConfig = {
  inputPerMillionUsd: 0.1, // PLACEHOLDER: GEMINI_PRICE_INPUT_PER_M_USD
  outputPerMillionUsd: 0.4, // PLACEHOLDER: GEMINI_PRICE_OUTPUT_PER_M_USD
  usdInr: 84, // PLACEHOLDER: USD_INR
};

/** Reads GEMINI_PRICE_INPUT_PER_M_USD, GEMINI_PRICE_OUTPUT_PER_M_USD and USD_INR. */
export function loadGeminiPricing(env: NodeJS.ProcessEnv = process.env): GeminiPricingConfig {
  return {
    inputPerMillionUsd: parsePositiveNumber(
      env['GEMINI_PRICE_INPUT_PER_M_USD'],
      DEFAULT_GEMINI_PRICING.inputPerMillionUsd,
    ),
    outputPerMillionUsd: parsePositiveNumber(
      env['GEMINI_PRICE_OUTPUT_PER_M_USD'],
      DEFAULT_GEMINI_PRICING.outputPerMillionUsd,
    ),
    usdInr: parsePositiveNumber(env['USD_INR'], DEFAULT_GEMINI_PRICING.usdInr),
  };
}

/** JWT_SECRET is required in production; the built-in value is for local development and tests only. */
export function resolveJwtSecret(env: NodeJS.ProcessEnv, nodeEnv: NodeEnv): string {
  const secret = cleanOptionalEnv(env['JWT_SECRET']);
  if (secret) return secret;
  if (nodeEnv === 'production') {
    throw new Error('JWT_SECRET must be set in production');
  }
  return 'kiran-local-dev-jwt-secret-change-in-production';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = parseNodeEnv(env['NODE_ENV']);
  const databaseUrl = cleanOptionalEnv(env['DATABASE_URL']);
  const seedFlag = cleanOptionalEnv(env['SEED_DEMO_SHOP']);
  const seedDemoShop =
    seedFlag !== undefined
      ? seedFlag.toLowerCase() === 'true' || seedFlag === '1'
      : !databaseUrl && nodeEnv !== 'production';

  return {
    port: parsePositiveInt(env['PORT'], 4000),
    host: cleanOptionalEnv(env['HOST']) ?? '0.0.0.0',
    nodeEnv,
    loginPolicy: parseLoginPolicy(cleanOptionalEnv(env['LOGIN_POLICY']), nodeEnv),
    ...(databaseUrl ? { databaseUrl } : {}),
    jwtSecret: resolveJwtSecret(env, nodeEnv),
    jwtExpiresInSeconds: parsePositiveInt(
      env['JWT_EXPIRES_IN_SECONDS'],
      60 * 60 * 24 * 30,
    ),
    ...(cleanOptionalEnv(env['GEMINI_API_KEY'])
      ? { geminiApiKey: cleanOptionalEnv(env['GEMINI_API_KEY']) }
      : {}),
    geminiModel: cleanOptionalEnv(env['GEMINI_MODEL']) ?? 'gemini-3.5-flash-lite',
    ...(cleanOptionalEnv(env['WHATSAPP_PHONE_NUMBER_ID'])
      ? { whatsappPhoneNumberId: cleanOptionalEnv(env['WHATSAPP_PHONE_NUMBER_ID']) }
      : {}),
    ...(cleanOptionalEnv(env['WHATSAPP_ACCESS_TOKEN'])
      ? { whatsappAccessToken: cleanOptionalEnv(env['WHATSAPP_ACCESS_TOKEN']) }
      : {}),
    whatsappVerifyToken:
      cleanOptionalEnv(env['WHATSAPP_VERIFY_TOKEN']) ?? 'kiran-whatsapp-verify-token',
    ...(cleanOptionalEnv(env['WHATSAPP_APP_SECRET'])
      ? { whatsappAppSecret: cleanOptionalEnv(env['WHATSAPP_APP_SECRET']) }
      : {}),
    seedDemoShop,
    geminiPricing: loadGeminiPricing(env),
    tallyUrl: cleanOptionalEnv(env['TALLY_URL']) ?? 'http://localhost:9000',
    ...loadVoiceLogSettings(env, nodeEnv),
    ...loadCorrectionLogSettings(env, nodeEnv),
    blobStore: loadBlobStoreSettings(env),
    ...(cleanOptionalEnv(env['ADMIN_PASSWORD'])
      ? { adminPassword: cleanOptionalEnv(env['ADMIN_PASSWORD']) }
      : {}),
    ...(cleanOptionalEnv(env['SENTRY_DSN']) ? { sentryDsn: cleanOptionalEnv(env['SENTRY_DSN']) } : {}),
  };
}
