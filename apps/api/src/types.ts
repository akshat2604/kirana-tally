import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type {
  DocumentKind,
  DraftBill,
  DraftBillStatus,
  FinalizedInvoice,
  InvoiceChannel,
  InvoiceLineInput,
  InvoiceVoucherType,
  KachaBillResult,
  MergeRecord,
  Party,
  PartyRole,
  PaymentMode,
  ReceiptPaymentMode,
  ReceiptVoucher,
  ReceiptVoucherType,
  Shop,
  StockItem,
  TallyCashMode,
  TallySyncEntityType,
  TallySyncEvent,
  TallySyncStatus,
} from '@kirana/shared';
import type { AppConfig } from './config.js';
import type { KiranRepository } from './db/repository.js';
import type { AdminStore } from './db/adminStore.js';
import type { VoiceLogStoreWithAudio } from './services/voiceLogStore.js';
import type { CorrectionLogStore } from './services/correctionLog.js';

// ---------------------------------------------------------------------------
// Auth & Device Models
// ---------------------------------------------------------------------------

export type UserRole = 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF';

export interface AuthTokenPayload {
  userId: string;
  phone: string;
  deviceId: string;
  role: UserRole;
  shopId: string;
  iat: number;
  exp: number;
}

export interface AuthUser {
  userId: string;
  phone: string;
  name?: string;
  deviceId: string;
  role: UserRole;
  shopId: string;
}

export interface UserRecord {
  id: string;
  phone: string;
  name?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserShopRecord {
  userId: string;
  shopId: string;
  role: UserRole;
  createdAt: string;
}

export interface DeviceRecord {
  id: string;
  shopId: string;
  userId: string;
  deviceId: string;
  deviceName?: string;
  role: UserRole;
  isActive: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface OtpCodeRecord {
  id: string;
  phone: string;
  code: string;
  expiresAt: string;
  consumedAt?: string;
  createdAt: string;
  /** Wrong guesses so far (0 when absent, e.g. rows written before the column existed). */
  failedAttempts?: number;
}

// ---------------------------------------------------------------------------
// Extended Domain Records (API / Persistence Layer)
// ---------------------------------------------------------------------------

export interface ShopRecord extends Shop {
  /** Authorized phone numbers allowed to interact via Meta WhatsApp Cloud API bot. */
  authorizedWhatsappPhones: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StockItemWithBalance extends StockItem {
  /** Computed live stock in base units (`openingStock + sum(stock_ledger_entries.qtyDelta)`). */
  currentStock: number;
}

export interface PartyWithBalance extends Party {
  /** Computed live balance (`openingBalance + sum(party_ledger_entries.amountDelta)`): +Dr receivable, -Cr payable. */
  currentBalance: number;
}

export interface DraftLineClarificationMeta {
  lineIndex: number;
  rawText?: string;
  itemText?: string;
  spokenAmount?: number;
  qty?: number;
  unit?: string;
  candidateItemIds?: string[];
  status: 'AUTO_MATCH' | 'CLARIFY' | 'UNKNOWN' | 'PRICE_ONLY';
  reason?: string;
}

export interface DraftClarificationMeta {
  rawPartyText?: string;
  partyCandidateIds?: string[];
  lineClarifications?: DraftLineClarificationMeta[];
}

export interface DraftBillRecord extends DraftBill {
  /** Present when draft originated from a Kacha Bill photo / rough slip. */
  kachaBillResult?: KachaBillResult;
  /** Tracks pending/resolved voice or WhatsApp clarification metadata for alias learning. */
  clarificationMeta?: DraftClarificationMeta;
  /** Origin WhatsApp phone number if created from WhatsApp Bot. */
  sourcePhone?: string;
  /** True when a KACHA_SLIP already deducted internal shop stock so Pakka conversion will not double-deduct. */
  stockDeductedOnKacha?: boolean;
  /** Set atomically when draft transitions to FINALIZED. */
  finalizedInvoiceId?: string;
  /** Per-shop sequential number shown to the shopkeeper as "D-<n>". Absent on drafts created before it existed. */
  shortRef?: number;
  /** WhatsApp message ids of bot messages that show this draft; a swipe-reply to one of them edits the draft. */
  botMessageIds?: string[];
}

// ---------------------------------------------------------------------------
// Structured API Errors
// ---------------------------------------------------------------------------

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Service Input / Output Contracts
// ---------------------------------------------------------------------------

export interface RequestOtpInput {
  phone: string;
}

export interface RequestOtpResult {
  ok: true;
  phone: string;
  expiresAt: string;
  /** Populated only when NODE_ENV !== 'production' for pilot & local testing. */
  devOtp?: string;
}

export interface VerifyOtpInput {
  phone: string;
  otp: string;
  deviceId?: string;
  deviceName?: string;
  role?: UserRole;
  shopId?: string;
  name?: string;
}

export interface VerifyOtpResult {
  token: string;
  role: UserRole;
  shopId: string;
  deviceId: string;
  user: UserRecord;
  shop: ShopRecord;
  device: DeviceRecord;
}

export interface CreateStockItemInput {
  name: string;
  tallyName?: string;
  tallyGuid?: string;
  sku?: string;
  barcode?: string;
  hsnCode?: string;
  gstSlab: StockItem['gstSlab'];
  baseUnit: string;
  mrp?: number;
  sellingPrice: number;
  isTaxInclusive?: boolean;
  isQuickItem?: boolean;
  isLooseItem?: boolean;
  onPakkaBillByDefault?: boolean;
  gstPending?: boolean;
  alternateUnits?: StockItem['alternateUnits'];
  aliases?: string[];
  openingStock?: number;
  openingRate?: number;
}

export interface UpdateStockItemInput {
  name?: string;
  tallyName?: string;
  tallyGuid?: string;
  sku?: string;
  barcode?: string;
  hsnCode?: string;
  gstSlab?: StockItem['gstSlab'];
  baseUnit?: string;
  mrp?: number;
  sellingPrice?: number;
  isTaxInclusive?: boolean;
  isQuickItem?: boolean;
  isLooseItem?: boolean;
  onPakkaBillByDefault?: boolean;
  gstPending?: boolean;
  alternateUnits?: StockItem['alternateUnits'];
  aliases?: string[];
  openingStock?: number;
  openingRate?: number;
}

export interface CreatePartyInput {
  /** Id the phone already gave this party (`party_…`). */
  id?: string;
  name: string;
  tallyName?: string;
  tallyGuid?: string;
  role?: PartyRole;
  phone?: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  aliases?: string[];
  openingBalance?: number;
}

export interface UpdatePartyInput {
  name?: string;
  tallyName?: string;
  tallyGuid?: string;
  role?: PartyRole;
  phone?: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  aliases?: string[];
  openingBalance?: number;
}

export interface UpdateShopInput {
  name?: string;
  tallyCompanyName?: string;
  tallyCompanyGuid?: string;
  gstin?: string | null;
  stateCode?: string;
  stateName?: string;
  gstMode?: Shop['gstMode'];
  tallyCashMode?: TallyCashMode;
  phone?: string;
  address?: string;
  authorizedWhatsappPhones?: string[];
  tallySendEnabled?: boolean;
}

export interface CounterSyncInvoiceInput {
  clientEventId: string;
  voucherType?: InvoiceVoucherType;
  invoiceDate: string;
  invoiceNumber?: string;
  partyId?: string;
  partyName?: string;
  partyGstin?: string;
  partyStateCode?: string;
  paymentMode?: PaymentMode;
  creditAmount?: number;
  /** GST (pakka) lines. Empty when the whole bill is kacha (not on the GST bill). */
  lines: InvoiceLineInput[];
  /**
   * Kacha lines: sold but not on the GST bill. They deduct stock and record cash/udhaar,
   * but get no invoice number and no Tally outbox row (see AGENTS.md section 6).
   */
  kachaLines?: InvoiceLineInput[];
  narration?: string;
  enableRoundOff?: boolean;
  /** Voice-log records that produced this bill; each gets labeled with the final lines. */
  voiceLogIds?: string[];
  /** The draft this bill was approved from while the phone was offline; it is closed with the bill. */
  draftId?: string;
}

export interface CounterSyncItemResult {
  clientEventId: string;
  status: 'CREATED' | 'DUPLICATE' | 'FAILED';
  /** Absent when the whole bill was kacha (no GST invoice is created). */
  invoice?: FinalizedInvoice;
  /** FAILED only: error code and message. The phone keeps the bill queued. */
  error?: string;
  message?: string;
}

export interface CounterSyncBatchResult {
  syncedCount: number;
  duplicateCount: number;
  failedCount: number;
  results: CounterSyncItemResult[];
}

export interface CreateDraftInput {
  /** Phone-made id of a slip saved offline; sending it again returns the draft already stored. */
  id?: string;
  channel: InvoiceChannel;
  voucherType?: InvoiceVoucherType;
  invoiceDate?: string;
  partyId?: string;
  partyName?: string;
  partyGstin?: string;
  partyStateCode?: string;
  paymentMode?: PaymentMode;
  lines: InvoiceLineInput[];
  rawInputText?: string;
  narration?: string;
  status?: DraftBillStatus;
  documentKind?: DocumentKind;
  deductStockOnKacha?: boolean;
  kachaBillResult?: KachaBillResult;
  clarificationMeta?: DraftClarificationMeta;
  sourcePhone?: string;
}

export interface UpdateDraftInput {
  voucherType?: InvoiceVoucherType;
  invoiceDate?: string;
  partyId?: string | null;
  partyName?: string | null;
  partyGstin?: string | null;
  partyStateCode?: string | null;
  paymentMode?: PaymentMode;
  walkIn?: boolean;
  lines?: InvoiceLineInput[];
  rawInputText?: string;
  narration?: string;
  status?: DraftBillStatus;
  documentKind?: DocumentKind;
  deductStockOnKacha?: boolean;
  kachaBillResult?: KachaBillResult;
  clarificationMeta?: DraftClarificationMeta;
  botMessageIds?: string[];
}

export interface ConfirmDraftOptions {
  /** Override channel if finalizing from a specific surface; defaults to draft.channel. */
  channel?: InvoiceChannel;
  paymentMode?: PaymentMode;
  invoiceDate?: string;
  partyId?: string;
  partyName?: string;
  narration?: string;
  enableRoundOff?: boolean;
  /** Optional idempotency key for network retries of the exact same confirmation call. */
  clientEventId?: string;
}

export interface ConfirmDraftResult {
  /** Absent when every line was kacha (not on the GST bill): no invoice number is allocated. */
  invoice?: FinalizedInvoice;
  /** Set when kacha lines were recorded as a kacha slip (stock and udhaar, no Tally row). */
  kachaSlipId?: string;
  draft: DraftBillRecord;
  alreadyFinalized: boolean;
}

export interface CreateReceiptInput {
  clientEventId?: string;
  voucherDate: string;
  voucherType: ReceiptVoucherType;
  partyId: string;
  /** Lets the server create a party the phone has not uploaded yet. */
  partyName?: string;
  amount: number;
  paymentMode: ReceiptPaymentMode;
  bankLedgerName?: string;
  narration?: string;
  channel?: InvoiceChannel;
}

export interface InvoiceListFilter {
  fromDate?: string;
  toDate?: string;
  channel?: InvoiceChannel;
  voucherType?: InvoiceVoucherType;
  partyId?: string;
}

export interface ReceiptListFilter {
  fromDate?: string;
  toDate?: string;
  voucherType?: ReceiptVoucherType;
  partyId?: string;
}

export interface TallyImportSummary {
  encoding: string;
  companyName?: string;
  itemsCreated: number;
  itemsUpdated: number;
  partiesCreated: number;
  partiesUpdated: number;
  warnings: string[];
}

export interface TallyExportVouchersOptions {
  fromDate?: string;
  toDate?: string;
  pendingOnly?: boolean;
  cashMode?: TallyCashMode;
  markExported?: boolean;
}

export interface TallyPreflightResult {
  ready: boolean;
  pendingGstItems: StockItem[];
  pendingOutboxCount: number;
  /** Set when a pending invoice needs a ledger the shop's Tally profile does not have. */
  tallyProfileError?: {
    code: string;
    invoiceNumber: string;
    ledgerRole: string;
    message: string;
  };
}

export interface TallyExportVouchersResult {
  xml: string;
  invoiceCount: number;
  receiptCount: number;
  markedOutboxEventIds: string[];
  pendingGstItemCount: number;
  pendingGstItemIds: string[];
}

// ---------------------------------------------------------------------------
// Service Interfaces (Shared Across api-core & api-ai-wa-pdf)
// ---------------------------------------------------------------------------

export interface AuthServiceInterface {
  requestOtp(input: RequestOtpInput): Promise<RequestOtpResult>;
  verifyOtp(input: VerifyOtpInput): Promise<VerifyOtpResult>;
  verifyToken(token: string): AuthTokenPayload;
  signToken(payload: Omit<AuthTokenPayload, 'iat' | 'exp'>): string;
}

export interface AuthMiddleware {
  /** Verifies Bearer JWT and attaches `request.auth`. */
  authenticate: preHandlerHookHandler;
  /** Verifies Bearer JWT and shop access (allows both PRIMARY_COUNTER and READ_ONLY_STAFF). */
  requireShopRead: preHandlerHookHandler;
  /** Verifies Bearer JWT, shop access, role === PRIMARY_COUNTER, and active primary device (403 for READ_ONLY_STAFF). */
  requirePrimaryCounter: preHandlerHookHandler;
}

export interface CatalogServiceInterface {
  getShop(shopId: string): Promise<ShopRecord>;
  updateShop(shopId: string, patch: UpdateShopInput): Promise<ShopRecord>;
  listItems(shopId: string, search?: string): Promise<StockItemWithBalance[]>;
  getItem(shopId: string, itemId: string): Promise<StockItemWithBalance>;
  createItem(shopId: string, input: CreateStockItemInput): Promise<StockItemWithBalance>;
  updateItem(shopId: string, itemId: string, patch: UpdateStockItemInput): Promise<StockItemWithBalance>;
  addItemAlias(shopId: string, itemId: string, alias: string): Promise<StockItemWithBalance>;
  mergeItems(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: StockItemWithBalance; mergeRecord: MergeRecord }>;
  listParties(shopId: string, search?: string): Promise<PartyWithBalance[]>;
  getParty(shopId: string, partyId: string): Promise<PartyWithBalance>;
  createParty(shopId: string, input: CreatePartyInput): Promise<PartyWithBalance>;
  updateParty(shopId: string, partyId: string, patch: UpdatePartyInput): Promise<PartyWithBalance>;
  addPartyAlias(shopId: string, partyId: string, alias: string): Promise<PartyWithBalance>;
  mergeParties(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: PartyWithBalance; mergeRecord: MergeRecord }>;
}

export interface BillingService {
  syncCounterInvoices(
    shopId: string,
    invoices: CounterSyncInvoiceInput[],
  ): Promise<CounterSyncBatchResult>;
  listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]>;
  getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null>;
  createDraft(shopId: string, input: CreateDraftInput): Promise<DraftBillRecord>;
  updateDraft(
    shopId: string,
    draftId: string,
    patch: UpdateDraftInput,
  ): Promise<DraftBillRecord>;
  deleteDraft(shopId: string, draftId: string): Promise<DraftBillRecord>;
  mergeDrafts(
    shopId: string,
    input: { mergedDraftId: string; draftIds: string[] },
  ): Promise<{ draft: DraftBillRecord; created: boolean }>;
  confirmDraft(
    shopId: string,
    draftId: string,
    options?: ConfirmDraftOptions,
  ): Promise<ConfirmDraftResult>;
  listInvoices(shopId: string, filter?: InvoiceListFilter): Promise<FinalizedInvoice[]>;
  getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null>;
  listReceipts(shopId: string, filter?: ReceiptListFilter): Promise<ReceiptVoucher[]>;
  createReceipt(
    shopId: string,
    input: CreateReceiptInput,
  ): Promise<{ receipt: ReceiptVoucher; duplicate: boolean }>;
}

export interface TallyServiceInterface {
  importMastersXml(shopId: string, xmlInput: string | Buffer): Promise<TallyImportSummary>;
  exportMastersXml(shopId: string): Promise<string>;
  getPreflight(shopId: string): Promise<TallyPreflightResult>;
  exportVouchersXml(
    shopId: string,
    options?: TallyExportVouchersOptions,
  ): Promise<TallyExportVouchersResult>;
  listOutbox(
    shopId: string,
    filter?: { status?: TallySyncStatus; entityType?: TallySyncEntityType },
  ): Promise<TallySyncEvent[]>;
}

// ---------------------------------------------------------------------------
// Server Context & Route Plugin Registrar Signatures
// ---------------------------------------------------------------------------

/** What routes and services need from the job runtime (`platform/jobs`). */
export interface JobRunner {
  /** Call with the jobs enqueued inside a transaction, after it committed. Never throws. */
  afterCommit(jobs: JobRecord[]): Promise<void>;
  /** Registers the handler for a job kind. */
  register(kind: string, handler: (job: JobRecord, ctx: { repo: KiranRepository; log: (msg: string) => void }) => Promise<void>): void;
  /** Runs due schedules and one batch now (tests and the worker loop). */
  tick(): Promise<number>;
  start(): void;
  stop(): Promise<void>;
}

export interface AppContext {
  config: AppConfig;
  repo: KiranRepository;
  authService: AuthServiceInterface;
  authMiddleware: AuthMiddleware;
  catalogService: CatalogServiceInterface;
  billingService: BillingService;
  tallyService: TallyServiceInterface;
  /** Voice training log; undefined when VOICE_LOG=off. */
  voiceLog?: VoiceLogStoreWithAudio;
  /** Correction log; undefined when CORRECTION_LOG=off. */
  correctionLog?: CorrectionLogStore;
  /** Admin tables: AI usage, knowledge changes, parser reviews. */
  adminStore: AdminStore;
  /** Background jobs (ADR 0003). */
  jobs: JobRunner;
  /** Injectable fetch implementation (defaults to globalThis.fetch) for Gemini & WhatsApp APIs. */
  fetchImpl: typeof fetch;
  /** Optional injectable WhatsApp transport override for unit tests. */
  whatsappTransport?: unknown;
}

export type RouteRegistrar = (
  app: FastifyInstance,
  ctx: AppContext,
) => void | Promise<void>;

// Exact registrar signatures expected from @api-ai-wa-pdf route plugins:
export type RegisterAiRoutes = RouteRegistrar;
export type RegisterWhatsappRoutes = RouteRegistrar;
export type RegisterPdfRoutes = RouteRegistrar;

// ---------------------------------------------------------------------------
// Fastify Request Augmentation
// ---------------------------------------------------------------------------

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthUser;
    /** Raw unparsed request bytes populated for JSON payloads (used for Meta X-Hub-Signature-256 verification). */
    rawBody?: Buffer;
  }
}

/** Background job states (ADR 0003). */
export type JobStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'DEAD';

/** All timestamps are canonical ISO strings (toISOString), compared as text in SQL. */
export interface JobRecord {
  id: string;
  kind: string;
  shopId: string | null;
  dedupeKey: string | null;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  lockedUntil: string | null;
  lockedBy: string | null;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface EnqueueJobInput {
  kind: string;
  shopId?: string | null;
  payload: Record<string, unknown>;
  /** At most one QUEUED job per (kind, dedupeKey). */
  dedupeKey?: string;
  runAfter?: string;
  maxAttempts?: number;
}
