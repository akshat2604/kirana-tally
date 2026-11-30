import { findUnreadSpans } from './voiceCoverage.js';
import { postProcessRawLines, withCartItemsForMatching } from './voice/postProcess/index.js';
import { buildVoicePrompt, buildImagePrompt } from './voice/prompts.js';
import { buildStockItemFromLine, reconcileKachaBillLines, round2, type InvoiceLineInput, type InvoiceVoucherType, type KachaBillLineInput, type MatchDecision, type PaymentMode, type Shop, type StockItem } from '@kirana/shared';
import { estimateGeminiCostInr, type GeminiUsage } from './voice/cost.js';
import { todayIsoDate, stripCodeFences, normalizePartyKey } from './voice/text.js';
import { type BillImageMode, type GeminiServiceOptions, type ShopCatalogContext, type VoiceOrderInput, type CartContextLine, type VoiceLineAction, type BillImageInput, type ParsedPartyResolution, type ItemCandidateSummary, type ParsedLineResolution, type AiParseResult, type RawExtractedLine, type RawGeminiExtraction } from './voice/types.js';
import { isPlainObject, readGeminiExtraction } from './voice/rawExtraction.js';
import { stripPartyLabels, extractPartyAndCleanUtterance, resolvePartyDeterministically } from './voice/party.js';
import { detectSpokenCorrection } from './voice/corrections.js';
import { CREDIT_HINT_RE, UPI_HINT_RE, deterministicParseTextOrder, parseFallbackKachaTextToLines } from './voice/fallbackParser.js';
import { normalizeExtractedHsn, normalizeExtractedGstSlab, buildInvoiceLineInputFromItem } from './voice/lineBuild.js';
import { deriveDraftStatus } from './voice/draftStatus.js';
import { type LineContext, type PostProcessState, hasItemText } from './voice/postProcess/context.js';
import { applySpokenRate, indianQuantityProbe, cleanSpokenName, normalizeQtyUnit, reconcileQtyRate } from './voice/postProcess/lineIntake.js';
import { requireItemText, dropCustomerNameLine, matchItem, dropBareCustomerLine } from './voice/postProcess/matchItem.js';
import { newItemLine, ambiguousMatchLine } from './voice/postProcess/newItem.js';
import { spokenUnitAndPack, spokenUnitCheck } from './voice/postProcess/spokenUnit.js';
import { pricedByAmount } from './voice/postProcess/pricing.js';
import { convertToBaseUnit, resolveLineRate, buildPricedLine } from './voice/postProcess/buildLine.js';
import { attachDetectedParty, consolidateCorrections } from './voice/postProcess/crossLine.js';
export { detectSpokenCorrection, consolidateLineActions } from './voice/corrections.js';
export { readGeminiExtraction } from './voice/rawExtraction.js';
export type { BillImageMode, GeminiServiceOptions, ShopCatalogContext, VoiceOrderInput, CartContextLine, VoiceLineAction, BillImageInput, PartyCandidateSummary, ParsedPartyResolution, ItemCandidateSummary, ParsedLineResolution, AiParseResult, RawExtractedLine, RawGeminiExtraction } from './voice/types.js';
export { estimateGeminiCostInr } from './voice/cost.js';
export type { GeminiUsage } from './voice/cost.js';

// ---------------------------------------------------------------------------
// Public Service Types
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Raw Gemini JSON Extraction Schema
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Internal Helpers: Benchmarks, Mewari Normalization, Fallback Parsing
// ---------------------------------------------------------------------------

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

// ---------------------------------------------------------------------------
// GeminiService Class
// ---------------------------------------------------------------------------

export class GeminiService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly onUsage: ((usage: GeminiUsage) => void) | undefined;

  constructor(options: GeminiServiceOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
    this.model = options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
    this.apiBaseUrl = options.apiBaseUrl ?? DEFAULT_GEMINI_BASE_URL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.onUsage = options.onUsage;
  }

  public get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  public buildVoicePrompt(
    ctx: ShopCatalogContext,
    voucherTypeHint?: InvoiceVoucherType,
    currentCart?: readonly CartContextLine[],
  ): string {
    return buildVoicePrompt(ctx, voucherTypeHint, currentCart);
  }

  public buildImagePrompt(
    mode: BillImageMode,
    ctx: ShopCatalogContext,
    caption?: string,
  ): string {
    return buildImagePrompt(mode, ctx, caption);
  }

  /**
   * Sends one Gemini request. Retries exactly once (two calls in total) on a
   * network error or a 5xx reply. A 4xx reply is returned as-is, never retried.
   */
  private async sendGeminiRequest(url: string, body: string): Promise<Response> {
    const send = () =>
      this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    let response: Response;
    try {
      response = await send();
    } catch {
      return send();
    }
    return response.status >= 500 ? send() : response;
  }

  private async callGeminiJson(
    parts: Array<Record<string, unknown>>,
    shopId?: string,
  ): Promise<RawGeminiExtraction> {
    const url = `${this.apiBaseUrl}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });
    // One retry (spec 4.5): on a network error or a 5xx reply. Never on 4xx or a bad reply body.
    const response = await this.sendGeminiRequest(url, body);

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `Gemini API error (${response.status}): ${errBody.slice(0, 300)}`,
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    // Usage hook: optional, never throws, skipped when Gemini omits usageMetadata.
    const usageMeta = payload.usageMetadata;
    if (this.onUsage && usageMeta) {
      const promptTokens = Number(usageMeta.promptTokenCount ?? 0) || 0;
      const outputTokens = Number(usageMeta.candidatesTokenCount ?? 0) || 0;
      const totalTokens =
        Number(usageMeta.totalTokenCount ?? promptTokens + outputTokens) || 0;
      try {
        this.onUsage({
          ...(shopId ? { shopId } : {}),
          model: this.model,
          promptTokens,
          outputTokens,
          totalTokens,
          estimatedCostInr: estimateGeminiCostInr(this.model, promptTokens, outputTokens),
        });
      } catch {
        // A logging hook must not break parsing.
      }
    }

    const rawText = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini API returned empty content');
    }

    const cleaned = stripCodeFences(rawText);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(cleaned);
    } catch {
      // Not JSON: keep the whole reply as one "Not understood" entry (spec 4.2).
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: cleaned };
    }
    if (!isPlainObject(parsedJson)) {
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: parsedJson };
    }
    return { ...readGeminiExtraction(parsedJson), rawReply: parsedJson };
  }

  /**
   * Parses a Hindi/Mewari/Hinglish voice note (base64 audio) or text transcript,
   * then runs deterministic `@kirana/shared` matching, Indian unit conversion, and
   * spoken price-to-qty/pack inference.
   */
  public async parseVoiceOrder(
    input: VoiceOrderInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const plainText = (input.transcript ?? input.text ?? '').trim();
    const hasAudio = Boolean(input.audioBase64 && input.audioBase64.trim().length > 0);
    const invoiceDate = input.invoiceDate ?? todayIsoDate();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && (hasAudio || plainText.length > 0)) {
      const prompt = this.buildVoicePrompt(ctx, input.voucherTypeHint, input.currentCart);
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];

      if (hasAudio) {
        parts.push({
          inlineData: {
            mimeType: input.mimeType ?? 'audio/ogg',
            data: input.audioBase64!.trim(),
          },
        });
      }
      if (plainText) {
        parts.push({ text: `Utterance: ${plainText}` });
      }

      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else if (plainText.length > 0) {
      rawExtraction = deterministicParseTextOrder(
        plainText,
        ctx,
        input.voucherTypeHint,
        invoiceDate,
      );
      source = 'FALLBACK';
    } else if (hasAudio) {
      // Offline dev mock when GEMINI_API_KEY is unset and only audio bytes were sent
      rawExtraction = {
        transcript: '[Offline dev mode: set GEMINI_API_KEY to transcribe audio]',
        voucherType: input.voucherTypeHint ?? 'SALES',
        paymentMode: 'CASH',
        partyText: null,
        invoiceDate,
        lines: [],
      };
      source = 'FALLBACK';
    } else {
      throw new Error('Either audioBase64 or transcript/text must be provided');
    }

    if (source === 'GEMINI') {
      // Words the transcript has but no line, party or AI "unreadText" accounts for (spec 4.4).
      const usedTexts = [
        ...rawExtraction.lines.map((l) => l.rawText),
        rawExtraction.partyText ?? '',
        ...(rawExtraction.unreadText ?? []),
      ].filter((t) => t.trim().length > 0);
      const uncovered = findUnreadSpans(rawExtraction.transcript || plainText, usedTexts);
      rawExtraction.unreadText = [...new Set([...(rawExtraction.unreadText ?? []), ...uncovered])];
    }

    const { lines, draftLines, estimatedTotal, detectedPartyText } = postProcessRawLines(
      rawExtraction.lines,
      withCartItemsForMatching(ctx, input.currentCart),
      {
        fillUnresolved: Boolean(input.fillUnresolvedLines),
        partyText: rawExtraction.partyText,
        trustAiFields: source === 'GEMINI',
      },
    );
    const party = resolvePartyDeterministically(
      rawExtraction.partyText || detectedPartyText,
      ctx.parties,
      {
        utterance: rawExtraction.transcript || plainText,
        lineItemTexts: lines.map((l) => l.itemText ?? '').filter(Boolean),
        items: ctx.items,
        requireCue: true,
      },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: 'VOICE',
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || plainText,
      voucherType:
        rawExtraction.voucherType ?? input.voucherTypeHint ?? 'SALES',
      paymentMode: rawExtraction.paymentMode ?? 'CASH',
      invoiceDate: rawExtraction.invoiceDate ?? invoiceDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
    };
  }

  /**
   * Parses a handwritten grocery list (`ORDER`), wholesaler bill (`PURCHASE`), or
   * rough handwritten slip (`KACHA_BILL`). For `KACHA_BILL`, reconciles all lines via
   * `@kirana/shared`'s `reconcileKachaBillLines(...)` to return an instant grand total
   * immediately plus 1-tap hints for price-only lines.
   */
  public async parseBillImage(
    input: BillImageInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const invoiceDate = input.invoiceDate ?? todayIsoDate();
    const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
    const fallbackText = (input.fallbackText ?? input.caption ?? '').trim();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && hasImage) {
      const prompt = this.buildImagePrompt(input.mode, ctx, input.caption);
      const parts: Array<Record<string, unknown>> = [
        { text: prompt },
        {
          inlineData: {
            mimeType: input.mimeType ?? 'image/jpeg',
            data: input.imageBase64!.trim(),
          },
        },
      ];
      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else {
      source = 'FALLBACK';
      if (input.mode === 'KACHA_BILL') {
        const kachaRawLines =
          input.rawKachaLines ??
          (fallbackText ? parseFallbackKachaTextToLines(fallbackText) : []);
        rawExtraction = {
          transcript: fallbackText || kachaRawLines.map((l) => l.rawText ?? String(l.amount)).join('\n'),
          voucherType: 'SALES',
          paymentMode: CREDIT_HINT_RE.test(fallbackText)
            ? 'CREDIT'
            : UPI_HINT_RE.test(fallbackText)
              ? 'UPI'
              : 'CASH',
          partyText: extractPartyAndCleanUtterance(fallbackText, ctx.parties, ctx.items).partyText,
          invoiceDate: input.invoiceDate ?? null,
          lines: kachaRawLines.map((kl) => ({
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            itemText: kl.itemText ?? null,
            qty: kl.qty ?? null,
            unit: kl.unit ?? null,
            spokenAmount: kl.amount,
            unitRate: null,
          })),
        };
      } else {
        rawExtraction = deterministicParseTextOrder(
          fallbackText,
          ctx,
          input.mode === 'PURCHASE' ? 'PURCHASE' : 'SALES',
          invoiceDate,
        );
      }
    }

    const party = resolvePartyDeterministically(rawExtraction.partyText, ctx.parties, {
      lineItemTexts: rawExtraction.lines.map((l) => l.itemText ?? '').filter(Boolean),
      items: ctx.items,
    });
    const voucherType: InvoiceVoucherType =
      input.mode === 'PURCHASE'
        ? 'PURCHASE'
        : rawExtraction.voucherType ?? 'SALES';
    const paymentMode: PaymentMode = rawExtraction.paymentMode ?? 'CASH';
    const resolvedDate = rawExtraction.invoiceDate ?? invoiceDate;

    // Special path for KACHA_BILL: deterministic reconciliation via @kirana/shared!
    if (input.mode === 'KACHA_BILL') {
      const kachaInputs: KachaBillLineInput[] = [];

      if (source === 'FALLBACK' && input.rawKachaLines && input.rawKachaLines.length > 0) {
        kachaInputs.push(...input.rawKachaLines);
      } else {
        for (let i = 0; i < rawExtraction.lines.length; i++) {
          const rl = rawExtraction.lines[i];
          const amount =
            rl.spokenAmount ??
            (rl.qty && rl.unitRate ? round2(rl.qty * rl.unitRate) : undefined);
          if (amount === undefined || amount <= 0) continue;
          kachaInputs.push({
            lineId: `kacha_${i + 1}`,
            rawText: rl.rawText || `${rl.itemText ?? ''} ${amount}`.trim(),
            ...(rl.itemText?.trim() ? { itemText: rl.itemText.trim() } : {}),
            ...(rl.qty !== undefined && rl.qty !== null ? { qty: rl.qty } : {}),
            ...(rl.unit?.trim() ? { unit: rl.unit.trim() } : {}),
            amount: round2(amount),
          });
        }
      }

      const kachaBillResult = reconcileKachaBillLines(
        kachaInputs,
        ctx.items,
        ctx.benchmarks ?? [],
      );

      const itemById = new Map(ctx.items.map((it) => [it.id, it]));
      const lines: ParsedLineResolution[] = [];
      const draftLines: InvoiceLineInput[] = [];

      for (const kl of kachaBillResult.lines) {
        const matchedItem = kl.matchedItemId
          ? itemById.get(kl.matchedItemId)
          : undefined;

        if (kl.status === 'AUTO_RESOLVED' && matchedItem && kl.qty && kl.unit) {
          const rate = kl.effectiveRate ?? matchedItem.sellingPrice;
          const isLoose = Boolean(matchedItem.isLooseItem);
          const needsOverride = isLoose || round2(kl.qty * rate) !== kl.amount;
          const draftLine = buildInvoiceLineInputFromItem({
            item: matchedItem,
            qty: kl.qty,
            unit: kl.unit,
            conversionFactor: kl.conversionFactor ?? 1,
            baseQty: kl.baseQty ?? kl.qty,
            rate: isLoose ? matchedItem.sellingPrice : rate,
            ...(needsOverride ? { overrideLineTotal: kl.amount } : {}),
          });
          draftLines.push(draftLine);

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status: 'AUTO_MATCH',
            reason: kl.reason,
            matchedItem,
            draftLine,
            itemCandidates: [
              {
                itemId: matchedItem.id,
                itemName: matchedItem.name,
                score: 1,
                matchedOn: 'exact',
                sellingPrice: matchedItem.sellingPrice,
                baseUnit: matchedItem.baseUnit,
              },
            ],
            spokenAmount: kl.amount,
            parsedQty: kl.qty,
            parsedUnit: kl.unit,
          });
        } else {
          const candidateSummaries: ItemCandidateSummary[] = kl.priceHints.map((h) => {
            const it = itemById.get(h.itemId);
            return {
              itemId: h.itemId,
              itemName: h.itemName,
              score: h.confidence,
              matchedOn: h.matchQuality,
              sellingPrice: it?.sellingPrice ?? h.effectiveRate,
              baseUnit: it?.baseUnit ?? h.unit,
            };
          });

          const status: MatchDecision =
            kl.status === 'UNKNOWN_ITEM' && candidateSummaries.length === 0
              ? 'UNKNOWN'
              : 'CLARIFY';

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status,
            clarificationType:
              kl.status === 'NEEDS_CLARIFICATION'
                ? kl.matchedItemId
                  ? 'PRICING_AMBIGUOUS'
                  : 'ITEM_AMBIGUOUS'
                : 'UNKNOWN_ITEM',
            reason: kl.reason,
            ...(matchedItem ? { matchedItem } : {}),
            itemCandidates: candidateSummaries,
            spokenAmount: kl.amount,
            ...(kl.suggestedHsnCode ? { suggestedHsnCode: kl.suggestedHsnCode } : {}),
            ...(kl.suggestedGstSlab !== undefined
              ? { suggestedGstSlab: kl.suggestedGstSlab }
              : {}),
          });
        }
      }

      const { draftStatus, needsClarification } = deriveDraftStatus(
        party,
        lines,
        kachaBillResult,
      );

      return {
        mode: 'KACHA_BILL',
        source,
        rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
        transcript: rawExtraction.transcript || fallbackText,
        voucherType,
        paymentMode,
        invoiceDate: resolvedDate,
        party,
        lines,
        draftLines,
        draftStatus,
        needsClarification,
        estimatedTotal: kachaBillResult.instantGrandTotal,
        kachaBillResult,
        invoiceDateRead: rawExtraction.invoiceDate ?? null,
        ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
      };
    }

    // Standard ORDER or PURCHASE image flow
    const { lines, draftLines, estimatedTotal } = postProcessRawLines(
      rawExtraction.lines,
      ctx,
      { voucherType, partyText: rawExtraction.partyText, trustAiFields: source === 'GEMINI' },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: input.mode,
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || fallbackText,
      voucherType,
      paymentMode,
      invoiceDate: resolvedDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
      invoiceDateRead: rawExtraction.invoiceDate ?? null,
      ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
    };
  }
}

export async function parseVoiceOrder(
  input: VoiceOrderInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseVoiceOrder(input, ctx);
}

export async function parseBillImage(
  input: BillImageInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseBillImage(input, ctx);
}
