import type {
  FinalizedInvoice,
  InvoiceLineInput,
  KachaBillResult,
  MergeRecord,
  PaymentMode,
  ReceiptPaymentMode,
  ReceiptVoucher,
  Shop,
  StockItem,
  TallySyncEvent,
} from '@kirana/shared';
import type {
  CreateItemPayload,
  CreatePartyPayload,
  DeviceRole,
  KnowledgeItemSummary,
  MobileDraft,
  PartyWithLive,
  StockItemWithLive,
  UpdateShopSettingsPayload,
} from '../types';

/** Batch fields sent with a photo or voice capture (kacha to pakka sitting). */
export interface BatchParseOptions {
  batchId?: string;
  /** ISO time the photo was taken or the recording started. */
  capturedAt?: string;
}

function batchParseFields(opts?: BatchParseOptions): BatchParseOptions {
  return {
    ...(opts?.batchId ? { batchId: opts.batchId } : {}),
    ...(opts?.capturedAt ? { capturedAt: opts.capturedAt } : {}),
  };
}

export class KiranApiError extends Error {
  readonly statusCode: number;
  readonly isNetworkError: boolean;
  readonly code?: string;
  /** The server's `details` object for the error, e.g. `{ reason }` for DRAFT_MERGE_REFUSED. */
  readonly details?: Record<string, unknown>;
  /** The server's request id (matches its x-request-id header), for support. */
  readonly requestId?: string;

  constructor(
    message: string,
    options: {
      statusCode?: number;
      isNetworkError?: boolean;
      code?: string;
      details?: Record<string, unknown>;
      requestId?: string;
    } = {},
  ) {
    super(message);
    this.name = 'KiranApiError';
    this.statusCode = options.statusCode ?? 0;
    this.isNetworkError = options.isNetworkError ?? false;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

export interface RequestOtpResponse {
  ok: boolean;
  phone: string;
  expiresAt?: string;
  devOtp?: string;
}

export interface VerifyOtpResponse {
  token: string;
  role: DeviceRole;
  shopId: string;
  deviceId: string;
  user: { id: string; phone: string; name?: string };
  shop: Shop;
}

export interface CounterSyncInvoicePayload {
  clientEventId: string;
  voucherType: 'SALES' | 'PURCHASE';
  invoiceDate: string;
  invoiceNumber?: string;
  partyId?: string;
  partyName?: string;
  partyGstin?: string;
  partyStateCode?: string;
  paymentMode: PaymentMode;
  /** GST lines (empty when the whole bill is kacha). */
  lines: InvoiceLineInput[];
  /** Kacha lines: stock and udhaar only, no GST invoice or Tally outbox row. */
  kachaLines?: InvoiceLineInput[];
  narration?: string;
  voiceLogIds?: string[];
  draftId?: string;
}

export interface CounterSyncBatchResponse {
  syncedCount: number;
  duplicateCount: number;
  results: Array<{
    clientEventId: string;
    status: 'CREATED' | 'DUPLICATE' | 'FAILED';
    /** Absent when the bill had no GST lines. */
    invoice?: FinalizedInvoice;
    /** FAILED only. */
    error?: string;
    message?: string;
  }>;
}

export interface TallyImportResponse {
  itemsCreated: number;
  itemsUpdated: number;
  partiesCreated: number;
  partiesUpdated: number;
  warnings: string[];
}

export interface ParseAiResponse {
  draft?: MobileDraft;
  kachaBillResult?: KachaBillResult;
  transcript?: string;
  /** Voice-log record id for this recording (null when the server does not log). */
  voiceLogId?: string;
  /** Voice only: every heard line with how it changes the bill (ADD / SET / REMOVE). */
  voiceLines?: VoiceLineResult[];
  /** Voice only: heard words no line used ("Not understood"). Read from `parsed` or the top level. */
  unreadText?: string[];
  /**
   * Voice only: customers the speaker may mean (max 2), when the server did not auto-set one.
   * Suggestions only: the customer is never set from these without the shopkeeper's tap.
   */
  partySuggestions?: Array<{ partyId: string; partyName: string }>;
  /** Voice only: raw spoken customer name when not auto-matched (useful for 1-tap customer add). */
  partyRawText?: string;
  /** Voice only: the customer's name as heard, also when no party matched (for "+ New customer"). */
  partySpokenName?: string;
  /** Payment mode recognized from the utterance / draft. */
  paymentMode?: PaymentMode;
}

export type VoiceLineAction = 'ADD' | 'SET' | 'REMOVE';

export interface VoiceLineResult {
  action: VoiceLineAction;
  /** Item the line applies to (catalog id or provisional `new_...` id). */
  targetItemId?: string;
  itemText?: string;
  rawText?: string;
  isNewItem: boolean;
  /** The server picked the closest match for an unclear name. */
  guessed: boolean;
  line?: InvoiceLineInput;
  /** Why the server flagged this line (shown with the Check badge). */
  reason?: string;
  /** Advisory usual rate (in rupees) from knowledge recommendations. */
  suggestedRate?: number;
  recommendationSource?: 'SHOP' | 'GLOBAL';
  recommendationReason?: string;
}

/** Cart summary sent with a recording so the speaker can refer back to earlier items. */
export interface VoiceCartContextLine {
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
}

export interface KiranApiClientConfig {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type RawRecord = Record<string, unknown>;

function normalizeStockItem(raw: RawRecord): StockItemWithLive {
  const openingStock = Number(raw.openingStock ?? 0);
  const liveStock =
    raw.currentStock !== undefined
      ? Number(raw.currentStock)
      : raw.liveStock !== undefined
        ? Number(raw.liveStock)
        : openingStock;
  return {
    ...(raw as unknown as StockItem),
    aliases: Array.isArray(raw.aliases) ? (raw.aliases as string[]) : [],
    openingStock,
    liveStock,
  };
}

function normalizeParty(raw: RawRecord): PartyWithLive {
  const openingBalance = Number(raw.openingBalance ?? 0);
  const liveBalance =
    raw.currentBalance !== undefined
      ? Number(raw.currentBalance)
      : raw.liveBalance !== undefined
        ? Number(raw.liveBalance)
        : openingBalance;
  return {
    ...(raw as unknown as PartyWithLive),
    aliases: Array.isArray(raw.aliases) ? (raw.aliases as string[]) : [],
    openingBalance,
    liveBalance,
  };
}

function normalizeDraft(raw: RawRecord): MobileDraft {
  const clarificationMeta = raw.clarificationMeta as
    | {
        rawPartyText?: string;
        partyCandidateIds?: string[];
        lineClarifications?: Array<{
          lineIndex: number;
          rawText?: string;
          itemText?: string;
          candidateItemIds?: string[];
        }>;
      }
    | undefined;

  const base = raw as unknown as MobileDraft;
  return {
    ...base,
    lines: Array.isArray(base.lines) ? base.lines : [],
    ...(clarificationMeta?.rawPartyText
      ? { partyClarificationQuery: clarificationMeta.rawPartyText }
      : {}),
    ...(clarificationMeta?.partyCandidateIds?.length
      ? { partyCandidateIds: clarificationMeta.partyCandidateIds }
      : {}),
    ...(clarificationMeta?.lineClarifications?.length
      ? {
          lineClarifications: clarificationMeta.lineClarifications
            .filter((lc) => lc.candidateItemIds && lc.candidateItemIds.length > 0)
            .map((lc) => ({
              lineIndex: lc.lineIndex,
              spokenText: lc.itemText ?? lc.rawText ?? '',
              candidateItemIds: lc.candidateItemIds ?? [],
            })),
        }
      : {}),
  };
}

function unwrapArray<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object' && Array.isArray((data as RawRecord)[key])) {
    return (data as RawRecord)[key] as T[];
  }
  return [];
}

/** Timeout for voice parsing (other requests use the client's 12 s default). */
export const VOICE_TIMEOUT_MS = 30000;
/** A photo is a few MB to upload and then has to be read. */
export const IMAGE_TIMEOUT_MS = 60000;

export class KiranApiClient {
  private baseUrl: string;
  private token?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: KiranApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.token = config.token;
    this.timeoutMs = config.timeoutMs ?? 12000;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  setAuthToken(token?: string): void {
    this.token = token;
  }

  setBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getPdfUrl(shopId: string, invoiceId: string, format: 'thermal' | 'a4'): string {
    return `${this.baseUrl}/api/shops/${encodeURIComponent(shopId)}/invoices/${encodeURIComponent(invoiceId)}/pdf?format=${format}`;
  }

  getKachaPdfUrl(shopId: string, draftId: string): string {
    return `${this.baseUrl}/api/shops/${encodeURIComponent(shopId)}/drafts/${encodeURIComponent(draftId)}/kacha-pdf`;
  }

  getAuthHeaders(): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs: number = this.timeoutMs,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...this.getAuthHeaders(),
      };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: unknown = undefined;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }

      if (!res.ok) {
        const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as RawRecord;
        const message =
          typeof errObj.message === 'string'
            ? errObj.message
            : typeof errObj.error === 'string'
              ? errObj.error
              : `HTTP ${res.status}`;
        throw new KiranApiError(message, {
          statusCode: res.status,
          code: typeof errObj.code === 'string' ? errObj.code : undefined,
          details:
            errObj.details && typeof errObj.details === 'object'
              ? (errObj.details as Record<string, unknown>)
              : undefined,
          requestId: typeof errObj.requestId === 'string' ? errObj.requestId : undefined,
        });
      }

      return parsed as T;
    } catch (err) {
      if (err instanceof KiranApiError) throw err;
      throw new KiranApiError(
        err instanceof Error ? err.message : 'Network request failed',
        { isNetworkError: true },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async requestText(
    method: string,
    path: string,
    body?: string,
    contentType?: string,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        ...this.getAuthHeaders(),
      };
      if (contentType) {
        headers['Content-Type'] = contentType;
      }

      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw new KiranApiError(text || `HTTP ${res.status}`, {
          statusCode: res.status,
        });
      }
      return text;
    } catch (err) {
      if (err instanceof KiranApiError) throw err;
      throw new KiranApiError(
        err instanceof Error ? err.message : 'Network request failed',
        { isNetworkError: true },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  // --- Auth ---
  async requestOtp(phone: string): Promise<RequestOtpResponse> {
    return this.requestJson<RequestOtpResponse>('POST', '/api/auth/request-otp', { phone });
  }

  async verifyOtp(params: {
    phone: string;
    otp: string;
    role: DeviceRole;
    deviceId: string;
    deviceName?: string;
  }): Promise<VerifyOtpResponse> {
    return this.requestJson<VerifyOtpResponse>('POST', '/api/auth/verify-otp', params);
  }

  // --- Shop ---
  async getShop(shopId: string): Promise<Shop> {
    const res = await this.requestJson<Shop | { shop: Shop }>('GET', `/api/shops/${shopId}`);
    return 'shop' in res ? res.shop : res;
  }

  async updateShop(shopId: string, patch: UpdateShopSettingsPayload): Promise<Shop> {
    const res = await this.requestJson<Shop | { shop: Shop }>(
      'PATCH',
      `/api/shops/${shopId}`,
      patch,
    );
    return 'shop' in res ? res.shop : res;
  }

  // --- Inventory Items ---
  async listItems(shopId: string, search?: string): Promise<StockItemWithLive[]> {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/items${qs}`);
    return unwrapArray<RawRecord>(data, 'items').map(normalizeStockItem);
  }

  async createItem(shopId: string, payload: CreateItemPayload): Promise<StockItemWithLive> {
    const data = await this.requestJson<RawRecord>('POST', `/api/shops/${shopId}/items`, payload);
    const raw = (data.item as RawRecord | undefined) ?? data;
    return normalizeStockItem(raw);
  }

  async updateItem(
    shopId: string,
    itemId: string,
    patch: Partial<CreateItemPayload>,
  ): Promise<StockItemWithLive> {
    const data = await this.requestJson<RawRecord>(
      'PATCH',
      `/api/shops/${shopId}/items/${itemId}`,
      patch,
    );
    const raw = (data.item as RawRecord | undefined) ?? data;
    return normalizeStockItem(raw);
  }

  async addItemAlias(
    shopId: string,
    itemId: string,
    alias: string,
    // 'VERIFY' marks a word taught by verifying a voice line; the server records it as a knowledge change.
    source?: 'VERIFY',
  ): Promise<StockItemWithLive> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/items/${itemId}/aliases`,
      source ? { alias, source } : { alias },
    );
    const raw = (data.item as RawRecord | undefined) ?? data;
    return normalizeStockItem(raw);
  }

  async mergeItems(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: StockItemWithLive; mergeRecord: MergeRecord }> {
    const data = await this.requestJson<{ merged: RawRecord; mergeRecord: MergeRecord }>(
      'POST',
      `/api/shops/${shopId}/items/merge`,
      { primaryId, duplicateId, reason },
    );
    return {
      merged: normalizeStockItem(data.merged),
      mergeRecord: data.mergeRecord,
    };
  }

  // --- Parties ---
  async listParties(shopId: string, search?: string): Promise<PartyWithLive[]> {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/parties${qs}`);
    return unwrapArray<RawRecord>(data, 'parties').map(normalizeParty);
  }

  async createParty(shopId: string, payload: CreatePartyPayload): Promise<PartyWithLive> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/parties`,
      payload,
    );
    const raw = (data.party as RawRecord | undefined) ?? data;
    return normalizeParty(raw);
  }

  async addPartyAlias(
    shopId: string,
    partyId: string,
    alias: string,
  ): Promise<PartyWithLive> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/parties/${partyId}/aliases`,
      { alias },
    );
    const raw = (data.party as RawRecord | undefined) ?? data;
    return normalizeParty(raw);
  }

  async mergeParties(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: PartyWithLive; mergeRecord: MergeRecord }> {
    const data = await this.requestJson<{ merged: RawRecord; mergeRecord: MergeRecord }>(
      'POST',
      `/api/shops/${shopId}/parties/merge`,
      { primaryId, duplicateId, reason },
    );
    return {
      merged: normalizeParty(data.merged),
      mergeRecord: data.mergeRecord,
    };
  }

  /** Logs the owner's "Not the same" for two customers (correction log). */
  async markPartiesNotDuplicate(shopId: string, partyIdA: string, partyIdB: string): Promise<void> {
    await this.requestJson<{ ok: boolean }>(
      'POST',
      `/api/shops/${shopId}/parties/not-duplicate`,
      { partyIdA, partyIdB },
    );
  }

  // --- Counter Sync, Invoices & Receipts ---
  async syncCounterInvoices(
    shopId: string,
    invoices: CounterSyncInvoicePayload[],
  ): Promise<CounterSyncBatchResponse> {
    return this.requestJson<CounterSyncBatchResponse>(
      'POST',
      `/api/shops/${shopId}/sync/counter`,
      { invoices },
    );
  }

  async listInvoices(shopId: string): Promise<FinalizedInvoice[]> {
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/invoices`);
    return unwrapArray<FinalizedInvoice>(data, 'invoices');
  }

  async listReceipts(shopId: string): Promise<ReceiptVoucher[]> {
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/receipts`);
    return unwrapArray<ReceiptVoucher>(data, 'receipts');
  }

  async createReceipt(
    shopId: string,
    payload: {
      clientEventId: string;
      voucherDate: string;
      voucherType: 'RECEIPT' | 'PAYMENT';
      partyId: string;
      partyName?: string;
      amount: number;
      paymentMode: ReceiptPaymentMode;
      narration?: string;
    },
  ): Promise<{ receipt: ReceiptVoucher; duplicate?: boolean }> {
    const data = await this.requestJson<
      { receipt: ReceiptVoucher; duplicate?: boolean } | ReceiptVoucher
    >('POST', `/api/shops/${shopId}/receipts`, payload);
    return 'receipt' in data ? data : { receipt: data };
  }

  // --- Drafts ---
  async listDrafts(shopId: string): Promise<MobileDraft[]> {
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/drafts`);
    return unwrapArray<RawRecord>(data, 'drafts').map(normalizeDraft);
  }

  async createDraft(
    shopId: string,
    payload: {
      id?: string;
      channel: 'COUNTER_APP' | 'WHATSAPP_BOT';
      voucherType?: 'SALES' | 'PURCHASE';
      invoiceDate?: string;
      partyId?: string;
      partyName?: string;
      paymentMode?: PaymentMode;
      lines: InvoiceLineInput[];
      narration?: string;
      status?: MobileDraft['status'];
      documentKind?: 'PAKKA' | 'KACHA_SLIP';
      deductStockOnKacha?: boolean;
    },
  ): Promise<MobileDraft> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/drafts`,
      payload,
    );
    const raw = (data.draft as RawRecord | undefined) ?? data;
    return normalizeDraft(raw);
  }

  async updateDraft(
    shopId: string,
    draftId: string,
    patch: Partial<MobileDraft>,
  ): Promise<MobileDraft> {
    const data = await this.requestJson<RawRecord>(
      'PATCH',
      `/api/shops/${shopId}/drafts/${draftId}`,
      patch,
    );
    const raw = (data.draft as RawRecord | undefined) ?? data;
    return normalizeDraft(raw);
  }

  async deleteDraft(shopId: string, draftId: string): Promise<void> {
    await this.requestJson<unknown>('DELETE', `/api/shops/${shopId}/drafts/${draftId}`);
  }

  /**
   * Merges 2-10 open bills of one customer into a new draft. The phone picks `mergedDraftId`
   * (`merge_<a>_<b>`) so a retry after a dropped connection returns the same draft.
   */
  async mergeDrafts(shopId: string, mergedDraftId: string, draftIds: string[]): Promise<MobileDraft> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/drafts/merge`,
      { mergedDraftId, draftIds },
    );
    const raw = (data.draft as RawRecord | undefined) ?? data;
    return normalizeDraft(raw);
  }

  /** Owner approves a draft line's GST rate (line index into the draft's lines). */
  async approveDraftLineGst(
    shopId: string,
    draftId: string,
    lineIndex: number,
    gstSlab: number,
  ): Promise<MobileDraft> {
    const data = await this.requestJson<{ draft: RawRecord }>(
      'POST',
      `/api/shops/${shopId}/drafts/${draftId}/lines/${lineIndex}/approve-gst`,
      { gstSlab },
    );
    return normalizeDraft(data.draft);
  }

  async confirmDraft(
    shopId: string,
    draftId: string,
    options?: {
      paymentMode?: PaymentMode;
      partyId?: string;
      clientEventId?: string;
    },
  ): Promise<{ invoice?: FinalizedInvoice; draft: MobileDraft; alreadyFinalized?: boolean }> {
    // `invoice` is absent when every line of the draft was kacha (no GST invoice number).
    const data = await this.requestJson<{
      invoice?: FinalizedInvoice;
      draft: RawRecord;
      alreadyFinalized?: boolean;
    }>('POST', `/api/shops/${shopId}/drafts/${draftId}/confirm`, options ?? {});
    return {
      invoice: data.invoice,
      draft: normalizeDraft(data.draft),
      alreadyFinalized: data.alreadyFinalized,
    };
  }

  // --- AI Voice & Image Parsing ---
  /** Voice waits longer than other requests: the server may retry Gemini once (spec 4.5). */
  async parseVoice(
    shopId: string,
    payload: {
      text?: string;
      audioBase64?: string;
      mimeType?: string;
      currentCart?: VoiceCartContextLine[];
    },
    options: BatchParseOptions & { timeoutMs?: number; asDraft?: boolean } = {},
  ): Promise<ParseAiResponse> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/ai/parse-voice`,
      { ...payload, ...batchParseFields(options), ...(options.asDraft ? { asDraft: true } : {}) },
      options.timeoutMs ?? VOICE_TIMEOUT_MS,
    );
    const voiceLines = normalizeVoiceLines(data);
    const partySuggestions = voicePartySuggestions(data);
    const partyRawText = voicePartyRawText(data);
    const partySpokenName = voicePartySpokenName(data);
    const paymentMode = voicePaymentMode(data);
    const unreadText = voiceUnreadText(data);
    return {
      ...(data.draft ? { draft: normalizeDraft(data.draft as RawRecord) } : {}),
      ...(voiceTranscript(data) !== undefined ? { transcript: voiceTranscript(data) } : {}),
      ...(typeof data.voiceLogId === 'string' ? { voiceLogId: data.voiceLogId } : {}),
      ...(voiceLines ? { voiceLines } : {}),
      ...(unreadText.length > 0 ? { unreadText } : {}),
      ...(partySuggestions ? { partySuggestions } : {}),
      ...(partyRawText ? { partyRawText } : {}),
      ...(partySpokenName ? { partySpokenName } : {}),
      ...(paymentMode ? { paymentMode } : {}),
    };
  }

  async parseImage(
    shopId: string,
    payload: {
      imageBase64?: string;
      mimeType?: string;
      mode?: 'KACHA_BILL' | 'PURCHASE' | 'ORDER';
      fallbackText?: string;
      caption?: string;
    },
    opts?: BatchParseOptions,
  ): Promise<ParseAiResponse> {
    const data = await this.requestJson<RawRecord>(
      'POST',
      `/api/shops/${shopId}/ai/parse-image`,
      { ...payload, ...batchParseFields(opts) },
      IMAGE_TIMEOUT_MS,
    );
    return {
      ...(data.draft ? { draft: normalizeDraft(data.draft as RawRecord) } : {}),
      ...(data.kachaBillResult
        ? { kachaBillResult: data.kachaBillResult as KachaBillResult }
        : {}),
    };
  }

  // --- Tally XML Bridge ---
  async importTallyMasters(shopId: string, xml: string): Promise<TallyImportResponse> {
    return this.requestJson<TallyImportResponse>(
      'POST',
      `/api/shops/${shopId}/tally/import-masters`,
      { xml },
    );
  }

  async exportTallyMasters(shopId: string): Promise<string> {
    return this.requestText('GET', `/api/shops/${shopId}/tally/export-masters`);
  }

  async exportTallyVouchers(shopId: string): Promise<string> {
    return this.requestText('GET', `/api/shops/${shopId}/tally/export-vouchers`);
  }

  async listTallyOutbox(shopId: string): Promise<TallySyncEvent[]> {
    const data = await this.requestJson<unknown>('GET', `/api/shops/${shopId}/tally/outbox`);
    return unwrapArray<TallySyncEvent>(data, 'events');
  }

  async getTallyPreflight(shopId: string): Promise<{
    ready: boolean;
    pendingGstItems: StockItem[];
    pendingOutboxCount: number;
  }> {
    return this.requestJson('GET', `/api/shops/${shopId}/tally/preflight`);
  }

  // --- Knowledge Recommendations ---
  async getKnowledgeItems(shopId: string): Promise<KnowledgeItemSummary[]> {
    const data = await this.requestJson<{ items?: KnowledgeItemSummary[] }>(
      'GET',
      `/api/shops/${shopId}/knowledge/items`,
    );
    return data.items ?? [];
  }
}

/** Heard words no line used. Only non-empty strings count; anything else is ignored. */
function voiceUnreadText(data: RawRecord): string[] {
  const parsed = data.parsed as RawRecord | undefined;
  const raw = Array.isArray(parsed?.unreadText)
    ? parsed.unreadText
    : Array.isArray(data.unreadText)
      ? data.unreadText
      : [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/** parse-voice returns `{ parsed: { transcript }, draft }`; older builds put `transcript` at the top. */
function voiceTranscript(data: RawRecord): string | undefined {
  if (typeof data.transcript === 'string') return data.transcript;
  const parsed = data.parsed as RawRecord | undefined;
  return parsed && typeof parsed.transcript === 'string' ? parsed.transcript : undefined;
}

function voicePartyRawText(data: RawRecord): string | undefined {
  const parsed = data.parsed as RawRecord | undefined;
  const party = parsed?.party as RawRecord | null | undefined;
  if (!party || party.decision === 'AUTO_MATCH') return undefined;
  if (typeof party.rawText !== 'string') return undefined;
  const trimmed = party.rawText.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * The customer's name as the speaker said it. Sent even when no party matched; the store only
 * offers it as a "+ New customer" chip when no customer was set and no candidates were suggested.
 */
export function voicePartySpokenName(data: RawRecord): string | undefined {
  const parsed = data.parsed as RawRecord | undefined;
  const party = parsed?.party as RawRecord | null | undefined;
  if (!party || typeof party.spokenName !== 'string') return undefined;
  const trimmed = party.spokenName.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function voicePaymentMode(data: RawRecord): PaymentMode | undefined {
  const parsed = data.parsed as RawRecord | undefined;
  const draft = data.draft as RawRecord | undefined;
  const mode = parsed?.paymentMode ?? draft?.paymentMode;
  if (mode === 'CASH' || mode === 'UPI' || mode === 'CREDIT' || mode === 'MIXED') {
    return mode;
  }
  return undefined;
}

/**
 * Customers the server suggests (not auto-set). Present only when the server's party decision is
 * not AUTO_MATCH; an auto-matched customer arrives as the draft's partyId instead.
 */
export function voicePartySuggestions(
  data: RawRecord,
): Array<{ partyId: string; partyName: string }> | undefined {
  const parsed = data.parsed as RawRecord | undefined;
  const party = parsed?.party as RawRecord | null | undefined;
  if (!party || party.decision === 'AUTO_MATCH' || !Array.isArray(party.candidates)) return undefined;
  const suggestions = party.candidates.flatMap((raw) => {
    const r = raw as RawRecord;
    return typeof r.partyId === 'string' && typeof r.partyName === 'string'
      ? [{ partyId: r.partyId, partyName: r.partyName }]
      : [];
  });
  const top = suggestions.slice(0, 2);
  return top.length > 0 ? top : undefined;
}

export function normalizeVoiceLines(data: RawRecord): VoiceLineResult[] | undefined {
  const parsed = data.parsed as RawRecord | undefined;
  const lines = parsed?.lines;
  if (!Array.isArray(lines)) return undefined;
  return lines.map((raw) => {
    const r = raw as RawRecord;
    const action = r.action === 'SET' || r.action === 'REMOVE' ? r.action : 'ADD';
    const line = r.draftLine as InvoiceLineInput | undefined;
    const suggestedRate =
      typeof r.suggestedRate === 'number' && Number.isFinite(r.suggestedRate) && r.suggestedRate > 0
        ? r.suggestedRate
        : undefined;
    const recommendationSource =
      r.recommendationSource === 'SHOP' || r.recommendationSource === 'GLOBAL'
        ? r.recommendationSource
        : undefined;
    const recommendationReason =
      typeof r.recommendationReason === 'string' && r.recommendationReason.trim().length > 0
        ? r.recommendationReason
        : undefined;
    return {
      action,
      ...(typeof r.targetItemId === 'string' ? { targetItemId: r.targetItemId } : {}),
      ...(typeof r.itemText === 'string' ? { itemText: r.itemText } : {}),
      ...(typeof r.rawText === 'string' ? { rawText: r.rawText } : {}),
      isNewItem: r.isNewItem === true,
      guessed: r.status === 'CLARIFY' && Boolean(line),
      ...(line ? { line } : {}),
      ...(typeof r.reason === 'string' && r.reason.trim().length > 0 ? { reason: r.reason.trim() } : {}),
      ...(suggestedRate !== undefined ? { suggestedRate } : {}),
      ...(recommendationSource ? { recommendationSource } : {}),
      ...(recommendationReason ? { recommendationReason } : {}),
    };
  });
}
