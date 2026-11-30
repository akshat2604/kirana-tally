import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  inferPricingFromSpokenAmount,
  resolveUnitPrice,
  round2,
  toBaseUnits,
  type DraftBillStatus,
  type InvoiceLineInput,
  type StockItem,
} from '@kirana/shared';
import type {
  AppContext,
  DraftBillRecord,
  DraftClarificationMeta,
  DraftLineClarificationMeta,
  ShopRecord,
} from '../types.js';
import { AppError } from '../types.js';
import { formatDraftShortRef } from './billing.js';
import { recordGeminiUsage } from './adminMetrics.js';
import {
  GeminiService,
  type AiParseResult,
  type BillImageMode,
  type ParsedLineResolution,
  type ShopCatalogContext,
} from './gemini.js';
import { formatIndianCurrency, formatIndianNumber, generateThermalReceiptPdf } from './pdf.js';
import { MetaCloudWhatsappTransport, isWhatsappTransport, type MetaCloudTransportOptions, type WhatsappButton, type WhatsappListOption, type WhatsappMediaDownload, type WhatsappTransport } from './whatsapp/transport.js';
import { computeWhatsappSignature, verifyWebhookSubscription, verifyWhatsappSignature } from './whatsapp/signature.js';
import { type IncomingWhatsappMessage, type WhatsappHandledEvent, type WhatsappWebhookPayload } from './whatsapp/payload.js';
import { applyVoiceLinesToDraftLines } from './whatsapp/draftLines.js';
import { buildClarificationMetaFromParseResult } from './whatsapp/clarificationMeta.js';
import { choicePrompt, compactPaymentLabel, compactRupees, draftHeaderParts, draftSummaryMessage, itemChoicePrompt, lineAmount, partyChoicePrompt, type PromptChoices } from './whatsapp/messages.js';
import { loadShopContext, type WhatsappContext } from './whatsapp/context.js';
import { rememberBotMessageIds, sendChoices, sendDraftPrompt, sendDraftSummary } from './whatsapp/send.js';
import { detectImageMode, handleAudioMessage, handleImageMessage, handleTextMessage, persistParsedDraft } from './whatsapp/handlers/inbound.js';
import { buildResolvedLineForPickedItem, handleCancelDraft, handleConfirmDraft, handleInteractiveReply, handlePickItem, handlePickParty } from './whatsapp/handlers/interactive.js';
export { isWhatsappTransport, MetaCloudWhatsappTransport } from './whatsapp/transport.js';
export type { WhatsappButton, WhatsappListOption, WhatsappMediaDownload, WhatsappTransport, MetaCloudTransportOptions } from './whatsapp/transport.js';
export { verifyWebhookSubscription, computeWhatsappSignature, verifyWhatsappSignature } from './whatsapp/signature.js';
export type { IncomingWhatsappMessage, WhatsappWebhookPayload, WhatsappHandledEvent } from './whatsapp/payload.js';
export { applyVoiceLinesToDraftLines } from './whatsapp/draftLines.js';
export { buildClarificationMetaFromParseResult } from './whatsapp/clarificationMeta.js';

// ---------------------------------------------------------------------------
// Meta WhatsApp Cloud API Transport Interface & Implementation
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helper: Apply swipe-reply voice/text lines to an existing draft's lines
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Helper: Build Clarification Metadata from AiParseResult
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// WhatsApp Interactive Bot Service
// ---------------------------------------------------------------------------

export class WhatsappBotService {
  private readonly ctx: AppContext;
  private readonly gemini: GeminiService;
  private readonly transport: WhatsappTransport;
  private readonly wa: WhatsappContext;

  constructor(
    ctx: AppContext,
    deps?: { geminiService?: GeminiService; transport?: WhatsappTransport },
  ) {
    this.ctx = ctx;
    this.gemini =
      deps?.geminiService ??
      new GeminiService({
        apiKey: ctx.config.geminiApiKey,
        model: ctx.config.geminiModel,
        fetchFn: ctx.fetchImpl,
        // Each bot parse reports its usage with the shop it was made for.
        onUsage: (usage) => {
          if (!usage.shopId) return;
          void recordGeminiUsage(ctx.adminStore, [usage], {
            shopId: usage.shopId,
            channel: 'WHATSAPP',
          });
        },
      });
    this.transport =
      deps?.transport ??
      (isWhatsappTransport(ctx.whatsappTransport)
        ? ctx.whatsappTransport
        : new MetaCloudWhatsappTransport({
            phoneNumberId: ctx.config.whatsappPhoneNumberId,
            accessToken: ctx.config.whatsappAccessToken,
            fetchFn: ctx.fetchImpl,
          }));
    this.wa = { ctx: this.ctx, gemini: this.gemini, transport: this.transport };
  }

  public async handleWebhookPayload(
    payload: WhatsappWebhookPayload,
  ): Promise<{ events: WhatsappHandledEvent[] }> {
    const events: WhatsappHandledEvent[] = [];

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const messages = change.value?.messages ?? [];
        for (const msg of messages) {
          if (!msg.from) continue;
          const ev = await this.handleSingleMessage(msg);
          events.push(ev);
        }
      }
    }

    return { events };
  }

  private async handleSingleMessage(
    msg: IncomingWhatsappMessage,
  ): Promise<WhatsappHandledEvent> {
    const from = msg.from.trim();
    const shop = await this.ctx.repo.findShopByWhatsappPhone(from);
    if (!shop) {
      await this.transport.sendText(
        from,
        'Namaste! This WhatsApp number is not linked to any Kiran shop. Please authorize your phone number in Kiran Shop Settings.',
      );
      return {
        messageId: msg.id,
        from,
        action: 'UNAUTHORIZED',
      };
    }

    if (msg.type === 'interactive') {
      const replyId =
        msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? '';
      return handleInteractiveReply(this.wa, shop, from, replyId, msg.id);
    }

    const isVoiceOrText =
      (msg.type === 'audio' && Boolean(msg.audio?.id)) ||
      (msg.type === 'text' && Boolean(msg.text?.body));
    const repliedDraft =
      isVoiceOrText && msg.context?.id
        ? await this.findDraftByBotMessageId(shop.id, msg.context.id)
        : null;
    if (repliedDraft) {
      if (repliedDraft.status === 'FINALIZED') {
        const invoice = repliedDraft.finalizedInvoiceId
          ? await this.ctx.billingService.getInvoice(shop.id, repliedDraft.finalizedInvoiceId)
          : null;
        const text = invoice
          ? `This bill is already made (${invoice.invoiceNumber}). Send a new voice note for a new bill.`
          : 'This bill is already made. Send a new voice note for a new bill.';
        await this.transport.sendText(from, text);
        return {
          messageId: msg.id,
          from,
          shopId: shop.id,
          action: 'ALREADY_FINALIZED',
          draftId: repliedDraft.id,
          ...(repliedDraft.finalizedInvoiceId
            ? { invoiceId: repliedDraft.finalizedInvoiceId }
            : {}),
          ...(invoice ? { invoiceNumber: invoice.invoiceNumber } : {}),
        };
      }
      if (repliedDraft.status !== 'CANCELLED') {
        return this.handleDraftReply(shop, from, repliedDraft, msg);
      }
    }

    if (msg.type === 'audio' && msg.audio?.id) {
      return handleAudioMessage(this.wa, shop, from, msg.audio.id, msg.audio.mime_type, msg.id);
    }

    if (msg.type === 'image' && msg.image?.id) {
      return handleImageMessage(this.wa,
        shop,
        from,
        msg.image.id,
        msg.image.mime_type,
        msg.image.caption,
        msg.id,
      );
    }

    if (msg.type === 'text' && msg.text?.body) {
      return handleTextMessage(this.wa, shop, from, msg.text.body, msg.id);
    }

    await this.transport.sendText(
      from,
      'Send a Hindi/Mewari voice note, text bill, or photo of a kacha parchi / purchase bill to create a draft in Kiran.',
    );
    return {
      messageId: msg.id,
      from,
      shopId: shop.id,
      action: 'UNSUPPORTED',
    };
  }

  private async findDraftByBotMessageId(
    shopId: string,
    messageId: string,
  ): Promise<DraftBillRecord | null> {
    const drafts = await this.ctx.billingService.listDrafts(shopId);
    return drafts.find((d) => d.botMessageIds?.includes(messageId)) ?? null;
  }

  /**
   * A voice note or text that swipe-replies to a draft message. The reply is parsed against the
   * draft's current lines (corrections like "cheeni 3 kilo kar do" or "maggi hata do") and every
   * heard item is kept, so unknown names become new items instead of being dropped.
   */
  private async handleDraftReply(
    shop: ShopRecord,
    from: string,
    draft: DraftBillRecord,
    msg: IncomingWhatsappMessage,
  ): Promise<WhatsappHandledEvent> {
    const shopCtx = await loadShopContext(this.wa, shop);
    const currentCart = draft.lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qty: l.qty,
      unit: l.unit,
    }));

    let parsed: AiParseResult;
    if (msg.type === 'audio' && msg.audio?.id) {
      const media = await this.transport.downloadMedia(msg.audio.id);
      parsed = await this.gemini.parseVoiceOrder(
        {
          audioBase64: media.buffer.toString('base64'),
          mimeType: msg.audio.mime_type ?? media.mimeType ?? 'audio/ogg',
          currentCart,
          fillUnresolvedLines: true,
        },
        shopCtx,
      );
    } else {
      parsed = await this.gemini.parseVoiceOrder(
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

    const updated = await this.ctx.billingService.updateDraft(shop.id, draft.id, {
      lines: nextLines,
      status: nextStatus,
    });
    await sendDraftSummary(this.wa, shop, updated, from);

    return {
      messageId: msg.id,
      from,
      shopId: shop.id,
      action: 'DRAFT_UPDATED_FROM_REPLY',
      draftId: draft.id,
    };
  }

}

