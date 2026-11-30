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

// ---------------------------------------------------------------------------
// Meta WhatsApp Cloud API Transport Interface & Implementation
// ---------------------------------------------------------------------------

export interface WhatsappButton {
  id: string;
  /** Meta Cloud API enforces a 20-character max button title. */
  title: string;
}

export interface WhatsappListOption {
  id: string;
  /** Meta Cloud API enforces a 24-character max row title. */
  title: string;
  /** Meta Cloud API enforces a 72-character max row description. */
  description?: string;
}

export interface WhatsappMediaDownload {
  buffer: Buffer;
  mimeType: string;
}

export interface WhatsappTransport {
  sendText(to: string, body: string): Promise<{ messageId?: string }>;
  sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
    footer?: string,
  ): Promise<{ messageId?: string }>;
  sendInteractiveList(
    to: string,
    body: string,
    buttonLabel: string,
    options: WhatsappListOption[],
    footer?: string,
  ): Promise<{ messageId?: string }>;
  sendDocument(
    to: string,
    pdfBuffer: Buffer,
    filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }>;
  downloadMedia(mediaId: string): Promise<WhatsappMediaDownload>;
}

export function isWhatsappTransport(value: unknown): value is WhatsappTransport {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['sendText'] === 'function' &&
    typeof candidate['sendInteractiveButtons'] === 'function' &&
    typeof candidate['sendDocument'] === 'function' &&
    typeof candidate['downloadMedia'] === 'function'
  );
}

export interface MetaCloudTransportOptions {
  phoneNumberId?: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
  graphApiVersion?: string;
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  return clean.length <= maxLen ? clean : clean.slice(0, maxLen).trim();
}

export class MetaCloudWhatsappTransport implements WhatsappTransport {
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly fetchFn: typeof fetch;
  private readonly graphBaseUrl: string;

  constructor(options: MetaCloudTransportOptions = {}) {
    this.phoneNumberId = options.phoneNumberId?.trim() ?? '';
    this.accessToken = options.accessToken?.trim() ?? '';
    this.fetchFn = options.fetchFn ?? fetch;
    const version = options.graphApiVersion ?? 'v21.0';
    this.graphBaseUrl = `https://graph.facebook.com/${version}`;
  }

  public get isConfigured(): boolean {
    return this.phoneNumberId.length > 0 && this.accessToken.length > 0;
  }

  private async postMessage(payload: Record<string, unknown>): Promise<{ messageId?: string }> {
    if (!this.isConfigured) {
      return { messageId: `dev_mock_${Date.now()}` };
    }

    const res = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(this.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          ...payload,
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`WhatsApp Cloud API send failed (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
    };
    return { messageId: data.messages?.[0]?.id };
  }

  public async sendText(to: string, body: string): Promise<{ messageId?: string }> {
    return this.postMessage({
      to,
      type: 'text',
      text: { body },
    });
  }

  public async sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    const safeButtons = buttons.slice(0, 3).map((b) => ({
      type: 'reply',
      reply: {
        id: b.id,
        title: truncateText(b.title, 20),
      },
    }));

    return this.postMessage({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        ...(footer ? { footer: { text: truncateText(footer, 60) } } : {}),
        action: { buttons: safeButtons },
      },
    });
  }

  public async sendInteractiveList(
    to: string,
    body: string,
    buttonLabel: string,
    options: WhatsappListOption[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    const rows = options.slice(0, 10).map((opt) => ({
      id: opt.id,
      title: truncateText(opt.title, 24),
      ...(opt.description
        ? { description: truncateText(opt.description, 72) }
        : {}),
    }));

    return this.postMessage({
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: body },
        ...(footer ? { footer: { text: truncateText(footer, 60) } } : {}),
        action: {
          button: truncateText(buttonLabel, 20),
          sections: [{ title: 'Options', rows }],
        },
      },
    });
  }

  public async sendDocument(
    to: string,
    pdfBuffer: Buffer,
    filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }> {
    if (!this.isConfigured) {
      return {
        messageId: `dev_mock_doc_${Date.now()}`,
        mediaId: `dev_mock_media_${Date.now()}`,
      };
    }

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append(
      'file',
      new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }),
      filename,
    );

    const uploadRes = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(this.phoneNumberId)}/media`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: form,
      },
    );

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media upload failed (${uploadRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const uploadData = (await uploadRes.json()) as { id?: string };
    const mediaId = uploadData.id;
    if (!mediaId) {
      throw new Error('WhatsApp media upload did not return a media id');
    }

    const msgRes = await this.postMessage({
      to,
      type: 'document',
      document: {
        id: mediaId,
        filename,
        ...(caption ? { caption } : {}),
      },
    });

    return { messageId: msgRes.messageId, mediaId };
  }

  public async downloadMedia(mediaId: string): Promise<WhatsappMediaDownload> {
    if (!this.isConfigured) {
      throw new Error(
        'WhatsApp Cloud API credentials are not configured; cannot download media',
      );
    }

    const metaRes = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(mediaId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.accessToken}` },
      },
    );

    if (!metaRes.ok) {
      const errText = await metaRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media lookup failed (${metaRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const meta = (await metaRes.json()) as { url?: string; mime_type?: string };
    if (!meta.url) {
      throw new Error('WhatsApp media metadata missing download url');
    }

    const binRes = await this.fetchFn(meta.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });

    if (!binRes.ok) {
      const errText = await binRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media download failed (${binRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const arrBuf = await binRes.arrayBuffer();
    return {
      buffer: Buffer.from(arrBuf),
      mimeType:
        meta.mime_type ?? binRes.headers.get('content-type') ?? 'application/octet-stream',
    };
  }
}

// ---------------------------------------------------------------------------
// Webhook Verification & HMAC-SHA256 Signature Validation
// ---------------------------------------------------------------------------

export function verifyWebhookSubscription(
  query: Record<string, string | undefined>,
  expectedVerifyToken: string,
): { ok: true; challenge: string } | { ok: false; statusCode: number; error: string } {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];

  if (mode !== 'subscribe' || !token || !challenge) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Missing or invalid hub.mode, hub.verify_token, or hub.challenge',
    };
  }

  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expectedVerifyToken, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Invalid WhatsApp webhook verify token',
    };
  }

  return { ok: true, challenge };
}

export function computeWhatsappSignature(
  rawBody: Buffer | string,
  appSecret: string,
): string {
  const digest = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return `sha256=${digest}`;
}

export function verifyWhatsappSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith('sha256=')) return false;

  const expected = computeWhatsappSignature(rawBody, appSecret);
  const actualBuf = Buffer.from(trimmed, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

// ---------------------------------------------------------------------------
// Meta Webhook Payload Types
// ---------------------------------------------------------------------------

export interface IncomingWhatsappMessage {
  id?: string;
  from: string;
  timestamp?: string;
  type: 'text' | 'audio' | 'image' | 'interactive' | string;
  /** Set when the shopkeeper swipe-replies to a message; `id` is the message they replied to. */
  context?: { id?: string; from?: string };
  text?: { body?: string };
  audio?: { id: string; mime_type?: string };
  image?: { id: string; mime_type?: string; caption?: string };
  interactive?: {
    type?: string;
    button_reply?: { id: string; title?: string };
    list_reply?: { id: string; title?: string };
  };
}

export interface WhatsappWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: { phone_number_id?: string; display_phone_number?: string };
        messages?: IncomingWhatsappMessage[];
      };
    }>;
  }>;
}

export interface WhatsappHandledEvent {
  messageId?: string;
  from: string;
  shopId?: string;
  action:
    | 'UNAUTHORIZED'
    | 'VOICE_DRAFT'
    | 'TEXT_DRAFT'
    | 'IMAGE_DRAFT'
    | 'PICK_PARTY'
    | 'PICK_ITEM'
    | 'CONFIRM_DRAFT'
    | 'ALREADY_FINALIZED'
    | 'NEEDS_VERIFICATION'
    | 'CANCEL_DRAFT'
    | 'CHANGE_HINT'
    | 'DRAFT_UPDATED_FROM_REPLY'
    | 'UNSUPPORTED';
  draftId?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  learnedAlias?: { entityType: 'PARTY' | 'ITEM'; entityId: string; alias: string };
}

// ---------------------------------------------------------------------------
// Helper: Apply swipe-reply voice/text lines to an existing draft's lines
// ---------------------------------------------------------------------------

const MAX_BOT_MESSAGE_IDS_PER_DRAFT = 20;

/** Rupee amount in the compact draft message (the rest of the bot uses formatIndianCurrency). */
function compactRupees(amount: number): string {
  return `₹${formatIndianNumber(amount, 2)}`;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mergeDraftLines(a: InvoiceLineInput, b: InvoiceLineInput): InvoiceLineInput {
  const merged: InvoiceLineInput = { ...a, qty: roundQty(a.qty + b.qty) };
  if (a.baseQty !== undefined || b.baseQty !== undefined) {
    merged.baseQty = roundQty(
      (a.baseQty ?? a.qty * (a.conversionFactor ?? 1)) +
        (b.baseQty ?? b.qty * (b.conversionFactor ?? 1)),
    );
  }
  if (a.overrideLineTotal !== undefined || b.overrideLineTotal !== undefined) {
    merged.overrideLineTotal = round2(
      (a.overrideLineTotal ?? a.qty * a.rate) + (b.overrideLineTotal ?? b.qty * b.rate),
    );
  }
  return merged;
}

/**
 * Applies the lines a swipe-reply produced to an existing draft, in order:
 * - ADD appends the line; it merges into an existing line only when itemId, unit and rate match.
 * - SET replaces the lines for that item (the new line takes the first old position; appended if none).
 * - REMOVE deletes the lines for that item.
 * Pure function: the caller saves the result.
 */
export function applyVoiceLinesToDraftLines(
  lines: readonly InvoiceLineInput[],
  voiceLines: readonly ParsedLineResolution[],
): InvoiceLineInput[] {
  let result: InvoiceLineInput[] = lines.map((l) => ({ ...l }));

  for (const voiceLine of voiceLines) {
    const incoming = voiceLine.draftLine;
    const targetItemId = voiceLine.targetItemId ?? incoming?.itemId;

    if (voiceLine.action === 'REMOVE') {
      if (!targetItemId) continue;
      result = result.filter((l) => l.itemId !== targetItemId);
      continue;
    }

    if (!incoming) continue;

    if (voiceLine.action === 'SET') {
      const key = targetItemId ?? incoming.itemId;
      const firstIdx = result.findIndex((l) => l.itemId === key);
      if (firstIdx < 0) {
        result.push({ ...incoming });
      } else {
        result = result
          .map((l, idx) => (idx === firstIdx ? { ...incoming } : l))
          .filter((l, idx) => idx === firstIdx || l.itemId !== key);
      }
      continue;
    }

    // ADD
    const mergeIdx = result.findIndex(
      (l) =>
        l.itemId === incoming.itemId && l.unit === incoming.unit && l.rate === incoming.rate,
    );
    if (mergeIdx >= 0) {
      result[mergeIdx] = mergeDraftLines(result[mergeIdx], incoming);
    } else {
      result.push({ ...incoming });
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Helper: Build Clarification Metadata from AiParseResult
// ---------------------------------------------------------------------------

export function buildClarificationMetaFromParseResult(
  parsed: AiParseResult,
): DraftClarificationMeta | undefined {
  const rawPartyText =
    parsed.party && parsed.party.decision !== 'AUTO_MATCH'
      ? parsed.party.rawText
      : undefined;
  const partyCandidateIds =
    parsed.party && parsed.party.decision !== 'AUTO_MATCH'
      ? parsed.party.candidates.map((c) => c.partyId)
      : undefined;

  const lineClarifications: DraftLineClarificationMeta[] = [];

  if (parsed.kachaBillResult) {
    for (const kl of parsed.kachaBillResult.lines) {
      if (kl.status === 'AUTO_RESOLVED') continue;
      const candidateItemIds =
        kl.candidateItemIds.length > 0
          ? kl.candidateItemIds
          : Array.from(new Set(kl.priceHints.map((h) => h.itemId)));
      lineClarifications.push({
        lineIndex: kl.lineIndex,
        ...(kl.rawText ? { rawText: kl.rawText } : {}),
        ...(kl.itemText ? { itemText: kl.itemText } : {}),
        spokenAmount: kl.amount,
        candidateItemIds,
        status:
          kl.status === 'PRICE_ONLY'
            ? 'PRICE_ONLY'
            : kl.status === 'NEEDS_CLARIFICATION'
              ? 'CLARIFY'
              : 'UNKNOWN',
        reason: kl.reason,
      });
    }
  } else {
    for (const line of parsed.lines) {
      if (line.status === 'AUTO_MATCH') continue;
      lineClarifications.push({
        lineIndex: line.lineIndex,
        rawText: line.rawText,
        ...(line.itemText ? { itemText: line.itemText } : {}),
        ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
        ...(line.parsedQty !== undefined ? { qty: line.parsedQty } : {}),
        ...(line.parsedUnit ? { unit: line.parsedUnit } : {}),
        candidateItemIds: line.itemCandidates.map((c) => c.itemId),
        status: line.status,
        reason: line.reason,
      });
    }
  }

  if (!rawPartyText && lineClarifications.length === 0) {
    return undefined;
  }

  return {
    ...(rawPartyText ? { rawPartyText } : {}),
    ...(partyCandidateIds ? { partyCandidateIds } : {}),
    ...(lineClarifications.length > 0 ? { lineClarifications } : {}),
  };
}

// ---------------------------------------------------------------------------
// WhatsApp Interactive Bot Service
// ---------------------------------------------------------------------------

export class WhatsappBotService {
  private readonly ctx: AppContext;
  private readonly gemini: GeminiService;
  private readonly transport: WhatsappTransport;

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

  private async loadShopContext(shop: ShopRecord): Promise<ShopCatalogContext> {
    const [items, parties, benchmarks] = await Promise.all([
      this.ctx.repo.listStockItems(shop.id),
      this.ctx.repo.listParties(shop.id),
      this.ctx.repo.listGlobalPriceBenchmarks(),
    ]);
    return { shop, items, parties, benchmarks };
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
      return this.handleInteractiveReply(shop, from, replyId, msg.id);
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
      return this.handleAudioMessage(shop, from, msg.audio.id, msg.audio.mime_type, msg.id);
    }

    if (msg.type === 'image' && msg.image?.id) {
      return this.handleImageMessage(
        shop,
        from,
        msg.image.id,
        msg.image.mime_type,
        msg.image.caption,
        msg.id,
      );
    }

    if (msg.type === 'text' && msg.text?.body) {
      return this.handleTextMessage(shop, from, msg.text.body, msg.id);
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

  private async persistParsedDraft(
    shop: ShopRecord,
    from: string,
    parsed: AiParseResult,
  ): Promise<DraftBillRecord> {
    const clarificationMeta = buildClarificationMetaFromParseResult(parsed);
    const resolvedParty =
      parsed.party?.decision === 'AUTO_MATCH' ? parsed.party.party : undefined;

    return this.ctx.billingService.createDraft(shop.id, {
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

  private async handleAudioMessage(
    shop: ShopRecord,
    from: string,
    mediaId: string,
    mimeType: string | undefined,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const media = await this.transport.downloadMedia(mediaId);
    const shopCtx = await this.loadShopContext(shop);

    const parsed = await this.gemini.parseVoiceOrder(
      {
        audioBase64: media.buffer.toString('base64'),
        mimeType: mimeType ?? media.mimeType ?? 'audio/ogg',
      },
      shopCtx,
    );

    const draft = await this.persistParsedDraft(shop, from, parsed);
    await this.sendDraftPrompt(shop, draft, from, parsed.estimatedTotal);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'VOICE_DRAFT',
      draftId: draft.id,
    };
  }

  private async handleTextMessage(
    shop: ShopRecord,
    from: string,
    body: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const shopCtx = await this.loadShopContext(shop);
    const parsed = await this.gemini.parseVoiceOrder({ text: body }, shopCtx);
    const draft = await this.persistParsedDraft(shop, from, parsed);
    await this.sendDraftPrompt(shop, draft, from, parsed.estimatedTotal);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'TEXT_DRAFT',
      draftId: draft.id,
    };
  }

  private detectImageMode(caption?: string): BillImageMode {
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

  private async handleImageMessage(
    shop: ShopRecord,
    from: string,
    mediaId: string,
    mimeType: string | undefined,
    caption: string | undefined,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const media = await this.transport.downloadMedia(mediaId);
    const shopCtx = await this.loadShopContext(shop);
    const mode = this.detectImageMode(caption);

    const parsed = await this.gemini.parseBillImage(
      {
        imageBase64: media.buffer.toString('base64'),
        mimeType: mimeType ?? media.mimeType ?? 'image/jpeg',
        mode,
        ...(caption ? { caption } : {}),
      },
      shopCtx,
    );

    const draft = await this.persistParsedDraft(shop, from, parsed);
    await this.sendDraftPrompt(shop, draft, from, parsed.estimatedTotal);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'IMAGE_DRAFT',
      draftId: draft.id,
    };
  }

  private async handleInteractiveReply(
    shop: ShopRecord,
    from: string,
    replyId: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const parts = replyId.split(':');
    const action = parts[0];

    if (action === 'pick_party' && parts.length >= 3) {
      const draftId = parts[1];
      const partyId = parts.slice(2).join(':');
      return this.handlePickParty(shop, from, draftId, partyId, messageId);
    }

    if (action === 'pick_item' && parts.length >= 4) {
      const draftId = parts[1];
      const lineIdx = Number.parseInt(parts[2], 10);
      const itemId = parts.slice(3).join(':');
      return this.handlePickItem(shop, from, draftId, lineIdx, itemId, messageId);
    }

    if (action === 'confirm' && parts.length >= 2) {
      const draftId = parts.slice(1).join(':');
      return this.handleConfirmDraft(shop, from, draftId, messageId);
    }

    if (action === 'cancel' && parts.length >= 2) {
      const draftId = parts.slice(1).join(':');
      return this.handleCancelDraft(shop, from, draftId, messageId);
    }

    if (action === 'change' && parts.length >= 2) {
      await this.transport.sendText(
        from,
        'To change this bill, swipe-reply to the draft message with a voice note or text. Examples: "cheeni 3 kilo kar do", "maggi hata do", "Fortune oil 2 aur dal do".',
      );
      return {
        messageId,
        from,
        shopId: shop.id,
        action: 'CHANGE_HINT',
        draftId: parts.slice(1).join(':'),
      };
    }

    await this.transport.sendText(
      from,
      'Sorry, I did not recognize that button action. Please send a new voice note or photo.',
    );
    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'UNSUPPORTED',
    };
  }

  private async handlePickParty(
    shop: ShopRecord,
    from: string,
    draftId: string,
    partyId: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const draft = await this.ctx.billingService.getDraft(shop.id, draftId);
    if (!draft) {
      await this.transport.sendText(from, 'Draft not found.');
      return { messageId, from, shopId: shop.id, action: 'PICK_PARTY', draftId };
    }
    if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
      await this.transport.sendText(
        from,
        `Draft is already ${draft.status.toLowerCase()}.`,
      );
      return { messageId, from, shopId: shop.id, action: 'ALREADY_FINALIZED', draftId };
    }

    const party = await this.ctx.catalogService.getParty(shop.id, partyId);
    const spokenPhrase = draft.clarificationMeta?.rawPartyText?.trim();
    let learnedAlias:
      | { entityType: 'PARTY'; entityId: string; alias: string }
      | undefined;

    if (spokenPhrase) {
      await this.ctx.catalogService.addPartyAlias(shop.id, party.id, spokenPhrase);
      learnedAlias = { entityType: 'PARTY', entityId: party.id, alias: spokenPhrase };
    }

    const remainingLines = (draft.clarificationMeta?.lineClarifications ?? []).filter(
      (l) => l.status !== 'AUTO_MATCH',
    );
    const nextMeta: DraftClarificationMeta = {
      ...(remainingLines.length > 0 ? { lineClarifications: remainingLines } : {}),
    };
    const nextStatus: DraftBillStatus =
      remainingLines.length > 0 || (draft.kachaBillResult && !draft.kachaBillResult.isGstReady)
        ? 'PENDING_CLARIFICATION'
        : draft.lines.length > 0
          ? 'READY'
          : 'DRAFT';

    const updatedDraft = await this.ctx.billingService.updateDraft(shop.id, draftId, {
      partyId: party.id,
      partyName: party.name,
      partyGstin: party.gstin ?? null,
      partyStateCode: party.stateCode ?? null,
      clarificationMeta: nextMeta,
      status: nextStatus,
    });

    const aliasNote = spokenPhrase
      ? `Saved "${spokenPhrase}" -> ${party.name} in Dukaan Dictionary.`
      : `Selected party: ${party.name}.`;

    await this.sendDraftPrompt(shop, updatedDraft, from, undefined, aliasNote);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'PICK_PARTY',
      draftId,
      ...(learnedAlias ? { learnedAlias } : {}),
    };
  }

  private buildResolvedLineForPickedItem(
    item: StockItem,
    meta: DraftLineClarificationMeta,
  ): InvoiceLineInput {
    if (meta.spokenAmount !== undefined && meta.qty === undefined) {
      const pricing = inferPricingFromSpokenAmount({
        item,
        spokenAmount: meta.spokenAmount,
        hintedUnit: meta.unit,
      });
      if (pricing.selected) {
        const sel = pricing.selected;
        const isLoose = sel.kind === 'LOOSE_WEIGHT_RUPEE_BILLING';
        const rate = isLoose ? sel.referenceRate : sel.effectiveRate;
        const needsOverride = isLoose || round2(sel.qty * rate) !== sel.total;
        return {
          itemId: item.id,
          itemName: item.name,
          tallyItemName: item.tallyName,
          ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
          qty: sel.qty,
          unit: sel.unit,
          conversionFactor: sel.conversionFactor,
          baseUnit: item.baseUnit,
          baseQty: sel.baseQty,
          rate: round2(rate),
          isTaxInclusive: item.isTaxInclusive,
          gstSlab: item.gstSlab,
          ...(needsOverride ? { overrideLineTotal: sel.total } : {}),
        };
      }
      return {
        itemId: item.id,
        itemName: item.name,
        tallyItemName: item.tallyName,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        qty: 1,
        unit: item.baseUnit,
        conversionFactor: 1,
        baseUnit: item.baseUnit,
        baseQty: 1,
        rate: round2(meta.spokenAmount),
        isTaxInclusive: item.isTaxInclusive,
        gstSlab: item.gstSlab,
        overrideLineTotal: round2(meta.spokenAmount),
      };
    }

    const qty = meta.qty && meta.qty > 0 ? meta.qty : 1;
    let conv = toBaseUnits(qty, item.baseUnit, item);
    if (meta.unit) {
      try {
        conv = toBaseUnits(qty, meta.unit, item);
      } catch {
        // Fallback to base unit
      }
    }
    const resolvedPrice = resolveUnitPrice(item, conv.unit);
    const rate =
      meta.spokenAmount !== undefined
        ? round2(meta.spokenAmount / conv.qty)
        : resolvedPrice.catalogPrice > 0
          ? resolvedPrice.catalogPrice
          : resolvedPrice.referencePrice;

    return {
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName,
      ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
      qty: conv.qty,
      unit: conv.unit,
      conversionFactor: conv.conversionFactor,
      baseUnit: item.baseUnit,
      baseQty: conv.baseQty,
      rate: round2(rate),
      isTaxInclusive: item.isTaxInclusive,
      gstSlab: item.gstSlab,
    };
  }

  private async handlePickItem(
    shop: ShopRecord,
    from: string,
    draftId: string,
    lineIdx: number,
    itemId: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    const draft = await this.ctx.billingService.getDraft(shop.id, draftId);
    if (!draft) {
      await this.transport.sendText(from, 'Draft not found.');
      return { messageId, from, shopId: shop.id, action: 'PICK_ITEM', draftId };
    }
    if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
      await this.transport.sendText(
        from,
        `Draft is already ${draft.status.toLowerCase()}.`,
      );
      return { messageId, from, shopId: shop.id, action: 'ALREADY_FINALIZED', draftId };
    }

    const item = await this.ctx.catalogService.getItem(shop.id, itemId);
    const lineClarifications = [...(draft.clarificationMeta?.lineClarifications ?? [])];
    const targetIdx = lineClarifications.findIndex((c) => c.lineIndex === lineIdx);
    const targetMeta: DraftLineClarificationMeta =
      targetIdx >= 0
        ? lineClarifications[targetIdx]
        : { lineIndex: lineIdx, status: 'CLARIFY' };

    const spokenPhrase = targetMeta.itemText?.trim();
    let learnedAlias:
      | { entityType: 'ITEM'; entityId: string; alias: string }
      | undefined;

    if (spokenPhrase) {
      await this.ctx.catalogService.addItemAlias(shop.id, item.id, spokenPhrase);
      learnedAlias = { entityType: 'ITEM', entityId: item.id, alias: spokenPhrase };
    }

    const resolvedLine = this.buildResolvedLineForPickedItem(item, targetMeta);
    const updatedLines = [...draft.lines, resolvedLine];

    const remainingClarifications = lineClarifications.filter(
      (c) => c.lineIndex !== lineIdx && c.status !== 'AUTO_MATCH',
    );
    const hasPendingParty = Boolean(
      draft.clarificationMeta?.rawPartyText && !draft.partyId,
    );

    const nextMeta: DraftClarificationMeta = {
      ...(hasPendingParty && draft.clarificationMeta?.rawPartyText
        ? {
            rawPartyText: draft.clarificationMeta.rawPartyText,
            partyCandidateIds: draft.clarificationMeta.partyCandidateIds,
          }
        : {}),
      ...(remainingClarifications.length > 0
        ? { lineClarifications: remainingClarifications }
        : {}),
    };

    const nextStatus: DraftBillStatus =
      hasPendingParty || remainingClarifications.length > 0
        ? 'PENDING_CLARIFICATION'
        : 'READY';

    const updatedDraft = await this.ctx.billingService.updateDraft(shop.id, draftId, {
      lines: updatedLines,
      clarificationMeta: nextMeta,
      status: nextStatus,
    });

    const aliasNote = spokenPhrase
      ? `Saved "${spokenPhrase}" -> ${item.name} in Dukaan Dictionary.`
      : `Added ${item.name}.`;

    await this.sendDraftPrompt(shop, updatedDraft, from, undefined, aliasNote);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'PICK_ITEM',
      draftId,
      ...(learnedAlias ? { learnedAlias } : {}),
    };
  }

  private async handleConfirmDraft(
    shop: ShopRecord,
    from: string,
    draftId: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    try {
      const result = await this.ctx.billingService.confirmDraft(shop.id, draftId, {
        channel: 'WHATSAPP_BOT',
        clientEventId: `wa_confirm_${draftId}`,
      });

      if (!result.invoice) {
        // Every line was a kacha line: stock and udhaar are recorded, but no GST bill exists.
        await this.transport.sendText(
          from,
          'Recorded as a kacha (not on bill) sale. No GST bill was made.',
        );
        return {
          messageId,
          from,
          shopId: shop.id,
          action: result.alreadyFinalized ? 'ALREADY_FINALIZED' : 'CONFIRM_DRAFT',
          draftId,
        };
      }

      if (result.alreadyFinalized) {
        await this.transport.sendText(
          from,
          `Bill already finalized as ${result.invoice.invoiceNumber} (${formatIndianCurrency(result.invoice.grandTotal)}).`,
        );
        return {
          messageId,
          from,
          shopId: shop.id,
          action: 'ALREADY_FINALIZED',
          draftId,
          invoiceId: result.invoice.id,
          invoiceNumber: result.invoice.invoiceNumber,
        };
      }

      const invoice = result.invoice;
      const pdfBuffer = await generateThermalReceiptPdf(shop, invoice);
      const safeFile = `${invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
      const caption = `Pakka Bill ${invoice.invoiceNumber} | ${invoice.partyName} | Total: ${formatIndianCurrency(invoice.grandTotal)} (${invoice.paymentMode})`;

      await this.transport.sendDocument(from, pdfBuffer, safeFile, caption);

      return {
        messageId,
        from,
        shopId: shop.id,
        action: 'CONFIRM_DRAFT',
        draftId,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
      };
    } catch (err) {
      if (err instanceof AppError && err.code === 'DRAFT_NEEDS_VERIFICATION') {
        const checks = Array.isArray(err.details?.['checks'])
          ? (err.details['checks'] as string[])
          : [];
        await this.transport.sendText(
          from,
          [
            'Not billed yet. Please check first:',
            ...checks.map((c) => `• ${c}`),
            'Answer the questions above, or open Kiran → Orders → Edit in Cart to verify.',
          ].join('\n'),
        );
        return { messageId, from, shopId: shop.id, action: 'NEEDS_VERIFICATION', draftId };
      }
      if (err instanceof AppError && err.statusCode === 409) {
        const existingInvoice = err.details?.['invoice'] as
          | { id?: string; invoiceNumber?: string; grandTotal?: number }
          | undefined;
        const existingId =
          existingInvoice?.id ??
          (typeof err.details?.['invoiceId'] === 'string'
            ? err.details['invoiceId']
            : undefined);
        const existingNo = existingInvoice?.invoiceNumber;
        const msgText = existingNo
          ? `Bill already finalized as ${existingNo}${
              existingInvoice?.grandTotal !== undefined
                ? ` (${formatIndianCurrency(existingInvoice.grandTotal)})`
                : ''
            }.`
          : 'This draft was already finalized or cancelled in Kiran.';

        await this.transport.sendText(from, msgText);
        return {
          messageId,
          from,
          shopId: shop.id,
          action: 'ALREADY_FINALIZED',
          draftId,
          ...(existingId ? { invoiceId: existingId } : {}),
          ...(existingNo ? { invoiceNumber: existingNo } : {}),
        };
      }
      throw err;
    }
  }

  private async handleCancelDraft(
    shop: ShopRecord,
    from: string,
    draftId: string,
    messageId?: string,
  ): Promise<WhatsappHandledEvent> {
    try {
      await this.ctx.billingService.deleteDraft(shop.id, draftId);
      await this.transport.sendText(from, 'Draft cancelled.');
    } catch (err) {
      if (err instanceof AppError && (err.statusCode === 404 || err.statusCode === 409)) {
        await this.transport.sendText(from, err.message);
      } else {
        throw err;
      }
    }
    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'CANCEL_DRAFT',
      draftId,
    };
  }

  private async findDraftByBotMessageId(
    shopId: string,
    messageId: string,
  ): Promise<DraftBillRecord | null> {
    const drafts = await this.ctx.billingService.listDrafts(shopId);
    return drafts.find((d) => d.botMessageIds?.includes(messageId)) ?? null;
  }

  /** Remembers the WhatsApp message ids that show a draft, so swipe-replies to them can edit it. */
  private async rememberBotMessageIds(
    shopId: string,
    draftId: string,
    messageIds: string[],
  ): Promise<void> {
    if (messageIds.length === 0) return;
    const latest = await this.ctx.billingService.getDraft(shopId, draftId);
    if (!latest || latest.status === 'FINALIZED') return;
    const merged = [...(latest.botMessageIds ?? []), ...messageIds].slice(
      -MAX_BOT_MESSAGE_IDS_PER_DRAFT,
    );
    await this.ctx.billingService.updateDraft(shopId, draftId, { botMessageIds: merged });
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
    const shopCtx = await this.loadShopContext(shop);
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
    await this.sendDraftSummary(shop, updated, from);

    return {
      messageId: msg.id,
      from,
      shopId: shop.id,
      action: 'DRAFT_UPDATED_FROM_REPLY',
      draftId: draft.id,
    };
  }

  private compactPaymentLabel(mode: DraftBillRecord['paymentMode']): string {
    switch (mode) {
      case 'CASH':
        return 'Cash';
      case 'UPI':
        return 'UPI';
      case 'CREDIT':
        return 'Udhaar';
      case 'MIXED':
        return 'Mixed';
      default:
        return String(mode);
    }
  }

  private lineAmount(l: InvoiceLineInput): number {
    return l.overrideLineTotal ?? round2(l.qty * l.rate);
  }

  /**
   * Compact draft message: header with the draft reference, up to 6 item lines, and the total.
   * Buttons: Make bill (confirm), Change (swipe-reply hint), Cancel.
   * Returns the WhatsApp message id(s) and stores them on the draft.
   */
  private async sendDraftSummary(
    shop: ShopRecord,
    draft: DraftBillRecord,
    to: string,
    estimatedTotalOverride?: number,
    prefixNote?: string,
  ): Promise<string[]> {
    const MAX_ITEM_LINES = 6;
    const refLabel = formatDraftShortRef(draft.shortRef);
    const partyLabel = draft.partyName ?? 'Walk-in';
    const paymentLabel = this.compactPaymentLabel(draft.paymentMode);

    const total =
      draft.kachaBillResult?.instantGrandTotal ??
      estimatedTotalOverride ??
      round2(draft.lines.reduce((sum, l) => sum + this.lineAmount(l), 0));

    const bodyLines: string[] = [];
    if (prefixNote) bodyLines.push(prefixNote);
    bodyLines.push(
      `${refLabel ? `Draft ${refLabel}` : 'Draft'} · ${partyLabel} · ${paymentLabel}`,
    );
    if (draft.lines.length === 0) {
      bodyLines.push('No items yet. Swipe-reply with a voice note or text to add items.');
    }
    for (const l of draft.lines.slice(0, MAX_ITEM_LINES)) {
      bodyLines.push(
        `${l.itemName} ${l.qty} ${l.unit} · ${compactRupees(this.lineAmount(l))}`,
      );
    }
    if (draft.lines.length > MAX_ITEM_LINES) {
      bodyLines.push(`+${draft.lines.length - MAX_ITEM_LINES} more`);
    }
    bodyLines.push(`Total ${compactRupees(total)}`);

    const buttons: WhatsappButton[] = [];
    if (draft.lines.length > 0) {
      buttons.push({ id: `confirm:${draft.id}`, title: 'Make bill' });
    }
    buttons.push({ id: `change:${draft.id}`, title: 'Change' });
    buttons.push({ id: `cancel:${draft.id}`, title: 'Cancel' });

    const res = await this.transport.sendInteractiveButtons(
      to,
      bodyLines.join('\n'),
      buttons,
      shop.name,
    );
    const ids = res.messageId ? [res.messageId] : [];
    await this.rememberBotMessageIds(shop.id, draft.id, ids);
    return ids;
  }

  /**
   * Sends the next interactive step for a draft:
   * 1. Party disambiguation buttons (if ambiguous spoken party)
   * 2. Item disambiguation buttons (if ambiguous spoken item or kacha line with hints)
   * 3. Compact draft summary with Make bill / Change / Cancel buttons
   * Message ids of every prompt are stored on the draft (`botMessageIds`).
   */
  private async sendDraftPrompt(
    shop: ShopRecord,
    draft: DraftBillRecord,
    to: string,
    estimatedTotalOverride?: number,
    prefixNote?: string,
  ): Promise<void> {
    const headerParts: string[] = [];
    if (prefixNote) headerParts.push(prefixNote);
    if (draft.kachaBillResult) {
      headerParts.push(
        `Kacha Bill Instant Total: ${formatIndianCurrency(draft.kachaBillResult.instantGrandTotal)} (${draft.kachaBillResult.lineCount} lines, ${draft.kachaBillResult.resolvedCount} matched, ${draft.kachaBillResult.priceOnlyCount} price-only)`,
      );
    } else {
      headerParts.push(
        `${draft.voucherType === 'PURCHASE' ? 'Purchase' : 'Sales'} Draft (${draft.paymentMode})`,
      );
    }
    if (draft.partyName) {
      headerParts.push(`Party: ${draft.partyName}`);
    }
    if (draft.lines.length > 0) {
      headerParts.push(
        draft.lines
          .map((l, idx) => {
            const amt = this.lineAmount(l);
            return `${idx + 1}. ${l.itemName} (${l.qty} ${l.unit}) - ${formatIndianCurrency(amt)}`;
          })
          .join('\n'),
      );
    }
    const computedTotal =
      draft.kachaBillResult?.instantGrandTotal ??
      estimatedTotalOverride ??
      round2(draft.lines.reduce((sum, l) => sum + this.lineAmount(l), 0));
    headerParts.push(`Est. Total: ${formatIndianCurrency(computedTotal)}`);

    // Priority 1: Clarify Party via interactive buttons/list
    const partyCandidateIds = draft.clarificationMeta?.partyCandidateIds ?? [];
    if (!draft.partyId && draft.clarificationMeta?.rawPartyText && partyCandidateIds.length > 0) {
      const allParties = await this.ctx.repo.listParties(shop.id);
      const partyById = new Map(allParties.map((p) => [p.id, p]));
      const candidates = partyCandidateIds
        .map((id) => partyById.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));

      if (candidates.length > 0) {
        const promptBody = `${headerParts.join('\n')}\n\nWhich customer did you mean by "${draft.clarificationMeta.rawPartyText}"?`;
        const res =
          candidates.length <= 3
            ? await this.transport.sendInteractiveButtons(
                to,
                promptBody,
                candidates.map((c) => ({
                  id: `pick_party:${draft.id}:${c.id}`,
                  title: c.name,
                })),
                'Tap to select & save alias',
              )
            : await this.transport.sendInteractiveList(
                to,
                promptBody,
                'Select Party',
                candidates.map((c) => ({
                  id: `pick_party:${draft.id}:${c.id}`,
                  title: c.name,
                  ...(c.phone ? { description: c.phone } : {}),
                })),
                'Tap to select & save alias',
              );
        await this.rememberBotMessageIds(shop.id, draft.id, res.messageId ? [res.messageId] : []);
        return;
      }
    }

    // Priority 2: Clarify first pending item with candidates
    const pendingLine = (draft.clarificationMeta?.lineClarifications ?? []).find(
      (c) =>
        c.status !== 'AUTO_MATCH' &&
        c.candidateItemIds &&
        c.candidateItemIds.length > 0,
    );
    if (pendingLine && pendingLine.candidateItemIds) {
      const allItems = await this.ctx.repo.listStockItems(shop.id);
      const itemById = new Map(allItems.map((it) => [it.id, it]));
      const candidates = pendingLine.candidateItemIds
        .map((id) => itemById.get(id))
        .filter((it): it is NonNullable<typeof it> => Boolean(it));

      if (candidates.length > 0) {
        const refLabel =
          pendingLine.itemText ??
          (pendingLine.spokenAmount ? `Rs.${pendingLine.spokenAmount} line` : `Line ${pendingLine.lineIndex + 1}`);
        const promptBody = `${headerParts.join('\n')}\n\nSelect item for "${refLabel}":`;
        const res =
          candidates.length <= 3
            ? await this.transport.sendInteractiveButtons(
                to,
                promptBody,
                candidates.map((it) => ({
                  id: `pick_item:${draft.id}:${pendingLine.lineIndex}:${it.id}`,
                  title: it.name,
                })),
                'Tap to select & save alias',
              )
            : await this.transport.sendInteractiveList(
                to,
                promptBody,
                'Select Item',
                candidates.map((it) => ({
                  id: `pick_item:${draft.id}:${pendingLine.lineIndex}:${it.id}`,
                  title: it.name,
                  description: `${formatIndianCurrency(it.sellingPrice)} / ${it.baseUnit}`,
                })),
                'Tap to select & save alias',
              );
        await this.rememberBotMessageIds(shop.id, draft.id, res.messageId ? [res.messageId] : []);
        return;
      }
    }

    // Priority 3: Compact draft summary with Make bill / Change / Cancel
    await this.sendDraftSummary(shop, draft, to, estimatedTotalOverride, prefixNote);
  }
}
