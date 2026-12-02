import { loadAppConfig } from './platform/config/index.js';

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
  /** auth.otp.ttlSeconds: how long a login code lives. */
  otpTtlSeconds: number;
  /** auth.otp.maxWrongGuesses: a code is burnt after this many wrong guesses. */
  otpMaxWrongGuesses: number;
  /** auth.otp.maxRequestsPerHour: members-only, per phone. */
  otpMaxRequestsPerHour: number;
  /** admin.tokenTtlSeconds: admin session length. */
  adminTokenTtlSeconds: number;
  /** admin.login.windowSeconds / maxAttempts: admin sign-in attempts per IP per window. */
  adminLoginWindowSeconds: number;
  adminLoginMaxAttempts: number;
  /** TEMP_MASTER_OTP. TEMPORARY, remove with WhatsApp OTP: a fixed login PIN. Unset: no fixed PIN. */
  tempMasterOtp?: string;
  geminiApiKey?: string;
  geminiModel: string;
  /** gemini.baseUrl */
  geminiBaseUrl: string;
  /** server.bodyLimitBytes: largest request body. */
  bodyLimitBytes: number;
  /** voiceLog.maxAudioPerShop: unpinned recordings kept per shop. */
  voiceLogMaxAudioPerShop: number;
  /** whatsapp.maxBotMessageIdsPerDraft */
  whatsappMaxBotMessageIdsPerDraft: number;
  whatsappPhoneNumberId?: string;
  whatsappAccessToken?: string;
  whatsappVerifyToken: string;
  whatsappAppSecret?: string;
  seedDemoShop: boolean;
  geminiPricing: GeminiPricingConfig;
  /** TallyPrime HTTP XML server (TALLY_URL). Demo default: the local mock on port 9000. */
  tallyUrl: string;
  /** tally.timeoutMs: how long one request to TallyPrime may take. */
  tallyTimeoutMs: number;
  /** tally.firstPullDays: how far back the first Tally sales pull goes. */
  tallyFirstPullDays: number;
  /** database.backup.keep: daily backups kept. */
  backupKeep: number;
  /** database.backup.checkEverySeconds: how often to check for a new day's backup. */
  backupCheckEverySeconds: number;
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

/** Every setting comes from the config loader (ADR 0005); these helpers keep the older signatures. */
function loadWith(env: NodeJS.ProcessEnv, nodeEnv?: NodeEnv): AppConfig {
  if (nodeEnv === undefined) return loadAppConfig({ env });
  // A production profile needs a JWT secret; these helpers never use it.
  return loadAppConfig({ env: { JWT_SECRET: 'unused', ...env, NODE_ENV: nodeEnv } });
}

/** BLOB_STORE=file (default) or s3. s3 needs five S3_* variables; a missing one is a startup error. */
export function loadBlobStoreSettings(env: NodeJS.ProcessEnv): BlobStoreConfig {
  return loadWith({ JWT_SECRET: 'unused', ...env }).blobStore;
}

/** VOICE_LOG=off disables logging. Under the test profile it is also off unless VOICE_LOG_DIR is set. */
export function loadVoiceLogSettings(
  env: NodeJS.ProcessEnv,
  nodeEnv: NodeEnv,
): { voiceLogEnabled: boolean; voiceLogDir: string } {
  const c = loadWith(env, nodeEnv);
  return { voiceLogEnabled: c.voiceLogEnabled, voiceLogDir: c.voiceLogDir };
}

/** CORRECTION_LOG=off disables logging. Under the test profile it is also off unless CORRECTION_LOG_DIR is set. */
export function loadCorrectionLogSettings(
  env: NodeJS.ProcessEnv,
  nodeEnv: NodeEnv,
): { correctionLogEnabled: boolean; correctionLogDir: string } {
  const c = loadWith(env, nodeEnv);
  return { correctionLogEnabled: c.correctionLogEnabled, correctionLogDir: c.correctionLogDir };
}

export const DEFAULT_GEMINI_PRICING: GeminiPricingConfig = {
  inputPerMillionUsd: 0.1, // PLACEHOLDER: GEMINI_PRICE_INPUT_PER_M_USD
  outputPerMillionUsd: 0.4, // PLACEHOLDER: GEMINI_PRICE_OUTPUT_PER_M_USD
  usdInr: 84, // PLACEHOLDER: USD_INR
};

/** GEMINI_PRICE_INPUT_PER_M_USD, GEMINI_PRICE_OUTPUT_PER_M_USD and USD_INR (gemini.pricing). */
export function loadGeminiPricing(env?: NodeJS.ProcessEnv): GeminiPricingConfig {
  return (env === undefined ? loadAppConfig() : loadWith({ JWT_SECRET: 'unused', ...env })).geminiPricing;
}

/** Reads the merged config files and environment (ADR 0005). */
export function loadConfig(env?: NodeJS.ProcessEnv): AppConfig {
  try {
    return loadAppConfig({ ...(env === undefined ? {} : { env }), ignoreKiranProfile: true });
  } catch (error) {
    // TEMPORARY: the loader names the settings key; callers have always seen the bare message.
    // Goes away when KIRAN_PROFILE handling is switched on (Task 9), together with ignoreKiranProfile.
    if (error instanceof Error) error.message = error.message.replace(/^auth\.jwtSecret: /, '');
    throw error;
  }
}
