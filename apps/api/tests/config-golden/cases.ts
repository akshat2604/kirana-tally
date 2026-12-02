/**
 * Inputs for the config equivalence golden (ADR 0005 step 1). Every env var that `loadConfig`
 * reads appears in ALL_VARS. Values are fake; none is a real secret.
 */
export interface ConfigCase {
  name: string;
  env: Record<string, string>;
}

export const PROFILES = ['development', 'test', 'production'] as const;

/** Every variable `loadConfig` reads (apps/api/src/config.ts on main after hosting-basics). */
export const ALL_VARS: Record<string, string> = {
  PORT: '4321',
  HOST: '127.0.0.1',
  DATABASE_URL: 'postgres://user:pw@db.example:5432/kiran',
  SEED_DEMO_SHOP: 'true',
  JWT_SECRET: 'golden-jwt-secret',
  JWT_EXPIRES_IN_SECONDS: '3600',
  LOGIN_POLICY: 'open',
  GEMINI_API_KEY: 'golden-gemini-key',
  GEMINI_MODEL: 'gemini-golden',
  GEMINI_PRICE_INPUT_PER_M_USD: '0.25',
  GEMINI_PRICE_OUTPUT_PER_M_USD: '1.5',
  USD_INR: '90',
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_ACCESS_TOKEN: 'golden-wa-token',
  WHATSAPP_VERIFY_TOKEN: 'golden-wa-verify',
  WHATSAPP_APP_SECRET: 'golden-wa-secret',
  TALLY_URL: 'http://tally.example:9001',
  VOICE_LOG: 'on',
  VOICE_LOG_DIR: '/tmp/golden-voice-log',
  CORRECTION_LOG: 'on',
  CORRECTION_LOG_DIR: '/tmp/golden-corrections',
  ADMIN_PASSWORD: 'golden-admin-pw',
  SENTRY_DSN: 'https://golden@sentry.example/1',
  BLOB_STORE: 's3',
  S3_ENDPOINT: 'https://s3.example',
  S3_REGION: 'blr1',
  S3_BUCKET: 'golden-bucket',
  S3_ACCESS_KEY_ID: 'golden-s3-id',
  S3_SECRET_ACCESS_KEY: 'golden-s3-secret',
};

const S3_VARS = ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];

function pick(...names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, ALL_VARS[n] as string]));
}

export const CONFIG_CASES: ConfigCase[] = [];

for (const profile of PROFILES) {
  const base: Record<string, string> =
    profile === 'production' ? { NODE_ENV: profile, JWT_SECRET: 'prod-jwt-secret' } : { NODE_ENV: profile };
  const add = (name: string, env: Record<string, string>) =>
    CONFIG_CASES.push({ name: `${profile}--${name}`, env: { ...base, ...env } });

  add('no-env', {});
  add('all-vars', { ...ALL_VARS, NODE_ENV: profile });
  add(
    'all-empty',
    Object.fromEntries(Object.keys(ALL_VARS).map((k) => [k, k === 'JWT_SECRET' && profile === 'production' ? 'prod-jwt-secret' : ''])),
  );
  add(
    'all-whitespace',
    Object.fromEntries(Object.keys(ALL_VARS).map((k) => [k, k === 'JWT_SECRET' && profile === 'production' ? 'prod-jwt-secret' : '   '])),
  );
  add('port-abc', { PORT: 'abc' });
  add('port-0', { PORT: '0' });
  add('port-negative', { PORT: '-5' });
  add('port-float', { PORT: '80.9' });
  add('usd-inr-negative', { USD_INR: '-1' });
  add('usd-inr-abc', { USD_INR: 'abc' });
  add('prices-zero', { GEMINI_PRICE_INPUT_PER_M_USD: '0', GEMINI_PRICE_OUTPUT_PER_M_USD: '0' });
  add('jwt-expiry-invalid', { JWT_EXPIRES_IN_SECONDS: 'soon' });
  add('database-url', { DATABASE_URL: ALL_VARS['DATABASE_URL'] as string });
  add('database-url-seed-true', { DATABASE_URL: ALL_VARS['DATABASE_URL'] as string, SEED_DEMO_SHOP: 'true' });
  add('database-url-seed-1', { DATABASE_URL: ALL_VARS['DATABASE_URL'] as string, SEED_DEMO_SHOP: '1' });
  add('database-url-seed-false', { DATABASE_URL: ALL_VARS['DATABASE_URL'] as string, SEED_DEMO_SHOP: 'false' });
  add('seed-true-no-database', { SEED_DEMO_SHOP: 'TRUE' });
  add('seed-false-no-database', { SEED_DEMO_SHOP: 'false' });
  add('seed-garbage', { SEED_DEMO_SHOP: 'yes' });
  add('voice-log-off', { VOICE_LOG: 'off' });
  add('voice-log-OFF-with-dir', { VOICE_LOG: 'OFF', VOICE_LOG_DIR: '/tmp/golden-voice-log' });
  add('voice-log-dir', { VOICE_LOG_DIR: '/tmp/golden-voice-log' });
  add('voice-log-on-flag', { VOICE_LOG: 'on' });
  add('correction-log-off', { CORRECTION_LOG: 'off' });
  add('correction-log-dir', { CORRECTION_LOG_DIR: '/tmp/golden-corrections' });
  add('correction-log-on-flag', { CORRECTION_LOG: 'on' });
  for (const policy of ['open', 'members-only', 'OPEN', ' Members-Only ', 'bogus']) {
    add(`login-policy-${policy.trim().toLowerCase().replace(/[^a-z-]/g, '')}${policy === policy.trim() && policy === policy.toLowerCase() ? '' : '-variant'}`, { LOGIN_POLICY: policy });
  }
  add('whatsapp', pick('WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET'));
  add('gemini', pick('GEMINI_API_KEY', 'GEMINI_MODEL'));
  add('pricing', pick('GEMINI_PRICE_INPUT_PER_M_USD', 'GEMINI_PRICE_OUTPUT_PER_M_USD', 'USD_INR'));
  add('tally-url', pick('TALLY_URL'));
  add('admin-password', pick('ADMIN_PASSWORD'));
  add('sentry', pick('SENTRY_DSN'));
  add('blob-file', { BLOB_STORE: 'file' });
  add('blob-file-upper', { BLOB_STORE: 'FILE' });
  add('blob-s3', { BLOB_STORE: 's3', ...pick(...S3_VARS) });
  add('blob-s3-no-vars', { BLOB_STORE: 's3' });
  for (const missing of S3_VARS) {
    const vars = pick(...S3_VARS.filter((v) => v !== missing));
    add(`blob-s3-missing-${missing.toLowerCase()}`, { BLOB_STORE: 's3', ...vars });
  }
  add('blob-invalid', { BLOB_STORE: 'gcs' });
  add('s3-vars-without-blob-store', pick(...S3_VARS));
  add('unrelated-vars-ignored', { BACKUP_DIR: '/tmp/golden-backups', TALLY_MOCK_PORT: '9100', PHOTO_CATALOG: '/tmp/cat.json' });
}

// Profile edge cases.
CONFIG_CASES.push(
  { name: 'profile--unset-node-env', env: {} },
  { name: 'profile--unknown-node-env', env: { NODE_ENV: 'staging' } },
  { name: 'profile--production-uppercase', env: { NODE_ENV: ' PRODUCTION ', JWT_SECRET: 'prod-jwt-secret' } },
  { name: 'profile--test-uppercase', env: { NODE_ENV: 'TEST' } },
  { name: 'profile--kiran-profile-ignored-today', env: { KIRAN_PROFILE: 'production' } },
  // Production without JWT_SECRET records the thrown message.
  { name: 'production--no-jwt-secret', env: { NODE_ENV: 'production' } },
  { name: 'production--empty-jwt-secret', env: { NODE_ENV: 'production', JWT_SECRET: '  ' } },
  { name: 'production--no-jwt-secret-with-all-else', env: { ...ALL_VARS, JWT_SECRET: '', NODE_ENV: 'production' } },
);
