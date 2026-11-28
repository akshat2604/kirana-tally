import type { FastifyInstance } from 'fastify';
import { InvoiceLineInputSchema } from '@kirana/shared';
import { z } from 'zod';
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
const AliasBody = z.object({ alias: z.string().trim().min(1) });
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
    lines: z.array(InvoiceLineInputSchema).min(1),
  })
  .passthrough();
const SyncCounterBody = z.object({ invoices: z.array(CounterInvoiceSchema).min(1).max(500) });
const DraftLinesBody = z
  .object({ lines: z.array(InvoiceLineInputSchema).optional() })
  .passthrough();
const ImportMastersBody = z.object({ xml: z.string().min(1) });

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
    return { shop: await catalogService.updateShop(shopId, body<UpdateShopInput>(request.body)) };
  });

  // ---------------- Stock Items ----------------
  app.get('/api/shops/:shopId/items', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { items: await catalogService.listItems(shopId, searchOf(request.query)) };
  });

  app.post('/api/shops/:shopId/items/merge', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const { primaryId, duplicateId, reason } = MergeBody.parse(request.body ?? {});
    return catalogService.mergeItems(shopId, primaryId, duplicateId, reason);
  });

  app.get('/api/shops/:shopId/items/:itemId', read, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    return { item: await catalogService.getItem(shopId, itemId) };
  });

  app.post('/api/shops/:shopId/items', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const item = await catalogService.createItem(shopId, body<CreateStockItemInput>(request.body));
    return reply.code(201).send({ item });
  });

  app.patch('/api/shops/:shopId/items/:itemId', write, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    return {
      item: await catalogService.updateItem(shopId, itemId, body<UpdateStockItemInput>(request.body)),
    };
  });

  app.post('/api/shops/:shopId/items/:itemId/aliases', write, async (request) => {
    const { shopId, itemId } = ItemParams.parse(request.params);
    const { alias } = AliasBody.parse(request.body ?? {});
    return { item: await catalogService.addItemAlias(shopId, itemId, alias) };
  });

  // ---------------- Parties ----------------
  app.get('/api/shops/:shopId/parties', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { parties: await catalogService.listParties(shopId, searchOf(request.query)) };
  });

  app.post('/api/shops/:shopId/parties/merge', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const { primaryId, duplicateId, reason } = MergeBody.parse(request.body ?? {});
    return catalogService.mergeParties(shopId, primaryId, duplicateId, reason);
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
    return {
      party: await catalogService.updateParty(shopId, partyId, body<UpdatePartyInput>(request.body)),
    };
  });

  app.post('/api/shops/:shopId/parties/:partyId/aliases', write, async (request) => {
    const { shopId, partyId } = PartyParams.parse(request.params);
    const { alias } = AliasBody.parse(request.body ?? {});
    return { party: await catalogService.addPartyAlias(shopId, partyId, alias) };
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
    const result = await billingService.createReceipt(shopId, body<CreateReceiptInput>(request.body));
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
    return { drafts: await billingService.listDrafts(shopId, filter) };
  });

  app.get('/api/shops/:shopId/drafts/:draftId', read, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    const draft = await billingService.getDraft(shopId, draftId);
    if (!draft) throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft ${draftId} not found`);
    return { draft };
  });

  app.post('/api/shops/:shopId/drafts', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    DraftLinesBody.parse(request.body ?? {});
    const draft = await billingService.createDraft(shopId, body<CreateDraftInput>(request.body));
    return reply.code(201).send({ draft });
  });

  app.patch('/api/shops/:shopId/drafts/:draftId', write, async (request) => {
    const { shopId, draftId } = DraftParams.parse(request.params);
    return {
      draft: await billingService.updateDraft(
        shopId,
        draftId,
        body<UpdateDraftInput>(DraftLinesBody.parse(request.body ?? {})),
      ),
    };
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
    const xml =
      typeof request.body === 'string' || Buffer.isBuffer(request.body)
        ? request.body
        : ImportMastersBody.parse(request.body ?? {}).xml;
    return tallyService.importMastersXml(shopId, xml);
  });

  app.get('/api/shops/:shopId/tally/export-masters', read, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const xml = await tallyService.exportMastersXml(shopId);
    return reply
      .header('Content-Type', 'application/xml; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="kiran-masters-${shopId}.xml"`)
      .send(xml);
  });

  // Marking outbox events as exported is a write, so only the primary counter may request it.
  app.get('/api/shops/:shopId/tally/export-vouchers', read, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const q = (request.query ?? {}) as Record<string, unknown>;
    const markExported = boolOf(q['markExported']);
    if (markExported && request.auth?.role !== 'PRIMARY_COUNTER') {
      throw new AppError(
        403,
        'READ_ONLY_STAFF_FORBIDDEN',
        'Only the primary counter device can mark vouchers as exported',
      );
    }
    const options: TallyExportVouchersOptions = {
      ...(typeof q['fromDate'] === 'string' ? { fromDate: q['fromDate'] } : {}),
      ...(typeof q['toDate'] === 'string' ? { toDate: q['toDate'] } : {}),
      ...(boolOf(q['pendingOnly']) !== undefined ? { pendingOnly: boolOf(q['pendingOnly']) } : {}),
      ...(typeof q['cashMode'] === 'string'
        ? { cashMode: q['cashMode'] as TallyExportVouchersOptions['cashMode'] }
        : {}),
      ...(markExported !== undefined ? { markExported } : {}),
    };
    const result = await tallyService.exportVouchersXml(shopId, options);
    return reply
      .header('Content-Type', 'application/xml; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="kiran-vouchers-${shopId}.xml"`)
      .header('X-Kiran-Invoice-Count', String(result.invoiceCount))
      .header('X-Kiran-Receipt-Count', String(result.receiptCount))
      .send(result.xml);
  });

  app.get('/api/shops/:shopId/tally/outbox', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const q = (request.query ?? {}) as Record<string, string | undefined>;
    const filter = {
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['entityType'] ? { entityType: q['entityType'] } : {}),
    } as Parameters<typeof tallyService.listOutbox>[1];
    return { events: await tallyService.listOutbox(shopId, filter) };
  });
}
