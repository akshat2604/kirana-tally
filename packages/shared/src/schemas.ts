import { z } from 'zod';

// ---------------------------------------------------------------------------
// Core Enum / Literal Schemas
// ---------------------------------------------------------------------------

export const GstModeSchema = z.enum(['REGULAR', 'COMPOSITION', 'NON_GST']);
export type GstMode = z.infer<typeof GstModeSchema>;

// All GST slabs Kiran accepts. 12% and 28% are pre-22-Sep-2025 (GST 2.0) rates:
// kept so old bills, and Tally masters that still carry them, stay valid.
// 40% is the GST 2.0 special rate (sin/luxury goods, aerated drinks).
export const GST_SLABS = [0, 5, 12, 18, 28, 40] as const;
export const GstSlabSchema = z.union([
  z.literal(0),
  z.literal(5),
  z.literal(12),
  z.literal(18),
  z.literal(28),
  z.literal(40),
]);
/** Slabs offered for NEW items (GST 2.0, effective 22-Sep-2025). Old 12/28 remain valid on history. */
export const CURRENT_GST_SLABS = [0, 5, 18, 40] as const;
export type GstSlab = z.infer<typeof GstSlabSchema>;

export const TallyCashModeSchema = z.enum(['INDIVIDUAL', 'DAILY_SUMMARY']);
export type TallyCashMode = z.infer<typeof TallyCashModeSchema>;

export const InvoiceChannelSchema = z.enum(['COUNTER_APP', 'WHATSAPP_BOT']);
export type InvoiceChannel = z.infer<typeof InvoiceChannelSchema>;

export const InvoiceSeriesSchema = z.enum(['C', 'W']);
export type InvoiceSeries = z.infer<typeof InvoiceSeriesSchema>;

export const DocumentKindSchema = z.enum(['PAKKA', 'KACHA_SLIP']);
export type DocumentKind = z.infer<typeof DocumentKindSchema>;

export const VoucherTypeSchema = z.enum(['SALES', 'PURCHASE', 'RECEIPT', 'PAYMENT']);
export type VoucherType = z.infer<typeof VoucherTypeSchema>;

export const InvoiceVoucherTypeSchema = z.enum(['SALES', 'PURCHASE']);
export type InvoiceVoucherType = z.infer<typeof InvoiceVoucherTypeSchema>;

export const ReceiptVoucherTypeSchema = z.enum(['RECEIPT', 'PAYMENT']);
export type ReceiptVoucherType = z.infer<typeof ReceiptVoucherTypeSchema>;

export const PaymentModeSchema = z.enum(['CASH', 'UPI', 'CREDIT', 'MIXED']);
export type PaymentMode = z.infer<typeof PaymentModeSchema>;

export const ReceiptPaymentModeSchema = z.enum(['CASH', 'UPI', 'BANK']);
export type ReceiptPaymentMode = z.infer<typeof ReceiptPaymentModeSchema>;

export const PartyRoleSchema = z.enum(['CUSTOMER', 'SUPPLIER', 'BOTH']);
export type PartyRole = z.infer<typeof PartyRoleSchema>;

// ---------------------------------------------------------------------------
// Shared Value Schemas
// ---------------------------------------------------------------------------

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected ISO date YYYY-MM-DD')
  .refine((val) => {
    const [y, m, d] = val.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    );
  }, 'Invalid calendar date');
export type IsoDate = z.infer<typeof IsoDateSchema>;

export const StateCodeSchema = z
  .string()
  .regex(/^\d{2}$/, 'State code must be a 2-digit Indian GST state code');
export type StateCode = z.infer<typeof StateCodeSchema>;

export const GstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/,
    'Invalid 15-character Indian GSTIN format',
  );
export type Gstin = z.infer<typeof GstinSchema>;

export const FinancialYearSchema = z
  .string()
  .regex(/^\d{2}-\d{2}$/, 'Financial year must be in YY-YY format (e.g. 26-27)');
export type FinancialYear = z.infer<typeof FinancialYearSchema>;

// ---------------------------------------------------------------------------
// Master Domain Models
// ---------------------------------------------------------------------------

/**
 * How this shop's billing maps onto its TallyPrime company. Filled in from the
 * shop's Tally export (voucher types and ledger names); exporters read it.
 */
export const ShopTallyProfileSchema = z.object({
  salesVoucherTypes: z.array(z.string().min(1)).min(1),
  purchaseVoucherTypes: z.array(z.string().min(1)).default([]),
  salesVoucherTypeForExport: z.string().min(1),
  salesLedger: z.string().min(1),
  cgstLedger: z.string().min(1).optional(),
  sgstLedger: z.string().min(1).optional(),
  igstLedger: z.string().min(1).optional(),
  roundOffLedger: z.string().min(1).optional(),
  cashLedger: z.string().min(1),
  genericCreditLedger: z.string().min(1).optional(),
});
export type ShopTallyProfile = z.infer<typeof ShopTallyProfileSchema>;

export const ShopSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tallyCompanyName: z.string().min(1),
  tallyCompanyGuid: z.string().min(1).optional(),
  gstin: GstinSchema.optional(),
  stateCode: StateCodeSchema,
  stateName: z.string().min(1),
  gstMode: GstModeSchema,
  tallyCashMode: TallyCashModeSchema,
  phone: z.string().min(1),
  address: z.string().optional(),
  tallyProfile: ShopTallyProfileSchema.optional(),
  /** undefined or false = practice mode: vouchers are held, never sent to Tally. */
  tallySendEnabled: z.boolean().optional(),
});
export type Shop = z.infer<typeof ShopSchema>;

export const AlternateUnitSchema = z.object({
  unit: z.string().min(1),
  tallyUnitName: z.string().min(1).optional(),
  /** Number of base units in 1 alternate unit (e.g. 12 Pcs per 1 Box). */
  conversionFactor: z.number().positive(),
  sellingPrice: z.number().nonnegative(),
  mrp: z.number().nonnegative().optional(),
  barcode: z.string().min(1).optional(),
  aliases: z.array(z.string()).default([]),
});
export type AlternateUnit = z.infer<typeof AlternateUnitSchema>;

export const PriceStatsSchema = z.object({
  shopAvgSellingPrice: z.number().positive().optional(),
  shopLastSellingPrice: z.number().positive().optional(),
  globalAvgSellingPrice: z.number().positive().optional(),
  sampleCount: z.number().int().nonnegative().optional(),
});
export type PriceStats = z.infer<typeof PriceStatsSchema>;

export const GlobalPriceBenchmarkSchema = z.object({
  id: z.string().min(1),
  barcode: z.string().min(1).optional(),
  canonicalKey: z.string().min(1),
  hsnCode: z.string().min(1).optional(),
  unit: z.string().min(1),
  avgSellingPrice: z.number().positive(),
  minPrice: z.number().nonnegative(),
  maxPrice: z.number().nonnegative(),
  shopCount: z.number().int().nonnegative(),
  sampleCount: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).optional(),
});
export type GlobalPriceBenchmark = z.infer<typeof GlobalPriceBenchmarkSchema>;

export const StockItemSchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  name: z.string().min(1),
  tallyName: z.string().min(1),
  tallyGuid: z.string().min(1).optional(),
  sku: z.string().min(1).optional(),
  barcode: z.string().min(1).optional(),
  hsnCode: z.string().min(1).optional(),
  gstSlab: GstSlabSchema,
  baseUnit: z.string().min(1),
  mrp: z.number().nonnegative().optional(),
  sellingPrice: z.number().nonnegative(),
  isTaxInclusive: z.boolean(),
  isQuickItem: z.boolean().default(false),
  /** True for rush-hour Quick Items whose GST slab has not yet been confirmed before Tally export (defaults to false when omitted). */
  gstPending: z.boolean().optional(),
  /** True for loose/bulk weight or volume items billed continuously by rupee amount (e.g. loose cheeni/atta). */
  isLooseItem: z.boolean().optional(),
  /**
   * Whether this item normally goes on the GST (pakka) bill. Undefined = use `defaultOnPakkaBill`
   * (loose goods with 0% GST or no HSN default to the kacha, not-on-pakka side).
   */
  onPakkaBillByDefault: z.boolean().optional(),
  /** Alternate selling packs/cartons (e.g. 1 Box = 12 Pcs at wholesale pack price). */
  alternateUnits: z.array(AlternateUnitSchema).optional(),
  /** Rolling shop & global cross-shop price statistics for spoken price-to-qty inference. */
  priceStats: PriceStatsSchema.optional(),
  aliases: z.array(z.string()).default([]),
  openingStock: z.number().default(0),
  openingRate: z.number().nonnegative().optional(),
});
export type StockItem = z.infer<typeof StockItemSchema>;

export const PartySchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  name: z.string().min(1),
  tallyName: z.string().min(1),
  tallyGuid: z.string().min(1).optional(),
  role: PartyRoleSchema,
  phone: z.string().min(1).optional(),
  gstin: GstinSchema.optional(),
  stateCode: StateCodeSchema.optional(),
  stateName: z.string().min(1).optional(),
  aliases: z.array(z.string()).default([]),
  /** Tally group, e.g. 'Sundry Debtors Dhariawad'. */
  group: z.string().min(1).optional(),
  /** Signed balance: positive = receivable (Dr), negative = payable (Cr). */
  openingBalance: z.number().default(0),
});
export type Party = z.infer<typeof PartySchema>;

// ---------------------------------------------------------------------------
// Invoice Line, GST Summary, and HSN Summary Models
// ---------------------------------------------------------------------------

export const InvoiceLineInputSchema = z.object({
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  tallyItemName: z.string().min(1).optional(),
  hsnCode: z.string().min(1).optional(),
  qty: z.number().positive(),
  unit: z.string().min(1),
  /** Base units per 1 billed `unit` (defaults to 1; e.g. 12 when selling 1 Box of 12 Pcs). */
  conversionFactor: z.number().positive().optional(),
  /** Canonical base unit for stock ledger deduction (defaults to `unit` when conversionFactor is 1). */
  baseUnit: z.string().min(1).optional(),
  /** Quantity expressed in base units (defaults to `qty * conversionFactor`). */
  baseQty: z.number().positive().optional(),
  rate: z.number().nonnegative(),
  isTaxInclusive: z.boolean(),
  gstSlab: GstSlabSchema,
  /** Optional rupee-amount override for loose weight billing (e.g. Rs 50 ki cheeni). */
  overrideLineTotal: z.number().nonnegative().optional(),
  /** Per-line override of the item's pakka/kacha default; undefined = item default. */
  onPakkaBill: z.boolean().optional(),
});
export type InvoiceLineInput = z.infer<typeof InvoiceLineInputSchema>;

export const InvoiceLineItemSchema = z.object({
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  tallyItemName: z.string().min(1),
  hsnCode: z.string().min(1).optional(),
  qty: z.number().positive(),
  unit: z.string().min(1),
  /** Base units per 1 billed `unit` (1 for base unit; e.g. 12 for a 12-pc Box). */
  conversionFactor: z.number().positive().optional(),
  /** Canonical base unit for stock ledger deduction. */
  baseUnit: z.string().min(1).optional(),
  /** Exact quantity in base units (`qty * conversionFactor`) so StockLedgerEntry always posts in base units. */
  baseQty: z.number().positive().optional(),
  rate: z.number().nonnegative(),
  isTaxInclusive: z.boolean(),
  gstSlab: GstSlabSchema,
  taxableValue: z.number().nonnegative(),
  cgstRate: z.number().nonnegative(),
  cgstAmount: z.number().nonnegative(),
  sgstRate: z.number().nonnegative(),
  sgstAmount: z.number().nonnegative(),
  igstRate: z.number().nonnegative(),
  igstAmount: z.number().nonnegative(),
  lineTotal: z.number().nonnegative(),
});
export type InvoiceLineItem = z.infer<typeof InvoiceLineItemSchema>;

export const GstSlabSummarySchema = z.object({
  gstSlab: GstSlabSchema,
  taxableValue: z.number().nonnegative(),
  cgstRate: z.number().nonnegative(),
  cgstAmount: z.number().nonnegative(),
  sgstRate: z.number().nonnegative(),
  sgstAmount: z.number().nonnegative(),
  igstRate: z.number().nonnegative(),
  igstAmount: z.number().nonnegative(),
  totalTax: z.number().nonnegative(),
  totalAmount: z.number().nonnegative(),
});
export type GstSlabSummary = z.infer<typeof GstSlabSummarySchema>;

export const HsnSummaryRowSchema = z.object({
  hsnCode: z.string().min(1),
  gstSlab: GstSlabSchema,
  unit: z.string().min(1),
  totalQty: z.number().nonnegative(),
  taxableValue: z.number().nonnegative(),
  cgstAmount: z.number().nonnegative(),
  sgstAmount: z.number().nonnegative(),
  igstAmount: z.number().nonnegative(),
  totalTax: z.number().nonnegative(),
  totalValue: z.number().nonnegative(),
});
export type HsnSummaryRow = z.infer<typeof HsnSummaryRowSchema>;

// ---------------------------------------------------------------------------
// Billing & Voucher Models
// ---------------------------------------------------------------------------

export const DraftBillStatusSchema = z.enum([
  'DRAFT',
  'PENDING_CLARIFICATION',
  'READY',
  'FINALIZED',
  'CANCELLED',
]);
export type DraftBillStatus = z.infer<typeof DraftBillStatusSchema>;

/**
 * What the parser proposed for one draft line when the draft was made (before any owner edit).
 * Used to label corrections; never used to bill.
 */
export const AiLineSnapshotSchema = z.object({
  itemId: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().min(1),
  rate: z.number().nonnegative(),
  gstSlab: GstSlabSchema,
  onPakkaBill: z.boolean().optional(),
});
export type AiLineSnapshot = z.infer<typeof AiLineSnapshotSchema>;

export const DraftBillSchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  channel: InvoiceChannelSchema,
  voucherType: InvoiceVoucherTypeSchema,
  invoiceDate: IsoDateSchema,
  partyId: z.string().min(1).optional(),
  partyName: z.string().min(1).optional(),
  partyGstin: GstinSchema.optional(),
  partyStateCode: StateCodeSchema.optional(),
  paymentMode: PaymentModeSchema.default('CASH'),
  /** The owner chose a walk-in (no named customer) for this bill; approval needs a party or this flag. */
  walkIn: z.boolean().optional(),
  lines: z.array(InvoiceLineInputSchema),
  rawInputText: z.string().optional(),
  narration: z.string().optional(),
  /** Document type: standard GST invoice draft ('PAKKA', default when omitted) or rough slip ('KACHA_SLIP') that never consumes a GST invoice number or writes to tally_sync_outbox. */
  documentKind: DocumentKindSchema.optional(),
  /** When saving a KACHA_SLIP, optionally deduct internal shop stock immediately (skipped on later PAKKA conversion to prevent double-deduction). */
  deductStockOnKacha: z.boolean().optional(),
  /** Where the bill came from (photo of a slip or a dictated recording). */
  inputSource: z.enum(['PHOTO', 'VOICE']).optional(),
  /** Groups drafts captured in one session for batch review. */
  batchId: z.string().min(1).optional(),
  capturedAt: z.string().min(1).optional(),
  /** Stored media reference (photo id or voiceLogId). */
  mediaRef: z.string().min(1).optional(),
  /** Lines as the parser first proposed them (set once at creation, for correction logs). */
  aiLines: z.array(AiLineSnapshotSchema).optional(),
  status: DraftBillStatusSchema.default('DRAFT'),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type DraftBill = z.infer<typeof DraftBillSchema>;

export const FinalizedInvoiceSchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  channel: InvoiceChannelSchema,
  invoiceSeries: InvoiceSeriesSchema,
  invoiceNumber: z.string().min(1).max(16),
  financialYear: FinancialYearSchema,
  voucherType: InvoiceVoucherTypeSchema,
  invoiceDate: IsoDateSchema,
  partyId: z.string().min(1).optional(),
  partyName: z.string().min(1),
  tallyPartyName: z.string().min(1),
  partyGstin: GstinSchema.optional(),
  partyStateCode: StateCodeSchema.optional(),
  paymentMode: PaymentModeSchema,
  lines: z.array(InvoiceLineItemSchema).min(1),
  gstSummary: z.array(GstSlabSummarySchema),
  hsnSummary: z.array(HsnSummaryRowSchema),
  totalTaxableValue: z.number().nonnegative(),
  totalCgst: z.number().nonnegative(),
  totalSgst: z.number().nonnegative(),
  totalIgst: z.number().nonnegative(),
  roundOff: z.number(),
  grandTotal: z.number().nonnegative(),
  narration: z.string().optional(),
  clientEventId: z.string().min(1),
  tallyGuid: z.string().min(1),
  /** Voucher number as sent to / expected by Tally, when known. */
  tallyVoucherNumber: z.string().min(1).optional(),
  createdAt: z.string().min(1),
});
export type FinalizedInvoice = z.infer<typeof FinalizedInvoiceSchema>;

export const ReceiptVoucherSchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  voucherNumber: z.string().min(1).max(16),
  voucherDate: IsoDateSchema,
  voucherType: ReceiptVoucherTypeSchema,
  partyId: z.string().min(1),
  partyName: z.string().min(1),
  tallyPartyName: z.string().min(1),
  amount: z.number().positive(),
  paymentMode: ReceiptPaymentModeSchema,
  bankLedgerName: z.string().min(1).optional(),
  narration: z.string().optional(),
  clientEventId: z.string().min(1),
  tallyGuid: z.string().min(1),
});
export type ReceiptVoucher = z.infer<typeof ReceiptVoucherSchema>;

// ---------------------------------------------------------------------------
// Append-Only Concurrency Ledger, Durable Outbox, and Deduplication Models
// ---------------------------------------------------------------------------

export const StockLedgerSourceTypeSchema = z.enum([
  'OPENING',
  'SALES',
  'PURCHASE',
  'ADJUSTMENT',
  'TALLY_IMPORT',
]);
export type StockLedgerSourceType = z.infer<typeof StockLedgerSourceTypeSchema>;

export const StockLedgerEntrySchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  itemId: z.string().min(1),
  channel: InvoiceChannelSchema,
  sourceType: StockLedgerSourceTypeSchema,
  sourceId: z.string().min(1),
  /** Signed quantity delta: negative for outward/sales, positive for inward/purchase. */
  qtyDelta: z.number(),
  unit: z.string().min(1),
  rate: z.number().nonnegative().optional(),
  clientEventId: z.string().min(1),
  createdAt: z.string().min(1),
});
export type StockLedgerEntry = z.infer<typeof StockLedgerEntrySchema>;

export const PartyLedgerSourceTypeSchema = z.enum([
  'OPENING',
  'SALES',
  'PURCHASE',
  'RECEIPT',
  'PAYMENT',
  'ADJUSTMENT',
  'TALLY_IMPORT',
]);
export type PartyLedgerSourceType = z.infer<typeof PartyLedgerSourceTypeSchema>;

export const PartyLedgerEntrySchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  partyId: z.string().min(1),
  channel: InvoiceChannelSchema,
  sourceType: PartyLedgerSourceTypeSchema,
  sourceId: z.string().min(1),
  /** Signed amount delta: positive increases receivable (Dr), negative increases payable (Cr) / records receipt. */
  amountDelta: z.number(),
  clientEventId: z.string().min(1),
  createdAt: z.string().min(1),
});
export type PartyLedgerEntry = z.infer<typeof PartyLedgerEntrySchema>;

export const TallySyncEntityTypeSchema = z.enum([
  'STOCK_ITEM',
  'PARTY',
  'INVOICE',
  'RECEIPT',
  'PAYMENT',
  'DAILY_CASH_SUMMARY',
]);
export type TallySyncEntityType = z.infer<typeof TallySyncEntityTypeSchema>;

export const TallySyncStatusSchema = z.enum([
  'PENDING',
  'EXPORTED_XML',
  'SYNCED_LIVE',
  'FAILED',
  /** Practice mode: the voucher is kept but intentionally not sent to Tally. */
  'HELD_PRACTICE',
]);
export type TallySyncStatus = z.infer<typeof TallySyncStatusSchema>;

export const TallySyncEventSchema = z.object({
  eventId: z.string().min(1),
  shopId: z.string().min(1),
  entityType: TallySyncEntityTypeSchema,
  entityId: z.string().min(1),
  tallyGuid: z.string().min(1),
  status: TallySyncStatusSchema,
  payload: z.record(z.string(), z.unknown()),
  attemptCount: z.number().int().nonnegative().default(0),
  lastError: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type TallySyncEvent = z.infer<typeof TallySyncEventSchema>;

export const MergeEntityTypeSchema = z.enum(['PARTY', 'STOCK_ITEM']);
export type MergeEntityType = z.infer<typeof MergeEntityTypeSchema>;

export const MergeRecordSchema = z.object({
  id: z.string().min(1),
  shopId: z.string().min(1),
  entityType: MergeEntityTypeSchema,
  primaryId: z.string().min(1),
  duplicateId: z.string().min(1),
  mergedAliases: z.array(z.string()),
  duplicateTallyName: z.string().optional(),
  duplicateTallyGuid: z.string().optional(),
  reason: z.string().optional(),
  createdAt: z.string().min(1),
});
export type MergeRecord = z.infer<typeof MergeRecordSchema>;

// ---------------------------------------------------------------------------
// Kiran Kacha Bill (Rough Handwritten Slip) Reconciliation Models
// ---------------------------------------------------------------------------

export const KachaBillLineInputSchema = z.object({
  lineId: z.string().min(1).optional(),
  /** Raw OCR / handwritten line text (e.g. "forchun tel 290" or "220"). */
  rawText: z.string().optional(),
  /** Pre-extracted item description, if present on the rough slip. */
  itemText: z.string().optional(),
  /** Explicit quantity if written on the slip. */
  qty: z.number().positive().optional(),
  /** Explicit unit if written on the slip (e.g. "Box", "Kg"). */
  unit: z.string().min(1).optional(),
  /** Rupee line amount written on the slip (always required for instant total). */
  amount: z.number().positive(),
});
export type KachaBillLineInput = z.infer<typeof KachaBillLineInputSchema>;

export const KachaBillLineStatusSchema = z.enum([
  'AUTO_RESOLVED',
  'NEEDS_CLARIFICATION',
  'PRICE_ONLY',
  'UNKNOWN_ITEM',
]);
export type KachaBillLineStatus = z.infer<typeof KachaBillLineStatusSchema>;

export const KachaBillPriceHintMatchQualitySchema = z.enum([
  'EXACT_PACK',
  'EXACT_UNIT',
  'PACK_MULTIPLE',
  'EXACT_MULTIPLE',
  'INFERRED_CANDIDATE',
]);
export type KachaBillPriceHintMatchQuality = z.infer<
  typeof KachaBillPriceHintMatchQualitySchema
>;

export const KachaBillPriceHintSchema = z.object({
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().min(1),
  baseQty: z.number().positive(),
  conversionFactor: z.number().positive(),
  effectiveRate: z.number().nonnegative(),
  total: z.number().positive(),
  matchQuality: KachaBillPriceHintMatchQualitySchema,
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1),
});
export type KachaBillPriceHint = z.infer<typeof KachaBillPriceHintSchema>;

export const KachaBillReconciledLineSchema = z.object({
  lineIndex: z.number().int().nonnegative(),
  lineId: z.string().min(1).optional(),
  rawText: z.string().optional(),
  itemText: z.string().optional(),
  amount: z.number().positive(),
  status: KachaBillLineStatusSchema,
  matchedItemId: z.string().min(1).optional(),
  matchedItemName: z.string().min(1).optional(),
  qty: z.number().positive().optional(),
  unit: z.string().min(1).optional(),
  baseQty: z.number().positive().optional(),
  conversionFactor: z.number().positive().optional(),
  effectiveRate: z.number().nonnegative().optional(),
  candidateItemIds: z.array(z.string()).default([]),
  priceHints: z.array(KachaBillPriceHintSchema).default([]),
  /** Non-binding GST slab hint inferred from the Indian kirana HSN/GST reference table (never auto-billed on Pakka invoices). */
  suggestedGstSlab: GstSlabSchema.optional(),
  /** Non-binding HSN code hint inferred from the Indian kirana HSN/GST reference table. */
  suggestedHsnCode: z.string().min(1).optional(),
  reason: z.string().min(1),
});
export type KachaBillReconciledLine = z.infer<typeof KachaBillReconciledLineSchema>;

export const KachaBillResultSchema = z.object({
  /** Exact paise-safe sum of every line amount on the slip, computed immediately. */
  instantGrandTotal: z.number().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  resolvedCount: z.number().int().nonnegative(),
  needsClarificationCount: z.number().int().nonnegative(),
  priceOnlyCount: z.number().int().nonnegative(),
  unknownItemCount: z.number().int().nonnegative(),
  /** True only when all lines are AUTO_RESOLVED; price-only lines are never silently GST-billed. */
  isGstReady: z.boolean(),
  lines: z.array(KachaBillReconciledLineSchema),
});
export type KachaBillResult = z.infer<typeof KachaBillResultSchema>;
