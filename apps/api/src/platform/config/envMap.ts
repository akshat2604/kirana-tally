/**
 * Environment variables that override config keys (ADR 0005). The variable names are the ones the
 * API has always used, so hosting settings, CI and docs keep working.
 *
 * kind: how the text becomes a value; a text that does not fit is ignored (the file value stays):
 *  string (default) - as is, trimmed;  int / number - positive number only;
 *  lower - trimmed and lower-cased;  seed - 'true' or '1' is true, anything else false;
 *  offFlag - only 'off' (any case) counts and sets false.
 */
export type EnvKind = 'string' | 'int' | 'number' | 'lower' | 'seed' | 'offFlag';

export interface EnvMapEntry {
  env: string;
  path: string;
  secret?: boolean;
  kind?: EnvKind;
}

export const ENV_MAP: ReadonlyArray<EnvMapEntry> = [
  { env: 'PORT', path: 'server.port', kind: 'int' },
  { env: 'HOST', path: 'server.host' },
  { env: 'DATABASE_URL', path: 'database.url', secret: true },
  { env: 'SEED_DEMO_SHOP', path: 'database.seedDemoShop', kind: 'seed' },
  { env: 'BACKUP_DIR', path: 'database.backup.dir' },
  { env: 'JOBS_MODE', path: 'jobs.mode', kind: 'lower' },
  { env: 'JWT_SECRET', path: 'auth.jwtSecret', secret: true },
  { env: 'JWT_EXPIRES_IN_SECONDS', path: 'auth.jwtExpiresInSeconds', kind: 'int' },
  { env: 'TEMP_MASTER_OTP', path: 'auth.tempMasterOtp', secret: true },
  { env: 'LOGIN_POLICY', path: 'auth.loginPolicy', kind: 'lower' },
  { env: 'GEMINI_API_KEY', path: 'gemini.apiKey', secret: true },
  { env: 'GEMINI_MODEL', path: 'gemini.model' },
  { env: 'GEMINI_PRICE_INPUT_PER_M_USD', path: 'gemini.pricing.inputPerMillionUsd', kind: 'number' },
  { env: 'GEMINI_PRICE_OUTPUT_PER_M_USD', path: 'gemini.pricing.outputPerMillionUsd', kind: 'number' },
  { env: 'USD_INR', path: 'gemini.pricing.usdInr', kind: 'number' },
  { env: 'WHATSAPP_PHONE_NUMBER_ID', path: 'whatsapp.phoneNumberId' },
  { env: 'WHATSAPP_ACCESS_TOKEN', path: 'whatsapp.accessToken', secret: true },
  { env: 'WHATSAPP_VERIFY_TOKEN', path: 'whatsapp.verifyToken', secret: true },
  { env: 'WHATSAPP_APP_SECRET', path: 'whatsapp.appSecret', secret: true },
  { env: 'TALLY_URL', path: 'tally.url' },
  { env: 'TALLY_MOCK_PORT', path: 'tally.mock.port', kind: 'int' },
  { env: 'VOICE_LOG', path: 'voiceLog.enabled', kind: 'offFlag' },
  { env: 'VOICE_LOG_DIR', path: 'voiceLog.dir' },
  { env: 'CORRECTION_LOG', path: 'correctionLog.enabled', kind: 'offFlag' },
  { env: 'CORRECTION_LOG_DIR', path: 'correctionLog.dir' },
  { env: 'ADMIN_PASSWORD', path: 'admin.password', secret: true },
  { env: 'SENTRY_DSN', path: 'sentry.dsn', secret: true },
  { env: 'BLOB_STORE', path: 'blobStore.kind', kind: 'lower' },
  { env: 'S3_ENDPOINT', path: 'blobStore.s3.endpoint' },
  { env: 'S3_REGION', path: 'blobStore.s3.region' },
  { env: 'S3_BUCKET', path: 'blobStore.s3.bucket' },
  { env: 'S3_ACCESS_KEY_ID', path: 'blobStore.s3.accessKeyId', secret: true },
  { env: 'S3_SECRET_ACCESS_KEY', path: 'blobStore.s3.secretAccessKey', secret: true },
  { env: 'PHOTO_CATALOG', path: 'scripts.photoReplay.catalogPath' },
  { env: 'API_BASE_URL', path: 'scripts.weeklyTallyBackup.apiBaseUrl' },
  { env: 'API_TOKEN', path: 'scripts.weeklyTallyBackup.apiToken', secret: true },
  { env: 'SHOP_ID', path: 'scripts.weeklyTallyBackup.shopId' },
];

/** Keys that may only be a `${NAME}` placeholder in a committed file (ADR 0005, plan Global Constraints). */
export const SECRET_PATHS: ReadonlySet<string> = new Set([
  'auth.jwtSecret',
  'auth.tempMasterOtp',
  'admin.password',
  'gemini.apiKey',
  'whatsapp.accessToken',
  'whatsapp.appSecret',
  'whatsapp.verifyToken',
  'blobStore.s3.accessKeyId',
  'blobStore.s3.secretAccessKey',
  'sentry.dsn',
  'database.url',
  ...ENV_MAP.filter((e) => e.secret).map((e) => e.path),
]);

const SECRET_VALUE = /^\$\{[A-Z0-9_]+(:[^}]*)?\}$/;
const FILES_WITH_DEFAULTS = new Set(['application-development.yaml', 'application-test.yaml']);

function lookup(tree: unknown, path: string): unknown {
  let node: unknown = tree;
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

/**
 * Problems in one committed file: a secret key holding anything but `${NAME}` (or `${NAME:default}`
 * in the development/test files only). Each message names the file and the key.
 */
export function findLiteralSecrets(fileName: string, tree: unknown): string[] {
  const problems: string[] = [];
  const defaultsAllowed = FILES_WITH_DEFAULTS.has(fileName);
  for (const path of SECRET_PATHS) {
    const value = lookup(tree, path);
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || !SECRET_VALUE.test(value)) {
      problems.push(`${fileName}: ${path} must be a \${NAME} placeholder, not a literal value`);
    } else if (!defaultsAllowed && value.includes(':')) {
      problems.push(`${fileName}: ${path} may not have a default after ":" outside the development and test files`);
    }
  }
  return problems;
}
