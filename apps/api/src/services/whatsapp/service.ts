import type { AppContext, ShopRecord } from '../../types.js';
import { GeminiService } from '../gemini.js';
import { recordGeminiUsage } from '../adminMetrics.js';
import { isWhatsappTransport, MetaCloudWhatsappTransport, type WhatsappTransport } from './transport.js';
import type { IncomingWhatsappMessage, WhatsappHandledEvent, WhatsappWebhookPayload } from './payload.js';
import type { WhatsappContext } from './context.js';
import { handleInteractiveReply, handlePickParty, handlePickItem, handleConfirmDraft, handleCancelDraft } from './handlers/interactive.js';
import { handleAudioMessage, handleTextMessage, handleImageMessage } from './handlers/inbound.js';
import { findDraftByBotMessageId, handleDraftReply } from './handlers/replyLinking.js';
import { loadShopContext } from './context.js';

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
        apiBaseUrl: ctx.config.geminiBaseUrl,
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
        ? await findDraftByBotMessageId(this.wa, shop.id, msg.context.id)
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
        return handleDraftReply(this.wa, shop, from, repliedDraft, msg);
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

}
