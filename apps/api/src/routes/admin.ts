// Admin API (spec §4.3–4.5): owner-only tool for reviewing the voice parser, knowledge changes and
// shop data. Routes exist only when ADMIN_PASSWORD is set (server.ts). Every route except login
// needs an ADMIN token; a shop token gets 403 ADMIN_ONLY.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { VoiceLogRecord } from '@kirana/knowledge';
import type { FinalizedInvoice } from '@kirana/shared';
import type { AiUsageRow, ParserReviewRow } from '../db/adminStore.js';
import { createAdminGuard, signAdminToken, ADMIN_TOKEN_TTL_SECONDS } from '../services/auth.js';
import { computeShopMetrics, lineAccuracyOf } from '../services/adminMetrics.js';
import { decideChange, undoChange, type KnowledgeChangeDeps } from '../services/knowledgeChanges.js';
import { AppError, type AppContext } from '../types.js';
import { registerAdminExportRoutes } from './adminExport.js';

const LOGIN_WINDOW_MS = 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
/** Shop days are counted in India time (UTC+05:30). */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const LoginSchema = z.object({ password: z.string() });
const OverviewQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
const RecordingsQuerySchema = z.object({
  shopId: z.string().min(1).optional(),
  unreviewed: z.enum(['true', 'false']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be YYYY-MM-DD').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be YYYY-MM-DD').optional(),
});
const ReviewBodySchema = z.object({
  verdict: z.enum(['CORRECT', 'FIXED', 'DISCARDED']),
  expected: z.unknown().optional(),
});
const KnowledgeQuerySchema = z.object({
  status: z.enum(['APPLIED', 'PENDING_APPROVAL', 'UNDONE', 'REJECTED']).optional(),
  shopId: z.string().min(1).optional(),
  kind: z.enum(['ALIAS', 'PAKKA_FLAG', 'USUAL_RATE', 'USUAL_GST', 'PAKKA_CATEGORY']).optional(),
});
const DecideBodySchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']) });
const IdParamsSchema = z.object({ id: z.string().min(1) });
const ShopParamsSchema = z.object({ shopId: z.string().min(1) });

/** Passwords are compared as SHA-256 digests so the comparison has a fixed length. */
function passwordMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/** IST calendar day (YYYY-MM-DD) of an ISO timestamp. */
export function istDayOf(iso: string): string {
  return new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Epoch ms of the start of an IST calendar day. */
function istDayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000+05:30`);
}

function addDays(day: string, delta: number): string {
  return new Date(istDayStartMs(day) + delta * 24 * 60 * 60 * 1000 + IST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

/** The latest review of a recording, if any. */
function latestReviewOf(reviews: ParserReviewRow[], voiceLogId: string): ParserReviewRow | undefined {
  return reviews
    .filter((r) => r.voiceLogId === voiceLogId)
    .sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt))
    .at(-1);
}

async function findRecord(ctx: AppContext, id: string): Promise<VoiceLogRecord> {
  if (!ctx.voiceLog) {
    throw new AppError(404, 'VOICE_LOG_DISABLED', 'Voice log is turned off (VOICE_LOG=off)');
  }
  const record = (await ctx.voiceLog.list()).find((r) => r.id === id);
  if (!record) throw new AppError(404, 'RECORDING_NOT_FOUND', `Recording "${id}" not found`);
  return record;
}

async function requireShop(ctx: AppContext, shopId: string): Promise<void> {
  if (!(await ctx.repo.getShop(shopId))) {
    throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
  }
}

function changeDeps(ctx: AppContext): KnowledgeChangeDeps {
  return { repo: ctx.repo, adminStore: ctx.adminStore };
}

/** Login attempts per IP: at most LOGIN_MAX_ATTEMPTS in any LOGIN_WINDOW_MS. */
function createLoginLimiter(): (ip: string) => boolean {
  const attempts = new Map<string, number[]>();
  return (ip) => {
    const now = Date.now();
    const recent = (attempts.get(ip) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
    if (recent.length >= LOGIN_MAX_ATTEMPTS) {
      attempts.set(ip, recent);
      return false;
    }
    recent.push(now);
    attempts.set(ip, recent);
    return true;
  };
}

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  const password = ctx.config.adminPassword;
  if (!password) return;
  const guard = createAdminGuard(ctx.config.jwtSecret);
  const allowLoginAttempt = createLoginLimiter();
  const adminOnly = { preHandler: [guard] };

  // --- Login -------------------------------------------------------------------------------

  app.post('/api/admin/login', async (request: FastifyRequest) => {
    const { password: given } = LoginSchema.parse(request.body ?? {});
    if (!allowLoginAttempt(request.ip)) {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many sign-in attempts; wait a minute');
    }
    if (!passwordMatches(given, password)) {
      throw new AppError(401, 'INVALID_PASSWORD', 'Wrong admin password');
    }
    return {
      token: signAdminToken(ctx.config.jwtSecret),
      expiresInSeconds: ADMIN_TOKEN_TTL_SECONDS,
    };
  });

  // --- Overview ----------------------------------------------------------------------------

  app.get('/api/admin/overview', adminOnly, async (request: FastifyRequest) => {
    const { days } = OverviewQuerySchema.parse(request.query ?? {});
    const todayKey = istDayOf(new Date().toISOString());
    const startKey = addDays(todayKey, -(days - 1));
    const sinceIso = new Date(istDayStartMs(startKey)).toISOString();

    const shops = await ctx.repo.listShops();
    const raw = new Map<string, { invoices: FinalizedInvoice[]; voiceLogs: VoiceLogRecord[]; usage: AiUsageRow[] }>();
    const perShop = await Promise.all(
      shops.map(async (shop) => {
        const [invoices, voiceLogs, usage, pending] = await Promise.all([
          ctx.repo.listInvoices(shop.id, { fromDate: startKey }),
          ctx.voiceLog ? ctx.voiceLog.list({ shopId: shop.id, since: sinceIso }) : Promise.resolve([]),
          ctx.adminStore.listUsage({ shopId: shop.id, since: sinceIso }),
          ctx.adminStore.listKnowledgeChanges({ shopId: shop.id, status: 'PENDING_APPROVAL' }),
        ]);
        const metrics = computeShopMetrics({ usage, voiceLogs, invoiceCount: invoices.length });
        raw.set(shop.id, { invoices, voiceLogs, usage });
        return {
          shopId: shop.id,
          name: shop.name,
          billsToday: invoices.filter((i) => i.invoiceDate === todayKey).length,
          bills7d: invoices.length,
          recordings7d: voiceLogs.length,
          lineAccuracy: metrics.lineAccuracy,
          aiCostInr: metrics.aiCostInr,
          costPerApprovedBillInr: metrics.costPerApprovedBillInr,
          spendWithoutBillInr: metrics.spendWithoutBillInr,
          pendingApprovals: pending.length,
        };
      }),
    );

    const allInvoices = [...raw.values()].flatMap((s) => s.invoices);
    const allVoiceLogs = [...raw.values()].flatMap((s) => s.voiceLogs);
    const allUsage = [...raw.values()].flatMap((s) => s.usage);
    const totalsMetrics = computeShopMetrics({
      usage: allUsage,
      voiceLogs: allVoiceLogs,
      invoiceCount: allInvoices.length,
    });

    const dayKeys: string[] = [];
    for (let d = startKey; d <= todayKey; d = addDays(d, 1)) dayKeys.push(d);
    const daily = dayKeys.map((date) => {
      const dayRecords = allVoiceLogs.filter((r) => istDayOf(r.createdAt) === date);
      const accuracies = dayRecords
        .map((r) => lineAccuracyOf(r))
        .filter((a): a is number => a !== null);
      return {
        date,
        lineAccuracy:
          accuracies.length > 0 ? accuracies.reduce((s, a) => s + a, 0) / accuracies.length : null,
        aiCostInr: allUsage
          .filter((u) => istDayOf(u.at) === date)
          .reduce((s, u) => s + u.costInr, 0),
      };
    });

    return {
      days,
      shops: perShop,
      totals: {
        billsToday: perShop.reduce((s, r) => s + r.billsToday, 0),
        bills7d: allInvoices.length,
        recordings7d: allVoiceLogs.length,
        lineAccuracy: totalsMetrics.lineAccuracy,
        aiCostInr: totalsMetrics.aiCostInr,
        costPerApprovedBillInr: totalsMetrics.costPerApprovedBillInr,
        spendWithoutBillInr: totalsMetrics.spendWithoutBillInr,
        pendingApprovals: perShop.reduce((s, r) => s + r.pendingApprovals, 0),
      },
      daily,
    };
  });

  // --- Recordings --------------------------------------------------------------------------

  app.get('/api/admin/recordings', adminOnly, async (request: FastifyRequest) => {
    const query = RecordingsQuerySchema.parse(request.query ?? {});
    if (!ctx.voiceLog) return [];
    const [records, reviews] = await Promise.all([
      ctx.voiceLog.list(query.shopId ? { shopId: query.shopId } : {}),
      ctx.adminStore.listParserReviews(query.shopId ? { shopId: query.shopId } : {}),
    ]);
    const rows = records
      .filter((r) => (query.from ? istDayOf(r.createdAt) >= query.from : true))
      .filter((r) => (query.to ? istDayOf(r.createdAt) <= query.to : true))
      .map((r) => {
        const review = latestReviewOf(reviews, r.id);
        return {
          id: r.id,
          shopId: r.shopId,
          createdAt: r.createdAt,
          transcript: r.transcript,
          lineAccuracy: lineAccuracyOf(r),
          reviewed: review !== undefined,
          verdict: review?.verdict ?? null,
          pulled: review?.pulledAt !== undefined,
        };
      })
      .filter((row) => (query.unreviewed === 'true' ? !row.reviewed : true));
    // Least accurate first; unlabelled recordings last.
    return rows.sort((a, b) => {
      if (a.lineAccuracy === null && b.lineAccuracy === null) return b.createdAt.localeCompare(a.createdAt);
      if (a.lineAccuracy === null) return 1;
      if (b.lineAccuracy === null) return -1;
      return a.lineAccuracy - b.lineAccuracy || b.createdAt.localeCompare(a.createdAt);
    });
  });

  app.get('/api/admin/recordings/:id', adminOnly, async (request: FastifyRequest) => {
    const { id } = IdParamsSchema.parse(request.params);
    const record = await findRecord(ctx, id);
    const review = latestReviewOf(await ctx.adminStore.listParserReviews({ shopId: record.shopId }), id);
    const { audio, ...rest } = record;
    return {
      ...rest,
      audio: audio ? { mimeType: audio.mimeType, bytes: audio.bytes } : null,
      lineAccuracy: lineAccuracyOf(record),
      review: review ?? null,
    };
  });

  app.get('/api/admin/recordings/:id/audio', adminOnly, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = IdParamsSchema.parse(request.params);
    const record = await findRecord(ctx, id);
    if (!record.audio || !ctx.voiceLog) {
      throw new AppError(404, 'AUDIO_NOT_FOUND', 'This recording has no audio');
    }
    const root = path.resolve(ctx.config.voiceLogDir);
    const file = path.resolve(root, record.audio.path);
    if (!file.startsWith(root + path.sep)) {
      throw new AppError(404, 'AUDIO_NOT_FOUND', 'This recording has no audio');
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(file);
    } catch {
      throw new AppError(404, 'AUDIO_NOT_FOUND', 'Audio file is missing from the voice log');
    }
    return reply.header('Content-Type', record.audio.mimeType).send(bytes);
  });

  app.post('/api/admin/recordings/:id/review', adminOnly, async (request: FastifyRequest) => {
    const { id } = IdParamsSchema.parse(request.params);
    const body = ReviewBodySchema.parse(request.body ?? {});
    const record = await findRecord(ctx, id);
    let expected: unknown = null;
    if (body.verdict === 'DISCARDED') {
      expected = null;
    } else if (body.verdict === 'CORRECT') {
      if (!record.label) {
        throw new AppError(409, 'NOT_LABELLED', 'Only a recording labelled from a final bill can be marked correct');
      }
      expected = record.label.finalLines;
    } else {
      if (body.expected === undefined) {
        throw new AppError(400, 'VALIDATION_ERROR', 'FIXED needs the expected lines');
      }
      expected = body.expected;
    }
    const review = await ctx.adminStore.saveParserReview({
      voiceLogId: record.id,
      shopId: record.shopId,
      verdict: body.verdict,
      expected,
    });
    return { review };
  });

  // --- Knowledge changes -------------------------------------------------------------------

  app.get('/api/admin/knowledge/changes', adminOnly, async (request: FastifyRequest) => {
    const query = KnowledgeQuerySchema.parse(request.query ?? {});
    return ctx.adminStore.listKnowledgeChanges({
      ...(query.status ? { status: query.status } : {}),
      ...(query.shopId ? { shopId: query.shopId } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
    });
  });

  app.post('/api/admin/knowledge/changes/:id/undo', adminOnly, async (request: FastifyRequest) => {
    const { id } = IdParamsSchema.parse(request.params);
    const result = await undoChange(changeDeps(ctx), id);
    if (!result.ok) {
      throw new AppError(409, result.code, undoMessage(result.code));
    }
    return { ok: true };
  });

  app.post('/api/admin/knowledge/changes/:id/decide', adminOnly, async (request: FastifyRequest) => {
    const { id } = IdParamsSchema.parse(request.params);
    const { decision } = DecideBodySchema.parse(request.body ?? {});
    const result = await decideChange(changeDeps(ctx), id, decision);
    if (!result.ok) {
      throw new AppError(409, result.code, decideMessage(result.code));
    }
    return { ok: true };
  });

  app.get('/api/admin/knowledge/global', adminOnly, async () => ctx.repo.listGlobalKnowledge());

  // --- Shops (read-only) -------------------------------------------------------------------

  app.get('/api/admin/shops', adminOnly, async () => ctx.repo.listShops());

  app.get('/api/admin/shops/:shopId/items', adminOnly, async (request: FastifyRequest) => {
    const { shopId } = ShopParamsSchema.parse(request.params);
    await requireShop(ctx, shopId);
    return ctx.repo.listStockItems(shopId);
  });

  app.get('/api/admin/shops/:shopId/parties', adminOnly, async (request: FastifyRequest) => {
    const { shopId } = ShopParamsSchema.parse(request.params);
    await requireShop(ctx, shopId);
    return ctx.repo.listParties(shopId);
  });

  app.get('/api/admin/shops/:shopId/invoices', adminOnly, async (request: FastifyRequest) => {
    const { shopId } = ShopParamsSchema.parse(request.params);
    await requireShop(ctx, shopId);
    return ctx.repo.listInvoices(shopId);
  });

  app.get('/api/admin/shops/:shopId/drafts', adminOnly, async (request: FastifyRequest) => {
    const { shopId } = ShopParamsSchema.parse(request.params);
    await requireShop(ctx, shopId);
    return ctx.repo.listDrafts(shopId);
  });

  // --- Export (JSONL, see adminExport.ts) --------------------------------------------------

  registerAdminExportRoutes(app, ctx, adminOnly);
}

function undoMessage(code: 'CHANGED_SINCE' | 'NOT_APPLIED'): string {
  return code === 'CHANGED_SINCE'
    ? 'The value changed after this was applied; nothing was undone'
    : 'Only an applied change can be undone';
}

function decideMessage(code: 'CHANGED_SINCE' | 'NOT_PENDING'): string {
  return code === 'CHANGED_SINCE'
    ? 'The shop value changed since this was proposed; the change was rejected'
    : 'Only a pending change can be decided';
}
