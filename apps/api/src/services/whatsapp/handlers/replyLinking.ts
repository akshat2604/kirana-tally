import type { DraftBillRecord, ShopRecord } from '../../../types.js';
import type { AiParseResult } from '../../gemini.js';
import type { DraftBillStatus } from '@kirana/shared';
import type { IncomingWhatsappMessage, WhatsappHandledEvent } from '../payload.js';
import { applyVoiceLinesToDraftLines } from '../draftLines.js';
import { loadShopContext, type WhatsappContext } from '../context.js';
import { sendDraftSummary } from '../send.js';

export async function findDraftByBotMessageId(
  wa: WhatsappContext,
  shopId: string,
  messageId: string,
): Promise<DraftBillRecord | null> {
  const drafts = await wa.ctx.billingService.listDrafts(shopId);
  return drafts.find((d) => d.botMessageIds?.includes(messageId)) ?? null;
}

/**
 * A voice note or text that swipe-replies to a draft message. The reply is parsed against the
 * draft's current lines (corrections like "cheeni 3 kilo kar do" or "maggi hata do") and every
 * heard item is kept, so unknown names become new items instead of being dropped.
 */
export async function handleDraftReply(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  draft: DraftBillRecord,
  msg: IncomingWhatsappMessage,
): Promise<WhatsappHandledEvent> {
  const shopCtx = await loadShopContext(wa, shop);
  const currentCart = draft.lines.map((l) => ({
    itemId: l.itemId,
    itemName: l.itemName,
    qty: l.qty,
    unit: l.unit,
  }));

  let parsed: AiParseResult;
  if (msg.type === 'audio' && msg.audio?.id) {
    const media = await wa.transport.downloadMedia(msg.audio.id);
    parsed = await wa.gemini.parseVoiceOrder(
      {
        audioBase64: media.buffer.toString('base64'),
        mimeType: msg.audio.mime_type ?? media.mimeType ?? 'audio/ogg',
        currentCart,
        fillUnresolvedLines: true,
      },
      shopCtx,
    );
  } else {
    parsed = await wa.gemini.parseVoiceOrder(
      { text: msg.text?.body ?? '', currentCart, fillUnresolvedLines: true },
      shopCtx,
    );
  }

  const nextLines = applyVoiceLinesToDraftLines(draft.lines, parsed.lines);
  const nextStatus: DraftBillStatus =
    nextLines.length === 0
      ? 'DRAFT'
      : draft.status === 'PENDING_CLARIFICATION'
        ? 'PENDING_CLARIFICATION'
        : 'READY';

  const updated = await wa.ctx.billingService.updateDraft(shop.id, draft.id, {
    lines: nextLines,
    status: nextStatus,
  });
  await sendDraftSummary(wa, shop, updated, from);

  return {
    messageId: msg.id,
    from,
    shopId: shop.id,
    action: 'DRAFT_UPDATED_FROM_REPLY',
    draftId: draft.id,
  };
}

export { rememberBotMessageIds } from '../send.js';
