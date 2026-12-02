import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  AiLineSnapshot,
  AlternateUnit,
  GstSlabSummary,
  HsnSummaryRow,
  InvoiceLineInput,
  InvoiceLineItem,
  KachaBillResult,
  PriceStats,
  ShopTallyProfile,
} from '@kirana/shared';
import type { DraftClarificationMeta } from '../types.js';

export const shops = pgTable('shops', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tallyCompanyName: text('tally_company_name').notNull(),
  tallyCompanyGuid: text('tally_company_guid'),
  gstin: text('gstin'),
  stateCode: text('state_code').notNull(),
  stateName: text('state_name').notNull(),
  gstMode: text('gst_mode').notNull(),
  tallyCashMode: text('tally_cash_mode').notNull(),
  phone: text('phone').notNull(),
  address: text('address'),
  tallyProfile: jsonb('tally_profile').$type<ShopTallyProfile>(),
  tallySendEnabled: boolean('tally_send_enabled'),
  authorizedWhatsappPhones: jsonb('authorized_whatsapp_phones')
    .$type<string[]>()
    .notNull()
    .default([]),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    phone: text('phone').notNull(),
    name: text('name'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('users_phone_uidx').on(table.phone)],
);

export const userShops = pgTable(
  'user_shops',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.shopId] })],
);

export const devices = pgTable(
  'devices',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    deviceName: text('device_name'),
    role: text('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    lastSeenAt: text('last_seen_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('devices_shop_device_uidx').on(table.shopId, table.deviceId),
    index('devices_shop_role_active_idx').on(table.shopId, table.role, table.isActive),
  ],
);

export const otpCodes = pgTable(
  'otp_codes',
  {
    id: text('id').primaryKey(),
    phone: text('phone').notNull(),
    code: text('code').notNull(),
    expiresAt: text('expires_at').notNull(),
    consumedAt: text('consumed_at'),
    createdAt: text('created_at').notNull(),
    /** Wrong guesses against this code; at 5 the code is burnt (OTP_LOCKED). */
    failedAttempts: integer('failed_attempts').notNull().default(0),
  },
  (table) => [index('otp_codes_phone_created_idx').on(table.phone, table.createdAt)],
);

/** Rate-limit log: one row per counted request, keyed `otp-request:<phone>` or `admin-login:<ip>`. */
export const authAttempts = pgTable(
  'auth_attempts',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    at: text('at').notNull(),
  },
  (table) => [index('auth_attempts_key_at_idx').on(table.key, table.at)],
);

export const stockItems = pgTable(
  'stock_items',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tallyName: text('tally_name').notNull(),
    tallyGuid: text('tally_guid'),
    sku: text('sku'),
    barcode: text('barcode'),
    hsnCode: text('hsn_code'),
    gstSlab: integer('gst_slab').notNull().default(0),
    baseUnit: text('base_unit').notNull(),
    mrp: doublePrecision('mrp'),
    sellingPrice: doublePrecision('selling_price').notNull().default(0),
    isTaxInclusive: boolean('is_tax_inclusive').notNull().default(true),
    isQuickItem: boolean('is_quick_item').notNull().default(false),
    isLooseItem: boolean('is_loose_item'),
    onPakkaBillByDefault: boolean('on_pakka_bill_by_default'),
    gstPending: boolean('gst_pending').notNull().default(false),
    alternateUnits: jsonb('alternate_units').$type<AlternateUnit[]>(),
    priceStats: jsonb('price_stats').$type<PriceStats>(),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    openingStock: doublePrecision('opening_stock').notNull().default(0),
    openingRate: doublePrecision('opening_rate'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('stock_items_shop_idx').on(table.shopId),
    index('stock_items_shop_tally_name_idx').on(table.shopId, table.tallyName),
  ],
);

export const parties = pgTable(
  'parties',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tallyName: text('tally_name').notNull(),
    tallyGuid: text('tally_guid'),
    role: text('role').notNull(),
    phone: text('phone'),
    gstin: text('gstin'),
    stateCode: text('state_code'),
    stateName: text('state_name'),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    group: text('tally_group'),
    openingBalance: doublePrecision('opening_balance').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('parties_shop_idx').on(table.shopId),
    index('parties_shop_tally_name_idx').on(table.shopId, table.tallyName),
  ],
);

export const globalPriceBenchmarks = pgTable(
  'global_price_benchmarks',
  {
    id: text('id').primaryKey(),
    barcode: text('barcode'),
    canonicalKey: text('canonical_key').notNull(),
    hsnCode: text('hsn_code'),
    unit: text('unit').notNull(),
    avgSellingPrice: doublePrecision('avg_selling_price').notNull(),
    minPrice: doublePrecision('min_price').notNull(),
    maxPrice: doublePrecision('max_price').notNull(),
    shopCount: integer('shop_count').notNull().default(1),
    sampleCount: integer('sample_count').notNull().default(1),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('global_price_benchmarks_barcode_idx').on(table.barcode),
    index('global_price_benchmarks_key_unit_idx').on(table.canonicalKey, table.unit),
  ],
);

export const draftBills = pgTable(
  'draft_bills',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    voucherType: text('voucher_type').notNull(),
    invoiceDate: text('invoice_date').notNull(),
    partyId: text('party_id'),
    partyName: text('party_name'),
    partyGstin: text('party_gstin'),
    partyStateCode: text('party_state_code'),
    paymentMode: text('payment_mode').notNull().default('CASH'),
    walkIn: boolean('walk_in'),
    lines: jsonb('lines').$type<InvoiceLineInput[]>().notNull().default([]),
    rawInputText: text('raw_input_text'),
    narration: text('narration'),
    status: text('status').notNull().default('DRAFT'),
    documentKind: text('document_kind'),
    deductStockOnKacha: boolean('deduct_stock_on_kacha'),
    inputSource: text('input_source'),
    batchId: text('batch_id'),
    capturedAt: text('captured_at'),
    mediaRef: text('media_ref'),
    aiLines: jsonb('ai_lines').$type<AiLineSnapshot[]>(),
    stockDeductedOnKacha: boolean('stock_deducted_on_kacha'),
    kachaBillResult: jsonb('kacha_bill_result').$type<KachaBillResult>(),
    clarificationMeta: jsonb('clarification_meta').$type<DraftClarificationMeta>(),
    sourcePhone: text('source_phone'),
    finalizedInvoiceId: text('finalized_invoice_id'),
    shortRef: integer('short_ref'),
    botMessageIds: jsonb('bot_message_ids').$type<string[]>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('draft_bills_shop_status_idx').on(table.shopId, table.status)],
);

export const invoices = pgTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    invoiceSeries: text('invoice_series').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    financialYear: text('financial_year').notNull(),
    voucherType: text('voucher_type').notNull(),
    invoiceDate: text('invoice_date').notNull(),
    partyId: text('party_id'),
    partyName: text('party_name').notNull(),
    tallyPartyName: text('tally_party_name').notNull(),
    partyGstin: text('party_gstin'),
    partyStateCode: text('party_state_code'),
    paymentMode: text('payment_mode').notNull(),
    lines: jsonb('lines').$type<InvoiceLineItem[]>().notNull(),
    gstSummary: jsonb('gst_summary').$type<GstSlabSummary[]>().notNull(),
    hsnSummary: jsonb('hsn_summary').$type<HsnSummaryRow[]>().notNull(),
    totalTaxableValue: doublePrecision('total_taxable_value').notNull(),
    totalCgst: doublePrecision('total_cgst').notNull(),
    totalSgst: doublePrecision('total_sgst').notNull(),
    totalIgst: doublePrecision('total_igst').notNull(),
    roundOff: doublePrecision('round_off').notNull(),
    grandTotal: doublePrecision('grand_total').notNull(),
    narration: text('narration'),
    clientEventId: text('client_event_id').notNull(),
    tallyGuid: text('tally_guid').notNull(),
    tallyVoucherNumber: text('tally_voucher_number'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('invoices_shop_client_event_uidx').on(table.shopId, table.clientEventId),
    uniqueIndex('invoices_shop_invoice_no_uidx').on(table.shopId, table.invoiceNumber),
    index('invoices_shop_date_idx').on(table.shopId, table.invoiceDate),
  ],
);

export const receipts = pgTable(
  'receipts',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    voucherNumber: text('voucher_number').notNull(),
    voucherDate: text('voucher_date').notNull(),
    voucherType: text('voucher_type').notNull(),
    partyId: text('party_id').notNull(),
    partyName: text('party_name').notNull(),
    tallyPartyName: text('tally_party_name').notNull(),
    amount: doublePrecision('amount').notNull(),
    paymentMode: text('payment_mode').notNull(),
    bankLedgerName: text('bank_ledger_name'),
    narration: text('narration'),
    clientEventId: text('client_event_id').notNull(),
    tallyGuid: text('tally_guid').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('receipts_shop_client_event_uidx').on(table.shopId, table.clientEventId),
    index('receipts_shop_date_idx').on(table.shopId, table.voucherDate),
  ],
);

export const stockLedgerEntries = pgTable(
  'stock_ledger_entries',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    itemId: text('item_id').notNull(),
    channel: text('channel').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    qtyDelta: doublePrecision('qty_delta').notNull(),
    unit: text('unit').notNull(),
    rate: doublePrecision('rate'),
    clientEventId: text('client_event_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('stock_ledger_shop_item_idx').on(table.shopId, table.itemId)],
);

export const partyLedgerEntries = pgTable(
  'party_ledger_entries',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    partyId: text('party_id').notNull(),
    channel: text('channel').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    amountDelta: doublePrecision('amount_delta').notNull(),
    clientEventId: text('client_event_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('party_ledger_shop_party_idx').on(table.shopId, table.partyId)],
);

export const tallySyncOutbox = pgTable(
  'tally_sync_outbox',
  {
    eventId: text('event_id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    tallyGuid: text('tally_guid').notNull(),
    status: text('status').notNull().default('PENDING'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('tally_sync_outbox_shop_status_idx').on(table.shopId, table.status)],
);

export const mergeRecords = pgTable(
  'merge_records',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    primaryId: text('primary_id').notNull(),
    duplicateId: text('duplicate_id').notNull(),
    mergedAliases: jsonb('merged_aliases').$type<string[]>().notNull().default([]),
    duplicateTallyName: text('duplicate_tally_name'),
    duplicateTallyGuid: text('duplicate_tally_guid'),
    reason: text('reason'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('merge_records_shop_idx').on(table.shopId)],
);

export const invoiceCounters = pgTable(
  'invoice_counters',
  {
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    financialYear: text('financial_year').notNull(),
    series: text('series').notNull(),
    lastSequence: integer('last_sequence').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.shopId, table.financialYear, table.series] }),
  ],
);

/** Append-only selling-price observations feeding the price database (never updated). */
export const priceObservations = pgTable(
  'price_observations',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    itemId: text('item_id').notNull(),
    canonicalKey: text('canonical_key').notNull(),
    unit: text('unit').notNull(),
    ratePaise: integer('rate_paise').notNull(),
    qtyBase: doublePrecision('qty_base').notNull(),
    source: text('source').notNull(),
    invoiceId: text('invoice_id').notNull(),
    partyId: text('party_id'),
    observedAt: text('observed_at').notNull(),
  },
  (table) => [
    index('price_observations_key_idx').on(table.canonicalKey, table.observedAt),
    index('price_observations_shop_item_idx').on(table.shopId, table.itemId),
  ],
);

/** Sales lines pulled from TallyPrime's Voucher Register (knowledge base input). */
export const tallyVoucherLines = pgTable(
  'tally_voucher_lines',
  {
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    voucherGuid: text('voucher_guid').notNull(),
    lineIndex: integer('line_index').notNull(),
    voucherDate: text('voucher_date').notNull(),
    voucherNumber: text('voucher_number').notNull(),
    partyName: text('party_name').notNull(),
    stockItemName: text('stock_item_name').notNull(),
    qty: doublePrecision('qty').notNull(),
    unit: text('unit').notNull(),
    taxablePaise: integer('taxable_paise').notNull(),
    gstSlab: doublePrecision('gst_slab'),
  },
  (table) => [
    primaryKey({ columns: [table.shopId, table.voucherGuid, table.lineIndex] }),
    index('tally_voucher_lines_shop_date_idx').on(table.shopId, table.voucherDate),
  ],
);

/** Shop-level item knowledge, rebuilt on each refresh. */
export const shopItemKnowledge = pgTable(
  'shop_item_knowledge',
  {
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    itemKey: text('item_key').notNull(),
    canonicalKey: text('canonical_key').notNull(),
    itemName: text('item_name').notNull(),
    baseUnit: text('base_unit').notNull(),
    tallyBillCount: integer('tally_bill_count').notNull(),
    kiranBillCount: integer('kiran_bill_count').notNull(),
    kiranPakkaBillCount: integer('kiran_pakka_bill_count'),
    pakkaCategory: text('pakka_category'),
    pakkaSetByKnowledge: boolean('pakka_set_by_knowledge'),
    lastSoldAt: text('last_sold_at'),
    medianRatePaise: integer('median_rate_paise'),
    p10RatePaise: integer('p10_rate_paise'),
    p90RatePaise: integer('p90_rate_paise'),
    usualGstSlab: doublePrecision('usual_gst_slab'),
    gstConsistency: doublePrecision('gst_consistency'),
    onPakkaShare: doublePrecision('on_pakka_share'),
    confidence: text('confidence').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.shopId, table.itemKey] }),
    index('shop_item_knowledge_canonical_idx').on(table.canonicalKey),
  ],
);

/** Cross-shop item knowledge, rebuilt on each refresh. Carries no shop identities. */
export const globalItemKnowledge = pgTable('global_item_knowledge', {
  canonicalKey: text('canonical_key').primaryKey(),
  itemName: text('item_name').notNull(),
  baseUnit: text('base_unit').notNull(),
  shopCount: integer('shop_count').notNull(),
  sampleCount: integer('sample_count').notNull(),
  medianRatePaise: integer('median_rate_paise'),
  p10RatePaise: integer('p10_rate_paise'),
  p90RatePaise: integer('p90_rate_paise'),
  usualGstSlab: doublePrecision('usual_gst_slab'),
  gstConsistency: doublePrecision('gst_consistency'),
  confidence: text('confidence').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** Gemini call cost log (admin tool). One row per Gemini call. */
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id').notNull(),
    at: text('at').notNull(),
    channel: text('channel').notNull(),
    model: text('model').notNull(),
    promptTokens: integer('prompt_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    costInr: doublePrecision('cost_inr').notNull(),
    voiceLogId: text('voice_log_id'),
    draftId: text('draft_id'),
  },
  (table) => [index('ai_usage_shop_at_idx').on(table.shopId, table.at)],
);

/** Learned-knowledge changes awaiting or recording owner approval. shopId null = global. */
export const knowledgeChanges = pgTable(
  'knowledge_changes',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id'),
    at: text('at').notNull(),
    kind: text('kind').notNull(),
    itemId: text('item_id'),
    before: jsonb('before').$type<unknown>(),
    after: jsonb('after').$type<unknown>(),
    evidence: jsonb('evidence').$type<unknown>(),
    status: text('status').notNull(),
    decidedAt: text('decided_at'),
  },
  (table) => [index('knowledge_changes_shop_status_idx').on(table.shopId, table.status)],
);

/** Owner reviews of recorded voice bills (feeds the replay test cases). */
export const parserReviews = pgTable(
  'parser_reviews',
  {
    id: text('id').primaryKey(),
    voiceLogId: text('voice_log_id').notNull(),
    shopId: text('shop_id').notNull(),
    reviewedAt: text('reviewed_at').notNull(),
    verdict: text('verdict').notNull(),
    expected: jsonb('expected').$type<unknown>(),
    pulledAt: text('pulled_at'),
  },
  (table) => [index('parser_reviews_shop_idx').on(table.shopId)],
);

/** Voice training log records (one row per recording or photo). Audio lives in the blob store. */
export const voiceLogRecords = pgTable(
  'voice_log_records',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id').notNull(),
    createdAt: text('created_at').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    record: jsonb('record').$type<unknown>().notNull(),
  },
  (table) => [index('voice_log_records_shop_created_idx').on(table.shopId, table.createdAt)],
);

/** Append-only labels for voice log records; the latest by `at` wins on read. */
export const voiceLogLabels = pgTable(
  'voice_log_labels',
  {
    id: text('id').primaryKey(),
    recordId: text('record_id').notNull(),
    shopId: text('shop_id').notNull(),
    at: text('at').notNull(),
    label: jsonb('label').$type<unknown>().notNull(),
  },
  (table) => [index('voice_log_labels_shop_record_idx').on(table.shopId, table.recordId)],
);

/** Append-only correction events (the shopkeeper's fixes). */
export const correctionEvents = pgTable(
  'correction_events',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id').notNull(),
    at: text('at').notNull(),
    kind: text('kind').notNull(),
    event: jsonb('event').$type<unknown>().notNull(),
  },
  (table) => [index('correction_events_shop_at_idx').on(table.shopId, table.at)],
);

export const jobs = pgTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    shopId: text('shop_id'),
    dedupeKey: text('dedupe_key'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    runAfter: text('run_after').notNull(),
    lockedUntil: text('locked_until'),
    lockedBy: text('locked_by'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [
    index('jobs_status_run_after_idx').on(table.status, table.runAfter),
    uniqueIndex('jobs_queued_dedupe_idx')
      .on(table.kind, table.dedupeKey)
      .where(sql`${table.status} = 'QUEUED' AND ${table.dedupeKey} IS NOT NULL`),
  ],
);

export const dbSchema = {
  shops,
  users,
  userShops,
  devices,
  otpCodes,
  authAttempts,
  stockItems,
  parties,
  globalPriceBenchmarks,
  draftBills,
  invoices,
  receipts,
  stockLedgerEntries,
  partyLedgerEntries,
  tallySyncOutbox,
  mergeRecords,
  invoiceCounters,
  priceObservations,
  tallyVoucherLines,
  shopItemKnowledge,
  globalItemKnowledge,
  aiUsage,
  knowledgeChanges,
  parserReviews,
  voiceLogRecords,
  voiceLogLabels,
  correctionEvents,
  jobs,
};
