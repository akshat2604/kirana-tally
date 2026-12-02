import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import { captureServerError } from './platform/sentry.js';
import { BENCHMARK_DELAY_MS, registerBillingJobs } from './services/billing/jobs.js';
import { JobRuntime } from './platform/jobs/index.js';
import { registerMaintenanceJobs } from './services/maintenance/jobs.js';
import { loadConfig, type AppConfig } from './config.js';
import { createRepository, MemoryAdminStore, PostgresRepository } from './db/index.js';
import type { AdminStore } from './db/adminStore.js';
import type { KiranRepository } from './db/repository.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAiRoutes } from './routes/ai.js';
import { registerCorrectionRoutes } from './routes/correctionRoutes.js';
import { registerCoreRoutes } from './routes/core.js';
import { registerPdfRoutes } from './routes/pdf.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerTallyLiveRoutes } from './routes/tallyLive.js';
import { registerVoiceLogRoutes } from './routes/voiceLog.js';
import { registerWhatsappRoutes } from './routes/whatsapp.js';
import { AuthService, createAuthMiddleware } from './services/auth.js';
import { BillingServiceImpl } from './services/billing.js';
import { CatalogService } from './services/catalog.js';
import { TallyService } from './services/tally.js';
import { FileVoiceLogStore, type VoiceLogStoreWithAudio } from './services/voiceLogStore.js';
import { PostgresVoiceLogStore } from './services/voiceLogPostgres.js';
import { PostgresCorrectionLogStore } from './services/correctionLogPostgres.js';
import { createBlobStore } from './platform/blobStoreFactory.js';
import { FileCorrectionLogStore } from './services/correctionLog.js';
import { AppError, type AppContext } from './types.js';

/** Incoming request ids we echo back; anything else is replaced with a UUID. */
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface BuildServerOptions {
  config?: Partial<AppConfig>;
  /** Inject a repository (tests). Defaults to `createRepository(config)`. */
  repo?: KiranRepository;
  /** Inject an admin store (tests). Defaults to the Postgres one for a Postgres repo, else memory. */
  adminStore?: AdminStore;
  fetchImpl?: typeof fetch;
  whatsappTransport?: unknown;
  logger?: boolean;
  /** Built admin web app folder served at /admin (tests point this at a temp dir). */
  adminDistDir?: string;
}

/** apps/admin/dist, the output of `npm run build:admin` (same depth as apps/api/src). */
const DEFAULT_ADMIN_DIST = fileURLToPath(new URL('../../admin/dist', import.meta.url));

/**
 * Serves the owner-only admin web app at /admin, with a fallback to index.html so hash
 * routes work on reload. Only called when ADMIN_PASSWORD is set.
 */
async function registerAdminApp(app: FastifyInstance, distDir: string): Promise<void> {
  const root = path.resolve(distDir);
  const indexFile = path.join(root, 'index.html');
  if (existsSync(indexFile)) {
    await app.register(fastifyStatic, { root, prefix: '/admin/', wildcard: false });
  }

  const send = (reply: FastifyReply, rel: string) => {
    if (!existsSync(indexFile)) {
      return reply.code(404).send({
        error: 'ADMIN_NOT_BUILT',
        code: 'ADMIN_NOT_BUILT',
        message: 'The admin app is not built. Run npm run build:admin.',
      });
    }
    const target = path.resolve(root, rel);
    const isAsset =
      rel !== '' &&
      target.startsWith(root + path.sep) &&
      existsSync(target) &&
      statSync(target).isFile();
    return reply.sendFile(isAsset ? rel : 'index.html');
  };

  app.get('/admin', (_request, reply) => send(reply, ''));
  app.get('/admin/*', (request, reply) => send(reply, (request.params as { '*': string })['*']));
}

export interface BuiltServer {
  app: FastifyInstance;
  ctx: AppContext;
}

export function createAppContext(
  config: AppConfig,
  repo: KiranRepository,
  extras: Pick<BuildServerOptions, 'fetchImpl' | 'whatsappTransport' | 'adminStore'> = {},
): AppContext {
  const authService = new AuthService(config, repo);
  const pg = repo instanceof PostgresRepository ? repo : undefined;
  const voiceLog: VoiceLogStoreWithAudio | undefined = config.voiceLogEnabled
    ? pg
      ? new PostgresVoiceLogStore(pg.database(), createBlobStore(config), {
          maxAudioPerShop: config.voiceLogMaxAudioPerShop,
        })
      : new FileVoiceLogStore(config.voiceLogDir, { maxAudioPerShop: config.voiceLogMaxAudioPerShop })
    : undefined;
  const correctionLog = config.correctionLogEnabled
    ? pg
      ? new PostgresCorrectionLogStore(pg.database())
      : new FileCorrectionLogStore(config.correctionLogDir)
    : undefined;
  const adminStore =
    extras.adminStore ??
    (repo instanceof PostgresRepository ? repo.createAdminStore() : new MemoryAdminStore());
  const jobs = new JobRuntime({
    repo,
    mode: config.jobs.mode,
    workerId: `${process.pid}-${randomUUID().slice(0, 8)}`,
    pollMs: config.jobs.pollMs,
    batchSize: config.jobs.batchSize,
    leaseMs: config.jobs.leaseMs,
    maxAttempts: config.jobs.maxAttempts,
    backoffMs: config.jobs.backoffMs,
    shutdownWaitMs: config.jobs.shutdownWaitMs,
    onDead: (job, error) => captureServerError(error, { route: `job:${job.kind}`, ...(job.shopId ? { shopId: job.shopId } : {}) }),
  });
  registerBillingJobs(jobs, repo, {
    benchmarkDelayMs: config.jobs.mode === 'worker' ? BENCHMARK_DELAY_MS : 0,
    ...(voiceLog ? { voiceLog } : {}),
    ...(correctionLog ? { correctionLog } : {}),
  });
  registerMaintenanceJobs(jobs, { voiceLog, keepDoneDays: config.jobs.keepDoneDays });
  return {
    config,
    repo,
    adminStore,
    jobs,
    authService,
    authMiddleware: createAuthMiddleware(authService, repo),
    catalogService: new CatalogService(repo),
    billingService: new BillingServiceImpl(repo, voiceLog, adminStore, correctionLog, jobs),
    tallyService: new TallyService(repo),
    ...(voiceLog ? { voiceLog } : {}),
    ...(correctionLog ? { correctionLog } : {}),
    fetchImpl: extras.fetchImpl ?? globalThis.fetch.bind(globalThis),
    ...(extras.whatsappTransport !== undefined
      ? { whatsappTransport: extras.whatsappTransport }
      : {}),
  };
}

export async function buildServer(options: BuildServerOptions = {}): Promise<BuiltServer> {
  const config: AppConfig = { ...loadConfig(), ...options.config };
  const repo = options.repo ?? (await createRepository(config));
  const ctx = createAppContext(config, repo, options);

  const app = Fastify({
    logger: (options.logger ?? config.nodeEnv !== 'test')
      ? { redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body'] }
      : false,
    bodyLimit: config.bodyLimitBytes, // audio / photos as base64 JSON
    // An incoming x-request-id is kept only when it is a safe token; otherwise a new id is made.
    // The reply header is set by the onRequest hook below (requestIdHeader stays off so the
    // check above is the only source).
    requestIdHeader: false,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  // Keep the raw bytes of JSON bodies for Meta X-Hub-Signature-256 verification.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (request, rawBody, done) => {
      const buf = rawBody as Buffer;
      request.rawBody = buf;
      if (buf.length === 0) return done(null, {});
      try {
        done(null, JSON.parse(buf.toString('utf8')));
      } catch {
        done(new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON'), undefined);
      }
    },
  );
  // Tally master exports may be posted as raw XML.
  app.addContentTypeParser(
    ['application/xml', 'text/xml', 'text/plain'],
    { parseAs: 'buffer' },
    (_request, rawBody, done) => done(null, rawBody),
  );

  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      error: 'NOT_FOUND',
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: request.id,
    }),
  );

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: error.code,
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId: request.id,
      });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        code: 'VALIDATION_ERROR',
        message: error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        details: { issues: error.issues },
        requestId: request.id,
      });
    }
    const status =
      typeof (error as { statusCode?: number }).statusCode === 'number' &&
      (error as { statusCode: number }).statusCode < 500
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (status >= 500) {
      request.log.error(
        {
          errorName: (error as Error).name,
          code: (error as { code?: string }).code,
          requestId: request.id,
        },
        'request failed',
      );
      const shopId = (request.params as { shopId?: string } | undefined)?.shopId;
      captureServerError(error, {
        requestId: request.id,
        ...(shopId ? { shopId } : {}),
        route: request.routeOptions?.url ?? 'unknown',
      });
    }
    return reply.code(status).send({
      error: status >= 500 ? 'INTERNAL_ERROR' : (error as { code?: string }).code ?? 'BAD_REQUEST',
      code: status >= 500 ? 'INTERNAL_ERROR' : (error as { code?: string }).code ?? 'BAD_REQUEST',
      message: status >= 500 ? 'Internal server error' : (error as Error).message,
      requestId: request.id,
    });
  });

  registerCoreRoutes(app, ctx);
  registerCorrectionRoutes(app, ctx);
  // Admin routes exist only when ADMIN_PASSWORD is set; otherwise /api/admin/* is 404.
  if (config.adminPassword) {
    registerAdminRoutes(app, ctx);
    await registerAdminApp(app, options.adminDistDir ?? DEFAULT_ADMIN_DIST);
  }
  registerTallyLiveRoutes(app, ctx);
  registerJobRoutes(app, ctx);
  registerVoiceLogRoutes(app, ctx);
  await registerAiRoutes(app, ctx);
  await registerWhatsappRoutes(app, ctx);
  await registerPdfRoutes(app, ctx);

  if (config.jobs.mode === 'worker' && config.nodeEnv !== 'test') ctx.jobs.start();

  app.addHook('onClose', async () => {
    await ctx.jobs.stop();
    await repo.close();
  });

  return { app, ctx };
}
