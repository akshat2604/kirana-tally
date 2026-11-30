import type { DraftBillRecord, ShopRecord } from '../../../types.js';
import type { AiParseResult, BillImageMode } from '../../gemini.js';
import { buildClarificationMetaFromParseResult } from '../clarificationMeta.js';
import { loadShopContext, type WhatsappContext } from '../context.js';
import type { WhatsappHandledEvent } from '../payload.js';
import { sendDraftPrompt } from '../send.js';

export async function persistParsedDraft(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  parsed: AiParseResult,
): Promise<DraftBillRecord> {
  const clarificationMeta = buildClarificationMetaFromParseResult(parsed);
  const resolvedParty =
    parsed.party?.decision === 'AUTO_MATCH' ? parsed.party.party : undefined;

  return wa.ctx.billingService.createDraft(shop.id, {
    channel: 'WHATSAPP_BOT',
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
    sourcePhone: from,
  });
}

export async function handleAudioMessage(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  mediaId: string,
  mimeType: string | undefined,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const media = await wa.transport.downloadMedia(mediaId);
  const shopCtx = await loadShopContext(wa, shop);

  const parsed = await wa.gemini.parseVoiceOrder(
    {
      audioBase64: media.buffer.toString('base64'),
      mimeType: mimeType ?? media.mimeType ?? 'audio/ogg',
    },
    shopCtx,
  );

  const draft = await persistParsedDraft(wa, shop, from, parsed);
  await sendDraftPrompt(wa, shop, draft, from, parsed.estimatedTotal);

  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'VOICE_DRAFT',
    draftId: draft.id,
  };
}

export async function handleTextMessage(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  body: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const shopCtx = await loadShopContext(wa, shop);
  const parsed = await wa.gemini.parseVoiceOrder({ text: body }, shopCtx);
  const draft = await persistParsedDraft(wa, shop, from, parsed);
  await sendDraftPrompt(wa, shop, draft, from, parsed.estimatedTotal);

  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'TEXT_DRAFT',
    draftId: draft.id,
  };
}

export function detectImageMode(caption?: string): BillImageMode {
  const text = (caption ?? '').trim();
  if (/\b(?:purchase|kharid|wholesaler|supplier|stock\s*in|inward)\b|खरीद/i.test(text)) {
    return 'PURCHASE';
  }
  if (/\b(?:order|grocery\s*list|customer\s*list)\b/i.test(text)) {
    return 'ORDER';
  }
  // Default for rough photos sent on WhatsApp is KACHA_BILL so the shopkeeper gets an instant grand total immediately
  return 'KACHA_BILL';
}

export async function handleImageMessage(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  mediaId: string,
  mimeType: string | undefined,
  caption: string | undefined,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const media = await wa.transport.downloadMedia(mediaId);
  const shopCtx = await loadShopContext(wa, shop);
  const mode = detectImageMode(caption);

  const parsed = await wa.gemini.parseBillImage(
    {
      imageBase64: media.buffer.toString('base64'),
      mimeType: mimeType ?? media.mimeType ?? 'image/jpeg',
      mode,
      ...(caption ? { caption } : {}),
    },
    shopCtx,
  );

  const draft = await persistParsedDraft(wa, shop, from, parsed);
  await sendDraftPrompt(wa, shop, draft, from, parsed.estimatedTotal);

  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'IMAGE_DRAFT',
    draftId: draft.id,
  };
}
