export type NodeEnv = 'development' | 'production' | 'test';

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: NodeEnv;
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

function parsePositiveInt(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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
    ...(databaseUrl ? { databaseUrl } : {}),
    jwtSecret:
      cleanOptionalEnv(env['JWT_SECRET']) ??
      'kiran-local-dev-jwt-secret-change-in-production',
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
  };
}
