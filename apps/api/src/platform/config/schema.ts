import { z } from 'zod';

/** A positive number given as a number or as text ("84"); anything else is an error naming the key. */
const positive = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v),
  z.number().finite().positive(),
);
const positiveInt = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v),
  z.number().finite().positive().transform((n) => Math.trunc(n)).pipe(z.number().positive()),
);
const text = z.string().min(1);
const flag = z.boolean();

/** The merged settings tree (`config/application*.yaml` + environment). Unknown keys are errors. */
export const SettingsSchema = z
  .object({
    server: z.object({ port: positiveInt, host: text, bodyLimitBytes: positiveInt }).strict(),
    database: z
      .object({
        url: text.optional(),
        seedDemoShop: flag.optional(),
        backup: z.object({ dir: text.optional(), keep: positiveInt, checkEverySeconds: positiveInt }).strict(),
      })
      .strict()
      ,
    auth: z
      .object({
        jwtSecret: text.optional(),
        jwtExpiresInSeconds: positiveInt,
        loginPolicy: z.string().optional(),
        /** TEMPORARY, remove with WhatsApp OTP. Unset or empty: no fixed PIN. */
        tempMasterOtp: text.optional(),
        otp: z
          .object({ ttlSeconds: positiveInt, maxWrongGuesses: positiveInt, maxRequestsPerHour: positiveInt })
          .strict(),
      })
      .strict(),
    gemini: z
      .object({
        apiKey: text.optional(),
        model: text,
        baseUrl: text,
        pricing: z.object({ inputPerMillionUsd: positive, outputPerMillionUsd: positive, usdInr: positive }).strict(),
      })
      .strict(),
    whatsapp: z
      .object({
        phoneNumberId: text.optional(),
        accessToken: text.optional(),
        verifyToken: text.optional(),
        appSecret: text.optional(),
        maxBotMessageIdsPerDraft: positiveInt,
      })
      .strict(),
    tally: z
      .object({ url: text, timeoutMs: positiveInt, firstPullDays: positiveInt, mock: z.object({ port: positiveInt }).strict() })
      .strict(),
    voiceLog: z.object({ enabled: flag, dir: text.optional(), maxAudioPerShop: positiveInt }).strict(),
    correctionLog: z.object({ enabled: flag, dir: text.optional() }).strict(),
    jobs: z
      .object({
        mode: z.string(),
        pollMs: positiveInt,
        batchSize: positiveInt,
        leaseMs: positiveInt,
        maxAttempts: positiveInt,
        backoffMs: z.array(positiveInt).min(1),
        keepDoneDays: positiveInt,
        shutdownWaitMs: positiveInt,
      })
      .strict(),
    admin: z
      .object({
        password: text.optional(),
        tokenTtlSeconds: positiveInt,
        login: z.object({ windowSeconds: positiveInt, maxAttempts: positiveInt }).strict(),
      })
      .strict(),
    sentry: z.object({ dsn: text.optional() }).strict().default({}),
    blobStore: z
      .object({
        kind: z.string(),
        s3: z
          .object({
            endpoint: text.optional(),
            region: text.optional(),
            bucket: text.optional(),
            accessKeyId: text.optional(),
            secretAccessKey: text.optional(),
          })
          .strict()
          .default({}),
      })
      .strict(),
    scripts: z
      .object({
        photoReplay: z.object({ catalogPath: text.optional() }).strict().default({}),
        weeklyTallyBackup: z
          .object({ apiBaseUrl: text.optional(), apiToken: text.optional(), shopId: text.optional() })
          .strict()
          .default({}),
      })
      .strict()
      .default({ photoReplay: {}, weeklyTallyBackup: {} } as never),
  })
  .strict();

export type Settings = z.output<typeof SettingsSchema>;

export type Profile = 'development' | 'test' | 'production';

const pricingSchema = z.object({ inputPerMillionUsd: z.number(), outputPerMillionUsd: z.number(), usdInr: z.number() });
const blobStoreSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file') }),
  z.object({
    kind: z.literal('s3'),
    endpoint: z.string(),
    region: z.string(),
    bucket: z.string(),
    accessKeyId: z.string(),
    secretAccessKey: z.string(),
  }),
]);

/** The flat settings object the API receives. Its output type is `AppConfig`. */
export const AppConfigSchema = z.object({
  port: z.number(),
  host: z.string(),
  nodeEnv: z.enum(['development', 'production', 'test']),
  loginPolicy: z.enum(['open', 'members-only']),
  databaseUrl: z.string().optional(),
  jwtSecret: z.string(),
  jwtExpiresInSeconds: z.number(),
  otpTtlSeconds: z.number(),
  otpMaxWrongGuesses: z.number(),
  otpMaxRequestsPerHour: z.number(),
  adminTokenTtlSeconds: z.number(),
  adminLoginWindowSeconds: z.number(),
  adminLoginMaxAttempts: z.number(),
  /** TEMPORARY, remove with WhatsApp OTP: a fixed login PIN. Unset: none. */
  tempMasterOtp: z.string().optional(),
  geminiApiKey: z.string().optional(),
  geminiModel: z.string(),
  geminiBaseUrl: z.string(),
  bodyLimitBytes: z.number(),
  voiceLogMaxAudioPerShop: z.number(),
  whatsappMaxBotMessageIdsPerDraft: z.number(),
  whatsappPhoneNumberId: z.string().optional(),
  whatsappAccessToken: z.string().optional(),
  whatsappVerifyToken: z.string(),
  whatsappAppSecret: z.string().optional(),
  seedDemoShop: z.boolean(),
  geminiPricing: pricingSchema,
  tallyUrl: z.string(),
  tallyTimeoutMs: z.number(),
  tallyFirstPullDays: z.number(),
  backupKeep: z.number(),
  backupCheckEverySeconds: z.number(),
  jobs: z.object({
    mode: z.enum(['worker', 'inline']),
    pollMs: z.number(),
    batchSize: z.number(),
    leaseMs: z.number(),
    maxAttempts: z.number(),
    backoffMs: z.array(z.number()),
    keepDoneDays: z.number(),
    shutdownWaitMs: z.number(),
  }),
  voiceLogEnabled: z.boolean(),
  voiceLogDir: z.string(),
  correctionLogEnabled: z.boolean(),
  correctionLogDir: z.string(),
  adminPassword: z.string().optional(),
  blobStore: blobStoreSchema,
  sentryDsn: z.string().optional(),
});

export type AppConfig = z.output<typeof AppConfigSchema>;
