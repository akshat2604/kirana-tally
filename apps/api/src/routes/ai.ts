import type {} from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  InvoiceVoucherTypeSchema,
  IsoDateSchema,
  KachaBillLineInputSchema,
} from '@kirana/shared';
import { AppError, type AppContext } from '../types.js';
import {
  GeminiService,
  type GeminiUsage,
  type AiParseResult,
  type BillImageMode,
  type ParsedLineResolution,
  type ShopCatalogContext,
} from '../services/gemini.js';
import { buildClarificationMetaFromParseResult } from '../services/whatsapp.js';
import { flagUnusualPrices } from '../services/priceStats.js';
import { captureVoiceLog, type VoiceLogCapture } from '../services/voiceLogStore.js';
import { recordGeminiUsage } from '../services/adminMetrics.js';
import type { VoiceLogCartLine, VoiceLogParsedLine } from '@kirana/knowledge';

/** Maps the parser's line results to the voice-log shape (what the model heard, before edits). */
function toVoiceLogParsedLines(
  lines: ParsedLineResolution[],
  rawModelOutput: unknown,
): VoiceLogParsedLine[] {
  const rawLines =
    (rawModelOutput as { lines?: Array<{ unitRate?: number | null }> } | undefined)?.lines ?? [];
  return lines.map((l) => ({
    itemText: l.itemText ?? l.rawText ?? null,
    qty: l.parsedQty ?? null,
    unit: l.parsedUnit ?? null,
    spokenAmount: l.spokenAmount ?? null,
    unitRate: rawLines[l.lineIndex]?.unitRate ?? null,
    action: l.action ?? null,
    status: l.status,
    ...(l.targetItemId ? { matchedItemId: l.targetItemId } : {}),
    ...(l.matchedItem ? { matchedItemName: l.matchedItem.name } : {}),
    ...(l.isNewItem !== undefined ? { isNewItem: l.isNewItem } : {}),
  }));
}

/** Fields every voice-log record shares, taken from one parse result. */
function voiceLogCommon(
  ctx: AppContext,
  parsed: AiParseResult,
  shopCtx: ShopCatalogContext,
  currentCart: VoiceLogCartLine[] | undefined,
): Pick<
  VoiceLogCapture,
  | 'transcript'
  | 'parserSource'
  | 'model'
  | 'rawModelOutput'
  | 'parsedLines'
  | 'currentCart'
  | 'catalogItemIds'
> {
  return {
    transcript: parsed.transcript,
    parserSource: parsed.source,
    model: parsed.source === 'GEMINI' ? ctx.config.geminiModel : 'deterministic-fallback',
    rawModelOutput: parsed.rawModelOutput,
    parsedLines: toVoiceLogParsedLines(parsed.lines, parsed.rawModelOutput),
    ...(currentCart ? { currentCart } : {}),
    catalogItemIds: shopCtx.items.map((i) => i.id),
  };
}

/** Parser result for the client: the raw model JSON stays in the voice log only. */
function withoutRawModelOutput(parsed: AiParseResult): Omit<AiParseResult, 'rawModelOutput'> {
  const { rawModelOutput: _raw, ...rest } = parsed;
  return rest;
}

const ShopParamsSchema = z.object({
  shopId: z.string().min(1),
});

const ParseVoiceBodySchema = z
  .object({
    audioBase64: z.string().min(1).optional(),
    mimeType: z.string().min(1).optional(),
    transcript: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
    voucherType: InvoiceVoucherTypeSchema.optional(),
    invoiceDate: IsoDateSchema.optional(),
    /** Lines already on the counter bill, so a recording can correct them. */
    currentCart: z
      .array(
        z.object({
          itemId: z.string().min(1),
          itemName: z.string().min(1),
          qty: z.number().positive(),
          unit: z.string().min(1),
        }),
      )
      .max(300)
      .optional(),
  })
  .refine(
    (data) => Boolean(data.audioBase64 || data.transcript || data.text),
    'Provide at least one of audioBase64, transcript, or text',
  );

const BillImageModeSchema = z.enum(['ORDER', 'PURCHASE', 'KACHA_BILL']);

const ParseImageBodySchema = z
  .object({
    imageBase64: z.string().min(1).optional(),
    mimeType: z.string().min(1).optional(),
    mode: BillImageModeSchema.default('KACHA_BILL'),
    caption: z.string().optional(),
    fallbackText: z.string().optional(),
    rawKachaLines: z.array(KachaBillLineInputSchema).optional(),
    invoiceDate: IsoDateSchema.optional(),
  })
  .refine(
    (data) =>
      Boolean(
        data.imageBase64 ||
          data.fallbackText ||
          data.caption ||
          (data.rawKachaLines && data.rawKachaLines.length > 0),
      ),
    'Provide imageBase64 (or fallbackText / rawKachaLines in offline dev mode)',
  );

async function loadShopCatalogContext(
  ctx: AppContext,
  shopId: string,
): Promise<ShopCatalogContext> {
  const shop = await ctx.catalogService.getShop(shopId);
  const [items, parties, benchmarks, shopKnowledge, globalKnowledge] = await Promise.all([
    ctx.repo.listStockItems(shopId),
    ctx.repo.listParties(shopId),
    ctx.repo.listGlobalPriceBenchmarks(),
    ctx.repo.listShopKnowledge(shopId),
    ctx.repo.listGlobalKnowledge(),
  ]);
  return { shop, items, parties, benchmarks, shopKnowledge, globalKnowledge };
}

async function extractMultipartPayload(request: FastifyRequest): Promise<{
  fileBase64?: string;
  mimeType?: string;
  fields: Record<string, string>;
}> {
  const fields: Record<string, string> = {};
  let fileBase64: string | undefined;
  let mimeType: string | undefined;

  for await (const part of request.parts()) {
    if (part.type === 'file') {
      const buf = await part.toBuffer();
      fileBase64 = buf.toString('base64');
      mimeType = part.mimetype;
    } else {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }

  return { fileBase64, mimeType, fields };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function registerAiRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Usage of every Gemini call in one request is collected, then written once the
  // voice-log record and draft exist (so each row can point at them).
  const createGemini = (usages: GeminiUsage[]) =>
    new GeminiService({
      apiKey: ctx.config.geminiApiKey,
      model: ctx.config.geminiModel,
      fetchFn: ctx.fetchImpl,
      onUsage: (usage) => {
        usages.push(usage);
      },
    });

  // POST /api/shops/:shopId/ai/parse-voice
  app.post(
    '/api/shops/:shopId/ai/parse-voice',
    { preHandler: [ctx.authMiddleware.requirePrimaryCounter] },
    async (request, reply) => {
      const { shopId } = ShopParamsSchema.parse(request.params);

      let rawBody: Record<string, unknown>;
      if (typeof request.isMultipart === 'function' && request.isMultipart()) {
        const mp = await extractMultipartPayload(request);
        rawBody = {
          ...(mp.fileBase64 ? { audioBase64: mp.fileBase64 } : {}),
          ...(mp.mimeType ? { mimeType: mp.mimeType } : {}),
          ...(mp.fields['mimeType'] ? { mimeType: mp.fields['mimeType'] } : {}),
          ...(mp.fields['transcript'] ? { transcript: mp.fields['transcript'] } : {}),
          ...(mp.fields['text'] ? { text: mp.fields['text'] } : {}),
          ...(mp.fields['voucherType'] ? { voucherType: mp.fields['voucherType'] } : {}),
          ...(mp.fields['invoiceDate'] ? { invoiceDate: mp.fields['invoiceDate'] } : {}),
          ...(mp.fields['currentCart'] ? { currentCart: safeJson(mp.fields['currentCart']) } : {}),
        };
      } else {
        rawBody = (request.body as Record<string, unknown>) ?? {};
      }

      const parsedInput = ParseVoiceBodySchema.safeParse(rawBody);
      if (!parsedInput.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsedInput.error.issues.map((i) => i.message).join('; '),
        );
      }

      const shopCtx = await loadShopCatalogContext(ctx, shopId);
      const usages: GeminiUsage[] = [];
      const gemini = createGemini(usages);

      const parsed = await gemini.parseVoiceOrder(
        {
          audioBase64: parsedInput.data.audioBase64,
          mimeType: parsedInput.data.mimeType,
          transcript: parsedInput.data.transcript,
          text: parsedInput.data.text,
          voucherTypeHint: parsedInput.data.voucherType,
          invoiceDate: parsedInput.data.invoiceDate,
          ...(parsedInput.data.currentCart ? { currentCart: parsedInput.data.currentCart } : {}),
          // Counter bills never drop a heard item: new names become new items for review.
          fillUnresolvedLines: true,
        },
        shopCtx,
      );

      const voiceLogId = await captureVoiceLog(ctx.voiceLog, {
        shopId,
        channel: 'COUNTER_APP',
        ...(parsedInput.data.audioBase64
          ? {
              media: {
                bytes: Buffer.from(parsedInput.data.audioBase64, 'base64'),
                mimeType: parsedInput.data.mimeType ?? 'audio/ogg',
              },
            }
          : {}),
        ...(parsedInput.data.text ? { inputText: parsedInput.data.text } : {}),
        ...voiceLogCommon(ctx, parsed, shopCtx, parsedInput.data.currentCart),
      });

      const clarificationMeta = buildClarificationMetaFromParseResult(parsed);
      const resolvedParty =
        parsed.party?.decision === 'AUTO_MATCH' ? parsed.party.party : undefined;

      const draft = await ctx.billingService.createDraft(shopId, {
        channel: 'COUNTER_APP',
        voucherType: parsed.voucherType,
        invoiceDate: parsed.invoiceDate,
        ...(resolvedParty
          ? {
              partyId: resolvedParty.id,
              partyName: resolvedParty.name,
              ...(resolvedParty.gstin ? { partyGstin: resolvedParty.gstin } : {}),
              ...(resolvedParty.stateCode
                ? { partyStateCode: resolvedParty.stateCode }
                : {}),
            }
          : {}),
        paymentMode: parsed.paymentMode,
        lines: parsed.draftLines,
        rawInputText: parsed.transcript,
        status: parsed.draftStatus,
        ...(clarificationMeta ? { clarificationMeta } : {}),
      });
      await recordGeminiUsage(ctx.adminStore, usages, {
        shopId,
        channel: 'COUNTER_APP',
        voiceLogId,
        draftId: draft.id,
      });

      // A price far from this shop's (or nearby shops') usual price is billed but marked for checking.
      const lines = await flagUnusualPrices(ctx.repo, shopId, parsed.lines);
      return reply.code(201).send({
        parsed: { ...withoutRawModelOutput(parsed), lines },
        draft,
        voiceLogId,
      });
    },
  );

  // POST /api/shops/:shopId/ai/parse-image
  app.post(
    '/api/shops/:shopId/ai/parse-image',
    { preHandler: [ctx.authMiddleware.requirePrimaryCounter] },
    async (request, reply) => {
      const { shopId } = ShopParamsSchema.parse(request.params);

      let rawBody: Record<string, unknown>;
      if (typeof request.isMultipart === 'function' && request.isMultipart()) {
        const mp = await extractMultipartPayload(request);
        let parsedRawKachaLines: unknown;
        if (mp.fields['rawKachaLines']) {
          try {
            parsedRawKachaLines = JSON.parse(mp.fields['rawKachaLines']);
          } catch {
            throw new AppError(400, 'VALIDATION_ERROR', 'rawKachaLines must be valid JSON');
          }
        }
        rawBody = {
          ...(mp.fileBase64 ? { imageBase64: mp.fileBase64 } : {}),
          ...(mp.mimeType ? { mimeType: mp.mimeType } : {}),
          ...(mp.fields['mimeType'] ? { mimeType: mp.fields['mimeType'] } : {}),
          ...(mp.fields['mode'] ? { mode: mp.fields['mode'] as BillImageMode } : {}),
          ...(mp.fields['caption'] ? { caption: mp.fields['caption'] } : {}),
          ...(mp.fields['fallbackText'] ? { fallbackText: mp.fields['fallbackText'] } : {}),
          ...(mp.fields['invoiceDate'] ? { invoiceDate: mp.fields['invoiceDate'] } : {}),
          ...(parsedRawKachaLines ? { rawKachaLines: parsedRawKachaLines } : {}),
        };
      } else {
        rawBody = (request.body as Record<string, unknown>) ?? {};
      }

      const parsedInput = ParseImageBodySchema.safeParse(rawBody);
      if (!parsedInput.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsedInput.error.issues.map((i) => i.message).join('; '),
        );
      }

      const shopCtx = await loadShopCatalogContext(ctx, shopId);
      const usages: GeminiUsage[] = [];
      const gemini = createGemini(usages);

      const parsed = await gemini.parseBillImage(
        {
          imageBase64: parsedInput.data.imageBase64,
          mimeType: parsedInput.data.mimeType,
          mode: parsedInput.data.mode,
          caption: parsedInput.data.caption,
          fallbackText: parsedInput.data.fallbackText,
          rawKachaLines: parsedInput.data.rawKachaLines,
          invoiceDate: parsedInput.data.invoiceDate,
        },
        shopCtx,
      );

      const voiceLogId = await captureVoiceLog(ctx.voiceLog, {
        shopId,
        channel: 'PHOTO',
        ...(parsedInput.data.imageBase64
          ? {
              media: {
                bytes: Buffer.from(parsedInput.data.imageBase64, 'base64'),
                mimeType: parsedInput.data.mimeType ?? 'image/jpeg',
              },
            }
          : {}),
        ...(parsedInput.data.caption || parsedInput.data.fallbackText
          ? { inputText: parsedInput.data.caption ?? parsedInput.data.fallbackText }
          : {}),
        ...voiceLogCommon(ctx, parsed, shopCtx, undefined),
      });

      const clarificationMeta = buildClarificationMetaFromParseResult(parsed);
      const resolvedParty =
        parsed.party?.decision === 'AUTO_MATCH' ? parsed.party.party : undefined;

      const draft = await ctx.billingService.createDraft(shopId, {
        channel: 'COUNTER_APP',
        voucherType: parsed.voucherType,
        invoiceDate: parsed.invoiceDate,
        ...(resolvedParty
          ? {
              partyId: resolvedParty.id,
              partyName: resolvedParty.name,
              ...(resolvedParty.gstin ? { partyGstin: resolvedParty.gstin } : {}),
              ...(resolvedParty.stateCode
                ? { partyStateCode: resolvedParty.stateCode }
                : {}),
            }
          : {}),
        paymentMode: parsed.paymentMode,
        lines: parsed.draftLines,
        rawInputText: parsed.transcript,
        status: parsed.draftStatus,
        ...(parsed.kachaBillResult ? { kachaBillResult: parsed.kachaBillResult } : {}),
        ...(clarificationMeta ? { clarificationMeta } : {}),
      });
      await recordGeminiUsage(ctx.adminStore, usages, {
        shopId,
        channel: 'PHOTO',
        voiceLogId,
        draftId: draft.id,
      });

      return reply.code(201).send({
        parsed: withoutRawModelOutput(parsed),
        ...(parsed.kachaBillResult ? { kachaBillResult: parsed.kachaBillResult } : {}),
        draft,
        voiceLogId,
      });
    },
  );
}
