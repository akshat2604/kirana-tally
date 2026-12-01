import { type InvoiceVoucherType } from '@kirana/shared';
import { estimateGeminiCostInr, type GeminiUsage } from './cost.js';
import { stripCodeFences } from './text.js';
import { type BillImageMode, type GeminiServiceOptions, type ShopCatalogContext, type VoiceOrderInput, type CartContextLine, type BillImageInput, type AiParseResult, type RawGeminiExtraction } from './types.js';
import { isPlainObject, readGeminiExtraction } from './rawExtraction.js';
import { buildVoicePrompt, buildImagePrompt } from './prompts.js';
import { executeParseVoiceOrder } from './parseVoice.js';
import { executeParseBillImage } from './parseImage.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

// ---------------------------------------------------------------------------
// GeminiService Class
// ---------------------------------------------------------------------------

export class GeminiService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly onUsage: ((usage: GeminiUsage) => void) | undefined;
  private readonly temperature: number;

  constructor(options: GeminiServiceOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
    this.model = options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
    this.apiBaseUrl = options.apiBaseUrl ?? DEFAULT_GEMINI_BASE_URL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.onUsage = options.onUsage;
    this.temperature = options.temperature ?? 0.1;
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
        temperature: this.temperature,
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
