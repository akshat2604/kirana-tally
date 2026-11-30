import { findUnreadSpans } from '../voiceCoverage.js';
import { type InvoiceVoucherType } from '@kirana/shared';
import { todayIsoDate } from './text.js';
import { type ShopCatalogContext, type VoiceOrderInput, type AiParseResult, type RawGeminiExtraction, type GeminiJsonTransport } from './types.js';
import { resolvePartyDeterministically } from './party.js';
import { deterministicParseTextOrder } from './fallbackParser.js';
import { deriveDraftStatus } from './draftStatus.js';
import { buildVoicePrompt } from './prompts.js';
import { postProcessRawLines, withCartItemsForMatching } from './postProcess/index.js';

/**
 * Parses a Hindi/Mewari/Hinglish voice note (base64 audio) or text transcript,
 * then runs deterministic `@kirana/shared` matching, Indian unit conversion, and
 * spoken price-to-qty/pack inference.
 */
export async function executeParseVoiceOrder(
  transport: GeminiJsonTransport,
  input: VoiceOrderInput,
  ctx: ShopCatalogContext,
): Promise<AiParseResult> {
  const plainText = (input.transcript ?? input.text ?? '').trim();
  const hasAudio = Boolean(input.audioBase64 && input.audioBase64.trim().length > 0);
  const invoiceDate = input.invoiceDate ?? todayIsoDate();

  let rawExtraction: RawGeminiExtraction;
  let source: 'GEMINI' | 'FALLBACK';

  if (transport.isConfigured && (hasAudio || plainText.length > 0)) {
    const prompt = buildVoicePrompt(ctx, input.voucherTypeHint, input.currentCart);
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

    rawExtraction = await transport.callGeminiJson(parts, ctx.shop?.id);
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
