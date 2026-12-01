import type {} from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import {
  canonicalPriceKey,
  GstSlabSchema,
  InvoiceLineInputSchema,
  type RobustPriceStats,
} from '@kirana/shared';
import { z } from 'zod';
import { logBackground } from '../platform/logging.js';
import { approveDraftLineGst, draftWithGst } from '../services/billing.js';
import { MERGE_DRAFT_ID_RE } from '../services/billing/draftMerge.js';
import {
  logItemAliasAdded,
  logItemMerged,
  logItemRenamed,
  logPartyAliasAdded,
  logPartyMerged,
  logPartyRenamed,
} from '../services/correctionEvents.js';
import { proposeChange } from '../services/knowledgeChanges.js';
import { crossShopPriceStats, shopPriceStats } from '../services/priceStats.js';
import {
  AppError,
  type AppContext,
  type ConfirmDraftOptions,
  type CounterSyncInvoiceInput,
  type CreateDraftInput,
  type CreatePartyInput,
  type CreateReceiptInput,
  type CreateStockItemInput,
  type InvoiceListFilter,
  type ReceiptListFilter,
  type TallyExportVouchersOptions,
  type UpdateDraftInput,
  type UpdatePartyInput,
  type UpdateShopInput,
  type UpdateStockItemInput,
  type VerifyOtpInput,
} from '../types.js';

const ShopParams = z.object({ shopId: z.string().min(1) });
const ItemParams = ShopParams.extend({ itemId: z.string().min(1) });
const PartyParams = ShopParams.extend({ partyId: z.string().min(1) });
const DraftParams = ShopParams.extend({ draftId: z.string().min(1) });
const InvoiceParams = ShopParams.extend({ invoiceId: z.string().min(1) });

const SearchQuery = z.object({ search: z.string().optional(), q: z.string().optional() });
/** `source: 'VERIFY'` marks a word the owner taught by verifying a voice line (a knowledge change). */
const AliasBody = z.object({ alias: z.string().trim().min(1), source: z.literal('VERIFY').optional() });
const ShopPatchBody = z.object({ tallySendEnabled: z.boolean().optional() });
const MergeBody = z.object({
  primaryId: z.string().min(1),
  duplicateId: z.string().min(1),
  reason: z.string().optional(),
});
const RequestOtpBody = z.object({ phone: z.string().trim().min(6) });
const VerifyOtpBody = z
  .object({ phone: z.string().trim().min(6), otp: z.string().trim().min(4) })
  .passthrough();
const CounterInvoiceSchema = z
  .object({
    clientEventId: z.string().min(1),
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'invoiceDate must be YYYY-MM-DD'),
    /** GST (pakka) lines; may be empty when every line is kacha. */
    lines: z.array(InvoiceLineInputSchema).default([]),
    /** Kacha lines: stock and udhaar only, no GST invoice (see billing.ts recordKachaSlipInTx). */
    kachaLines: z.array(InvoiceLineInputSchema).optional(),
    voiceLogIds: z.array(z.string().min(1)).max(50).optional(),
  })
  .passthrough()
  .refine(
    (v) => v.lines.length + (v.kachaLines?.length ?? 0) > 0,
    'Bill must contain at least one line item',
  );
const SyncCounterBody = z.object({ invoices: z.array(CounterInvoiceSchema).min(1).max(500) });
const DraftLinesBody = z
  .object({ lines: z.array(InvoiceLineInputSchema).optional() })
  .passthrough();
/** Count and duplicate limits are checked by the service (a refusal is a 409, not a 400). */
const DraftMergeBody = z.object({
  mergedDraftId: z.string().regex(MERGE_DRAFT_ID_RE, 'mergedDraftId must be a phone merge id'),
  draftIds: z.array(z.string().min(1)),
});
const ImportMastersBody = z
  .object({
    xml: z.string().min(1).optional(),
    xmlBase64: z.string().min(1).optional(),
  })
  .refine((v) => Boolean(v.xml || v.xmlBase64), 'Provide xml or xmlBase64');
const CreateReceiptBody = z
  .object({
    clientEventId: z.string().min(1).optional(),
    voucherDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'voucherDate must be YYYY-MM-DD'),
    voucherType: z.enum(['RECEIPT', 'PAYMENT']),
    partyId: z.string().min(1),
    amount: z.number().positive(),
    paymentMode: z.enum(['CASH', 'UPI', 'BANK']),
    bankLedgerName: z.string().min(1).optional(),
    narration: z.string().optional(),
    channel: z.enum(['COUNTER_APP', 'WHATSAPP_BOT']).optional(),
  })
  .passthrough();

function body<T>(raw: unknown): T {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
  }
  return raw as T;
}

function searchOf(query: unknown): string | undefined {
  const q = SearchQuery.parse(query ?? {});
  const s = (q.search ?? q.q)?.trim();
  return s ? s : undefined;
}

/** Price stats are stored in paise; the app works in rupees. */
function paiseStatsToRupees(s: RobustPriceStats) {
  const rupees = (paise: number) => paise / 100;
  return {
    count: s.count,
    medianRupees: rupees(s.medianPaise),
    madRupees: rupees(s.madPaise),
    p10Rupees: rupees(s.p10Paise),
    p90Rupees: rupees(s.p90Paise),
    trimmedMeanRupees: rupees(s.trimmedMeanPaise),
  };
}

function boolOf(v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  return v === true || v === 'true' || v === '1';
}

/**
 * Core Kiran REST routes: auth, shop settings, catalog (items/parties), billing
 * (counter sync, drafts, invoices, receipts), and the Tally XML bridge.
 * Paths match `apps/mobile/src/services/api.ts`.
 */
export function registerCoreRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { authService, authMiddleware: mw, catalogService, billingService, tallyService } = ctx;
  const read = { preHandler: [mw.requireShopRead] };
  const write = { preHandler: [mw.requirePrimaryCounter] };

  // ---------------- Health & Auth ----------------
  app.get('/health', async () => ({ ok: true, service: 'kiran-api', time: new Date().toISOString() }));

  // Readiness: the process can reach its database. 503 tells a load balancer to wait.
  app.get('/ready', async (request, reply) => {
    try {
      await ctx.repo.ping();
      return { ok: true, service: 'kiran-api', time: new Date().toISOString() };
    } catch (error) {
      logBackground(error, { route: '/ready' });
      return reply.code(503).send({
        error: 'DB_UNAVAILABLE',
        code: 'DB_UNAVAILABLE',
        message: 'The database is not reachable',
        requestId: request.id,
      });
    }
  });

  app.post('/api/auth/request-otp', async (request) => {
    const { phone } = RequestOtpBody.parse(request.body ?? {});
    return authService.requestOtp({ phone });
  });

  app.post('/api/auth/verify-otp', async (request) => {
    const input = VerifyOtpBody.parse(request.body ?? {}) as unknown as VerifyOtpInput;
    return authService.verifyOtp(input);
  });

  app.get('/api/auth/me', { preHandler: [mw.authenticate] }, async (request) => ({
    auth: request.auth,
  }));

  // ---------------- Shop ----------------
  app.get('/api/shops/:shopId', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { shop: await catalogService.getShop(shopId) };
  });

  app.patch('/api/shops/:shopId', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const raw = body<UpdateShopInput>(request.body);
    // Only these flags are patchable here; tallyProfile is set by the Tally import/mapping, not by PATCH.
    const flags = ShopPatchBody.parse(raw);
    return {
      shop: await catalogService.updateShop(shopId, {
        ...raw,
        ...(flags.tallySendEnabled !== undefined ? { tallySendEnabled: flags.tallySendEnabled } : {}),
      }),
    };
  });

  // ---------------- Stock Items ----------------
  app.get('/api/shops/:shopId/items', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { items: await catalogService.listItems(shopId, searchOf(request.query)) };
  });

  app.post('/api/shops/:shopId/items/merge', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const { primaryId, duplicateId, reason } = MergeBody.parse(request.body ?? {});
    const [kept, duplicate] = await Promise.all([
      catalogService.getItem(shopId, primaryId),
      catalogService.getItem(shopId, duplicateId),
    ]);
    const result = await catalogService.mergeItems(shopId, primaryId, duplicateId, reason);
    await logItemMerged(ctx.correctionLog, shopId, kept, duplicate);
    return result;
  });

  app.get('/api/shops/:shopId/items/:itemId', read, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    return { item: await catalogService.getItem(shopId, itemId) };
  });

  app.get('/api/shops/:shopId/items/:itemId/price-stats', read, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    const item = await catalogService.getItem(shopId, itemId);
    const canonicalKey = canonicalPriceKey(item.name, item.baseUnit);
    const [shop, cross] = await Promise.all([
      shopPriceStats(ctx.repo, shopId, itemId),
      crossShopPriceStats(ctx.repo, canonicalKey),
    ]);
    return {
      shop: paiseStatsToRupees(shop),
      crossShop: {
        reported: cross.reported,
        shopCount: cross.shopCount,
        sampleCount: cross.sampleCount,
        stats: cross.stats ? paiseStatsToRupees(cross.stats) : null,
      },
    };
  });

  app.post('/api/shops/:shopId/items', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const item = await catalogService.createItem(shopId, body<CreateStockItemInput>(request.body));
    return reply.code(201).send({ item });
  });

  app.patch('/api/shops/:shopId/items/:itemId', write, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    const before = await catalogService.getItem(shopId, itemId);
    const item = await catalogService.updateItem(shopId, itemId, body<UpdateStockItemInput>(request.body));
    if (before.name !== item.name) await logItemRenamed(ctx.correctionLog, shopId, itemId, before.name, item.name);
    return { item };
  });

  app.post('/api/shops/:shopId/items/:itemId/aliases', write, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    const { alias, source } = AliasBody.parse(request.body ?? {});
    const before = (await ctx.repo.getStockItem(shopId, itemId))?.aliases ?? [];
    const item = await catalogService.addItemAlias(shopId, itemId, alias);
    await logItemAliasAdded(ctx.correctionLog, shopId, itemId, before, item.aliases, alias, source);
    if (source === 'VERIFY' && JSON.stringify(before) !== JSON.stringify(item.aliases)) {
      await proposeChange(
        { repo: ctx.repo, adminStore: ctx.adminStore },
        { shopId, kind: 'ALIAS', itemId, before, after: item.aliases, evidence: { spoken: alias } },
      );
    }
    return { item };
  });

  // ---------------- Parties ----------------
  app.get('/api/shops/:shopId/parties', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { parties: await catalogService.listParties(shopId, searchOf(request.query)) };
  });

  app.post('/api/shops/:shopId/parties/merge', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const { primaryId, duplicateId, reason } = MergeBody.parse(request.body ?? {});
    const [kept, duplicate] = await Promise.all([
      catalogService.getParty(shopId, primaryId),
      catalogService.getParty(shopId, duplicateId),
    ]);
    const result = await catalogService.mergeParties(shopId, primaryId, duplicateId, reason);
    await logPartyMerged(ctx.correctionLog, shopId, kept, duplicate);
    return result;
  });

  app.get('/api/shops/:shopId/parties/:partyId', read, async (request) => {
    const { shopId, partyId } = PartyParams.parse(request.params);
    return { party: await catalogService.getParty(shopId, partyId) };
  });

  app.post('/api/shops/:shopId/parties', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const party = await catalogService.createParty(shopId, body<CreatePartyInput>(request.body));
    return reply.code(201).send({ party });
  });

  app.patch('/api/shops/:shopId/parties/:partyId', write, async (request) => {
    const { shopId, partyId } = PartyParams.parse(request.params);
    const before = await catalogService.getParty(shopId, partyId);
    const party = await catalogService.updateParty(shopId, partyId, body<UpdatePartyInput>(request.body));
    if (before.name !== party.name) await logPartyRenamed(ctx.correctionLog, shopId, partyId, before.name, party.name);
    return { party };
  });

  app.post('/api/shops/:shopId/parties/:partyId/aliases', write, async (request) => {
    const { shopId, partyId } = PartyParams.parse(request.params);
    const { alias } = AliasBody.parse(request.body ?? {});
    const before = await catalogService.getParty(shopId, partyId);
    const party = await catalogService.addPartyAlias(shopId, partyId, alias);
    await logPartyAliasAdded(ctx.correctionLog, shopId, partyId, before.aliases, party.aliases, alias);
    return { party };
  });

  // ---------------- Counter Sync & Invoices ----------------
  app.post('/api/shops/:shopId/sync/counter', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const { invoices } = SyncCounterBody.parse(request.body ?? {});
    return billingService.syncCounterInvoices(
      shopId,
      invoices as unknown as CounterSyncInvoiceInput[],
    );
  });

  app.get('/api/shops/:shopId/invoices', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const filter = (request.query ?? {}) as InvoiceListFilter;
    return { invoices: await billingService.listInvoices(shopId, filter) };
  });

  app.get('/api/shops/:shopId/invoices/:invoiceId', read, async (request) => {
    const { shopId, invoiceId } = InvoiceParams.parse(request.params);
    const invoice = await billingService.getInvoice(shopId, invoiceId);
    if (!invoice) throw new AppError(404, 'INVOICE_NOT_FOUND', `Invoice ${invoiceId} not found`);
    return { invoice };
  });

  // ---------------- Receipts ----------------
  app.get('/api/shops/:shopId/receipts', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const filter = (request.query ?? {}) as ReceiptListFilter;
    return { receipts: await billingService.listReceipts(shopId, filter) };
  });

  app.post('/api/shops/:shopId/receipts', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const input = CreateReceiptBody.parse(request.body ?? {}) as unknown as CreateReceiptInput;
    const result = await billingService.createReceipt(shopId, input);
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  // ---------------- Drafts ----------------
  app.get('/api/shops/:shopId/drafts', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const q = (request.query ?? {}) as Record<string, string | undefined>;
    const filter = {
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['channel'] ? { channel: q['channel'] } : {}),
    } as Parameters<typeof billingService.listDrafts>[1];
    const drafts = await billingService.listDrafts(shopId, filter);
    return { drafts: await Promise.all(drafts.map((d) => draftWithGst(ctx.repo, shopId, d, ctx.adminStore))) };
  });

  app.get('/api/shops/:shopId/drafts/:draftId', read, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    const draft = await billingService.getDraft(shopId, draftId);
    if (!draft) throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft ${draftId} not found`);
    return { draft: await draftWithGst(ctx.repo, shopId, draft, ctx.adminStore) };
  });

  app.post('/api/shops/:shopId/drafts', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    DraftLinesBody.parse(request.body ?? {});
    const draft = await billingService.createDraft(shopId, body<CreateDraftInput>(request.body));
    return reply.code(201).send({ draft: await draftWithGst(ctx.repo, shopId, draft, ctx.adminStore) });
  });

  app.patch('/api/shops/:shopId/drafts/:draftId', write, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    const draft = await billingService.updateDraft(
      shopId,
      draftId,
      body<UpdateDraftInput>(DraftLinesBody.parse(request.body ?? {})),
    );
    return { draft: await draftWithGst(ctx.repo, shopId, draft, ctx.adminStore) };
  });

  // Owner approves the GST rate of one draft line (index into draft.lines).
  app.post('/api/shops/:shopId/drafts/:draftId/lines/:index/approve-gst', write, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    const index = z.coerce.number().int().min(0).parse((request.params as { index: string }).index);
    const { gstSlab } = z.object({ gstSlab: GstSlabSchema }).parse(request.body ?? {});
    const draft = await approveDraftLineGst(ctx.repo, shopId, draftId, index, gstSlab);
    return { draft: await draftWithGst(ctx.repo, shopId, draft, ctx.adminStore) };
  });

  // Merges open bills of one customer into a new draft; the phone picks the id (see MERGE_DRAFT_ID_RE).
  app.post('/api/shops/:shopId/drafts/merge', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const input = DraftMergeBody.parse(request.body ?? {});
    const result = await billingService.mergeDrafts(shopId, input);
    const draft = await draftWithGst(ctx.repo, shopId, result.draft, ctx.adminStore);
    return reply.code(result.created ? 201 : 200).send({ draft });
  });

  app.delete('/api/shops/:shopId/drafts/:draftId', write, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    return { draft: await billingService.deleteDraft(shopId, draftId) };
  });

  app.post('/api/shops/:shopId/drafts/:draftId/confirm', write, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    const options = (request.body ?? {}) as ConfirmDraftOptions;
    return billingService.confirmDraft(shopId, draftId, body<ConfirmDraftOptions>(options));
  });

  // ---------------- Tally XML Bridge ----------------
  app.post('/api/shops/:shopId/tally/import-masters', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    let xmlInput: string | Buffer;
    if (typeof request.isMultipart === 'function' && request.isMultipart()) {
      const file = await request.file();
      if (!file) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Missing Tally XML file upload');
      }
      xmlInput = await file.toBuffer();
    } else if (typeof request.body === 'string' || Buffer.isBuffer(request.body)) {
      xmlInput = request.body;
    } else {
      const parsed = ImportMastersBody.parse(request.body ?? {});
      xmlInput = parsed.xmlBase64
        ? Buffer.from(parsed.xmlBase64, 'base64')
        : parsed.xml!;
    }
    return tallyService.importMastersXml(shopId, xmlInput);
  });

  app.get('/api/shops/:shopId/tally/export-masters', read, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const xml = await tallyService.exportMastersXml(shopId);
    return reply
      .header('Content-Type', 'application/xml; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="kiran-masters-${shopId}.xml"`)
      .send(xml);
  });

  app.get('/api/shops/:shopId/tally/preflight', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return tallyService.getPreflight(shopId);
  });

  // Marking outbox events as exported is a write, so read-only staff default to markExported=false
  // and explicit markExported=true requires the active primary counter device.
  app.get('/api/shops/:shopId/tally/export-vouchers', read, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const q = (request.query ?? {}) as Record<string, unknown>;
    const requestedMarkExported = boolOf(q['markExported']);
    const isPrimary = request.auth?.role === 'PRIMARY_COUNTER';

    if (requestedMarkExported === true && !isPrimary) {
      throw new AppError(
        403,
        'READ_ONLY_STAFF_FORBIDDEN',
        'Only the primary counter device can mark vouchers as exported',
      );
    }

    const markExported = requestedMarkExported ?? isPrimary;
    if (markExported && isPrimary && request.auth) {
      const activePrimary = await ctx.repo.getActivePrimaryDevice(shopId);
      if (activePrimary && activePrimary.deviceId !== request.auth.deviceId) {
        throw new AppError(
          403,
          'PRIMARY_DEVICE_ROTATED',
          'This device is no longer the active primary counter device for this shop',
        );
      }
    }

    const options: TallyExportVouchersOptions = {
      ...(typeof q['fromDate'] === 'string' ? { fromDate: q['fromDate'] } : {}),
      ...(typeof q['toDate'] === 'string' ? { toDate: q['toDate'] } : {}),
      ...(boolOf(q['pendingOnly']) !== undefined ? { pendingOnly: boolOf(q['pendingOnly']) } : {}),
      ...(typeof q['cashMode'] === 'string'
        ? { cashMode: q['cashMode'] as TallyExportVouchersOptions['cashMode'] }
        : {}),
      markExported,
    };
    const result = await tallyService.exportVouchersXml(shopId, options);
    return reply
      .header('Content-Type', 'application/xml; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="kiran-vouchers-${shopId}.xml"`)
      .header('X-Kiran-Invoice-Count', String(result.invoiceCount))
      .header('X-Kiran-Receipt-Count', String(result.receiptCount))
      .header('X-Kiran-Gst-Pending-Count', String(result.pendingGstItemCount))
      .send(result.xml);
  });

  app.get('/api/shops/:shopId/tally/outbox', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const q = (request.query ?? {}) as Record<string, string | undefined>;
    const rawStatus = q['status']?.trim().toUpperCase();
    const normalizedStatus =
      rawStatus === 'EXPORTED'
        ? 'EXPORTED_XML'
        : rawStatus === 'SYNCED'
          ? 'SYNCED_LIVE'
          : rawStatus;
    const filter = {
      ...(normalizedStatus ? { status: normalizedStatus } : {}),
      ...(q['entityType'] ? { entityType: q['entityType'] } : {}),
    } as Parameters<typeof tallyService.listOutbox>[1];
    return { events: await tallyService.listOutbox(shopId, filter) };
  });
}
