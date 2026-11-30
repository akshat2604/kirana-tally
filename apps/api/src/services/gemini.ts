import { findUnreadSpans } from './voiceCoverage.js';
import { postProcessRawLines, withCartItemsForMatching } from './voice/postProcess/index.js';
import { executeParseVoiceOrder } from './voice/parseVoice.js';
import { executeParseBillImage } from './voice/parseImage.js';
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

  public async callGeminiJson(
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

  public async parseVoiceOrder(
    input: VoiceOrderInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    return executeParseVoiceOrder(this, input, ctx);
  }

  public async parseBillImage(
    input: BillImageInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    return executeParseBillImage(this, input, ctx);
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
