import type { GlobalItemKnowledge, ItemKnowledge, TallyVoucherLine } from '@kirana/knowledge';
import { type AdminStore, PostgresAdminStore } from './adminStore.js';
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import type {
  DraftBillStatus,
  FinalizedInvoice,
  GlobalPriceBenchmark,
  GstMode,
  GstSlab,
  InvoiceChannel,
  InvoiceSeries,
  InvoiceVoucherType,
  MergeEntityType,
  MergeRecord,
  Party,
  PartyLedgerEntry,
  PartyLedgerSourceType,
  PartyRole,
  PaymentMode,
  PriceObservation,
  PriceObservationSource,
  ReceiptPaymentMode,
  ReceiptVoucher,
  ReceiptVoucherType,
  StockItem,
  StockLedgerEntry,
  StockLedgerSourceType,
  TallyCashMode,
  TallySyncEntityType,
  TallySyncEvent,
  TallySyncStatus,
} from '@kirana/shared';
import type {
  DeviceRecord,
  DraftBillRecord,
  EnqueueJobInput,
  InvoiceListFilter,
  JobRecord,
  JobStatus,
  OtpCodeRecord,
  ReceiptListFilter,
  ShopRecord,
  UserRecord,
  UserRole,
  UserShopRecord,
} from '../types.js';
import { normalizeIndianPhone } from './memory-repository.js';
import type {
  KiranRepository,
  KiranStoreOperations,
  PriceObservationQuery,
  ShopMemberRecord,
} from './repository.js';
import {
  dbSchema,
  devices,
  draftBills,
  globalPriceBenchmarks,
  invoiceCounters,
  invoices,
  jobs,
  mergeRecords,
  otpCodes,
  authAttempts,
  parties,
  partyLedgerEntries,
  priceObservations,
  globalItemKnowledge,
  shopItemKnowledge,
  tallyVoucherLines,
  receipts,
  shops,
  stockItems,
  stockLedgerEntries,
  tallySyncOutbox,
  users,
  userShops,
} from './schema.js';

type DrizzleDb = NodePgDatabase<typeof dbSchema>;
type DrizzleTx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
type QueryRunner = DrizzleDb | DrizzleTx;

function mapShopRow(row: typeof shops.$inferSelect): ShopRecord {
  return {
    id: row.id,
    name: row.name,
    tallyCompanyName: row.tallyCompanyName,
    ...(row.tallyCompanyGuid ? { tallyCompanyGuid: row.tallyCompanyGuid } : {}),
    ...(row.gstin ? { gstin: row.gstin } : {}),
    stateCode: row.stateCode,
    stateName: row.stateName,
    gstMode: row.gstMode as GstMode,
    tallyCashMode: row.tallyCashMode as TallyCashMode,
    phone: row.phone,
    ...(row.address ? { address: row.address } : {}),
    ...(row.tallyProfile ? { tallyProfile: row.tallyProfile } : {}),
    ...(row.tallySendEnabled !== null && row.tallySendEnabled !== undefined
      ? { tallySendEnabled: row.tallySendEnabled }
      : {}),
    authorizedWhatsappPhones: row.authorizedWhatsappPhones ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapUserRow(row: typeof users.$inferSelect): UserRecord {
  return {
    id: row.id,
    phone: row.phone,
    ...(row.name ? { name: row.name } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapDeviceRow(row: typeof devices.$inferSelect): DeviceRecord {
  return {
    id: row.id,
    shopId: row.shopId,
    userId: row.userId,
    deviceId: row.deviceId,
    ...(row.deviceName ? { deviceName: row.deviceName } : {}),
    role: row.role as UserRole,
    isActive: row.isActive,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
  };
}

function mapOtpRow(row: typeof otpCodes.$inferSelect): OtpCodeRecord {
  return {
    id: row.id,
    phone: row.phone,
    code: row.code,
    expiresAt: row.expiresAt,
    ...(row.consumedAt ? { consumedAt: row.consumedAt } : {}),
    createdAt: row.createdAt,
    failedAttempts: row.failedAttempts,
  };
}

function mapStockItemRow(row: typeof stockItems.$inferSelect): StockItem {
  return {
    id: row.id,
    shopId: row.shopId,
    name: row.name,
    tallyName: row.tallyName,
    ...(row.tallyGuid ? { tallyGuid: row.tallyGuid } : {}),
    ...(row.sku ? { sku: row.sku } : {}),
    ...(row.barcode ? { barcode: row.barcode } : {}),
    ...(row.hsnCode ? { hsnCode: row.hsnCode } : {}),
    gstSlab: row.gstSlab as GstSlab,
    baseUnit: row.baseUnit,
    ...(row.mrp !== null && row.mrp !== undefined ? { mrp: row.mrp } : {}),
    sellingPrice: row.sellingPrice,
    isTaxInclusive: row.isTaxInclusive,
    isQuickItem: row.isQuickItem,
    ...(row.isLooseItem !== null && row.isLooseItem !== undefined
      ? { isLooseItem: row.isLooseItem }
      : {}),
    ...(row.onPakkaBillByDefault !== null && row.onPakkaBillByDefault !== undefined
      ? { onPakkaBillByDefault: row.onPakkaBillByDefault }
      : {}),
    ...(row.gstPending ? { gstPending: true } : {}),
    ...(row.alternateUnits ? { alternateUnits: row.alternateUnits } : {}),
    ...(row.priceStats ? { priceStats: row.priceStats } : {}),
    aliases: row.aliases ?? [],
    openingStock: row.openingStock,
    ...(row.openingRate !== null && row.openingRate !== undefined
      ? { openingRate: row.openingRate }
      : {}),
  };
}

function mapPartyRow(row: typeof parties.$inferSelect): Party {
  return {
    id: row.id,
    shopId: row.shopId,
    name: row.name,
    tallyName: row.tallyName,
    ...(row.tallyGuid ? { tallyGuid: row.tallyGuid } : {}),
    role: row.role as PartyRole,
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.gstin ? { gstin: row.gstin } : {}),
    ...(row.stateCode ? { stateCode: row.stateCode } : {}),
    ...(row.stateName ? { stateName: row.stateName } : {}),
    aliases: row.aliases ?? [],
    ...(row.group ? { group: row.group } : {}),
    openingBalance: row.openingBalance,
  };
}

function mapBenchmarkRow(
  row: typeof globalPriceBenchmarks.$inferSelect,
): GlobalPriceBenchmark {
  return {
    id: row.id,
    ...(row.barcode ? { barcode: row.barcode } : {}),
    canonicalKey: row.canonicalKey,
    ...(row.hsnCode ? { hsnCode: row.hsnCode } : {}),
    unit: row.unit,
    avgSellingPrice: row.avgSellingPrice,
    minPrice: row.minPrice,
    maxPrice: row.maxPrice,
    shopCount: row.shopCount,
    sampleCount: row.sampleCount,
    updatedAt: row.updatedAt,
  };
}

function mapDraftRow(row: typeof draftBills.$inferSelect): DraftBillRecord {
  return {
    id: row.id,
    shopId: row.shopId,
    channel: row.channel as InvoiceChannel,
    voucherType: row.voucherType as InvoiceVoucherType,
    invoiceDate: row.invoiceDate,
    ...(row.partyId ? { partyId: row.partyId } : {}),
    ...(row.partyName ? { partyName: row.partyName } : {}),
    ...(row.partyGstin ? { partyGstin: row.partyGstin } : {}),
    ...(row.partyStateCode ? { partyStateCode: row.partyStateCode } : {}),
    paymentMode: row.paymentMode as PaymentMode,
    ...(row.walkIn ? { walkIn: true } : {}),
    lines: row.lines ?? [],
    ...(row.rawInputText ? { rawInputText: row.rawInputText } : {}),
    ...(row.narration ? { narration: row.narration } : {}),
    status: row.status as DraftBillStatus,
    ...(row.documentKind ? { documentKind: row.documentKind as DraftBillRecord['documentKind'] } : {}),
    ...(row.deductStockOnKacha !== null && row.deductStockOnKacha !== undefined
      ? { deductStockOnKacha: row.deductStockOnKacha }
      : {}),
    ...(row.stockDeductedOnKacha ? { stockDeductedOnKacha: true } : {}),
    ...(row.inputSource ? { inputSource: row.inputSource as DraftBillRecord['inputSource'] } : {}),
    ...(row.batchId ? { batchId: row.batchId } : {}),
    ...(row.capturedAt ? { capturedAt: row.capturedAt } : {}),
    ...(row.mediaRef ? { mediaRef: row.mediaRef } : {}),
    ...(row.aiLines ? { aiLines: row.aiLines } : {}),
    ...(row.kachaBillResult ? { kachaBillResult: row.kachaBillResult } : {}),
    ...(row.clarificationMeta ? { clarificationMeta: row.clarificationMeta } : {}),
    ...(row.sourcePhone ? { sourcePhone: row.sourcePhone } : {}),
    ...(row.finalizedInvoiceId ? { finalizedInvoiceId: row.finalizedInvoiceId } : {}),
    ...(row.shortRef !== null && row.shortRef !== undefined ? { shortRef: row.shortRef } : {}),
    ...(row.botMessageIds && row.botMessageIds.length > 0
      ? { botMessageIds: row.botMessageIds }
      : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapInvoiceRow(row: typeof invoices.$inferSelect): FinalizedInvoice {
  return {
    id: row.id,
    shopId: row.shopId,
    channel: row.channel as InvoiceChannel,
    invoiceSeries: row.invoiceSeries as InvoiceSeries,
    invoiceNumber: row.invoiceNumber,
    financialYear: row.financialYear,
    voucherType: row.voucherType as InvoiceVoucherType,
    invoiceDate: row.invoiceDate,
    ...(row.partyId ? { partyId: row.partyId } : {}),
    partyName: row.partyName,
    tallyPartyName: row.tallyPartyName,
    ...(row.partyGstin ? { partyGstin: row.partyGstin } : {}),
    ...(row.partyStateCode ? { partyStateCode: row.partyStateCode } : {}),
    paymentMode: row.paymentMode as PaymentMode,
    lines: row.lines,
    gstSummary: row.gstSummary,
    hsnSummary: row.hsnSummary,
    totalTaxableValue: row.totalTaxableValue,
    totalCgst: row.totalCgst,
    totalSgst: row.totalSgst,
    totalIgst: row.totalIgst,
    roundOff: row.roundOff,
    grandTotal: row.grandTotal,
    ...(row.narration ? { narration: row.narration } : {}),
    clientEventId: row.clientEventId,
    tallyGuid: row.tallyGuid,
    ...(row.tallyVoucherNumber ? { tallyVoucherNumber: row.tallyVoucherNumber } : {}),
    createdAt: row.createdAt,
  };
}

function mapReceiptRow(row: typeof receipts.$inferSelect): ReceiptVoucher {
  return {
    id: row.id,
    shopId: row.shopId,
    voucherNumber: row.voucherNumber,
    voucherDate: row.voucherDate,
    voucherType: row.voucherType as ReceiptVoucherType,
    partyId: row.partyId,
    partyName: row.partyName,
    tallyPartyName: row.tallyPartyName,
    amount: row.amount,
    paymentMode: row.paymentMode as ReceiptPaymentMode,
    ...(row.bankLedgerName ? { bankLedgerName: row.bankLedgerName } : {}),
    ...(row.narration ? { narration: row.narration } : {}),
    clientEventId: row.clientEventId,
    tallyGuid: row.tallyGuid,
  };
}

function mapStockLedgerRow(
  row: typeof stockLedgerEntries.$inferSelect,
): StockLedgerEntry {
  return {
    id: row.id,
    shopId: row.shopId,
    itemId: row.itemId,
    channel: row.channel as InvoiceChannel,
    sourceType: row.sourceType as StockLedgerSourceType,
    sourceId: row.sourceId,
    qtyDelta: row.qtyDelta,
    unit: row.unit,
    ...(row.rate !== null && row.rate !== undefined ? { rate: row.rate } : {}),
    clientEventId: row.clientEventId,
    createdAt: row.createdAt,
  };
}

function mapPartyLedgerRow(
  row: typeof partyLedgerEntries.$inferSelect,
): PartyLedgerEntry {
  return {
    id: row.id,
    shopId: row.shopId,
    partyId: row.partyId,
    channel: row.channel as InvoiceChannel,
    sourceType: row.sourceType as PartyLedgerSourceType,
    sourceId: row.sourceId,
    amountDelta: row.amountDelta,
    clientEventId: row.clientEventId,
    createdAt: row.createdAt,
  };
}

function mapOutboxRow(row: typeof tallySyncOutbox.$inferSelect): TallySyncEvent {
  return {
    eventId: row.eventId,
    shopId: row.shopId,
    entityType: row.entityType as TallySyncEntityType,
    entityId: row.entityId,
    tallyGuid: row.tallyGuid,
    status: row.status as TallySyncStatus,
    payload: row.payload,
    attemptCount: row.attemptCount,
    ...(row.lastError ? { lastError: row.lastError } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPriceObservationRow(
  row: typeof priceObservations.$inferSelect,
): PriceObservation {
  return {
    id: row.id,
    shopId: row.shopId,
    itemId: row.itemId,
    canonicalKey: row.canonicalKey,
    unit: row.unit,
    ratePaise: row.ratePaise,
    qtyBase: row.qtyBase,
    source: row.source as PriceObservationSource,
    invoiceId: row.invoiceId,
    ...(row.partyId ? { partyId: row.partyId } : {}),
    observedAt: row.observedAt,
  };
}

function mapTallyVoucherLineRow(row: typeof tallyVoucherLines.$inferSelect): TallyVoucherLine {
  return {
    shopId: row.shopId,
    voucherGuid: row.voucherGuid,
    lineIndex: row.lineIndex,
    voucherDate: row.voucherDate,
    voucherNumber: row.voucherNumber,
    partyName: row.partyName,
    stockItemName: row.stockItemName,
    qty: row.qty,
    unit: row.unit,
    taxablePaise: row.taxablePaise,
    ...(row.gstSlab !== null ? { gstSlab: row.gstSlab } : {}),
  };
}

function optionalNumber<T extends string>(value: number | null, key: T): Partial<Record<T, number>> {
  return value === null ? {} : ({ [key]: value } as Partial<Record<T, number>>);
}

function mapShopKnowledgeRow(row: typeof shopItemKnowledge.$inferSelect): ItemKnowledge {
  return {
    shopId: row.shopId,
    itemKey: row.itemKey,
    canonicalKey: row.canonicalKey,
    itemName: row.itemName,
    baseUnit: row.baseUnit,
    tallyBillCount: row.tallyBillCount,
    kiranBillCount: row.kiranBillCount,
    ...(row.lastSoldAt ? { lastSoldAt: row.lastSoldAt } : {}),
    ...optionalNumber(row.medianRatePaise, 'medianRatePaise'),
    ...optionalNumber(row.p10RatePaise, 'p10RatePaise'),
    ...optionalNumber(row.p90RatePaise, 'p90RatePaise'),
    ...optionalNumber(row.usualGstSlab, 'usualGstSlab'),
    ...optionalNumber(row.gstConsistency, 'gstConsistency'),
    ...optionalNumber(row.onPakkaShare, 'onPakkaShare'),
    ...optionalNumber(row.kiranPakkaBillCount, 'kiranPakkaBillCount'),
    ...(row.pakkaCategory ? { pakkaCategory: row.pakkaCategory as ItemKnowledge['pakkaCategory'] } : {}),
    ...(row.pakkaSetByKnowledge !== null ? { pakkaSetByKnowledge: row.pakkaSetByKnowledge } : {}),
    confidence: row.confidence as ItemKnowledge['confidence'],
    updatedAt: row.updatedAt,
  };
}

function mapGlobalKnowledgeRow(row: typeof globalItemKnowledge.$inferSelect): GlobalItemKnowledge {
  return {
    canonicalKey: row.canonicalKey,
    itemName: row.itemName,
    baseUnit: row.baseUnit,
    shopCount: row.shopCount,
    sampleCount: row.sampleCount,
    ...optionalNumber(row.medianRatePaise, 'medianRatePaise'),
    ...optionalNumber(row.p10RatePaise, 'p10RatePaise'),
    ...optionalNumber(row.p90RatePaise, 'p90RatePaise'),
    ...optionalNumber(row.usualGstSlab, 'usualGstSlab'),
    ...optionalNumber(row.gstConsistency, 'gstConsistency'),
    confidence: row.confidence as GlobalItemKnowledge['confidence'],
    updatedAt: row.updatedAt,
  };
}

function mapMergeRow(row: typeof mergeRecords.$inferSelect): MergeRecord {
  return {
    id: row.id,
    shopId: row.shopId,
    entityType: row.entityType as MergeEntityType,
    primaryId: row.primaryId,
    duplicateId: row.duplicateId,
    mergedAliases: row.mergedAliases ?? [],
    ...(row.duplicateTallyName ? { duplicateTallyName: row.duplicateTallyName } : {}),
    ...(row.duplicateTallyGuid ? { duplicateTallyGuid: row.duplicateTallyGuid } : {}),
    ...(row.reason ? { reason: row.reason } : {}),
    createdAt: row.createdAt,
  };
}

/** Timestamps in `jobs` are canonical ISO strings (toISOString) and compare correctly as text. */
function shortJobError(error: string): string {
  return (error.split('\n')[0] ?? '').slice(0, 200);
}

function mapJobRow(row: typeof jobs.$inferSelect): JobRecord {
  return { ...row, status: row.status as JobStatus };
}

function mapRawJobRow(r: Record<string, unknown>): JobRecord {
  return {
    id: r.id as string,
    kind: r.kind as string,
    shopId: (r.shop_id as string | null) ?? null,
    dedupeKey: (r.dedupe_key as string | null) ?? null,
    payload: r.payload as Record<string, unknown>,
    status: r.status as JobStatus,
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    runAfter: r.run_after as string,
    lockedUntil: (r.locked_until as string | null) ?? null,
    lockedBy: (r.locked_by as string | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    createdAt: r.created_at as string,
    finishedAt: (r.finished_at as string | null) ?? null,
  };
}

class PostgresStoreOperations implements KiranStoreOperations {
  constructor(protected readonly db: QueryRunner) {}

  // Background jobs (ADR 0003)
  async enqueueJob(input: EnqueueJobInput): Promise<JobRecord> {
    const now = new Date().toISOString();
    const row: typeof jobs.$inferInsert = {
      id: randomUUID(),
      kind: input.kind,
      shopId: input.shopId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      payload: input.payload,
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      runAfter: input.runAfter ?? now,
      createdAt: now,
    };
    // A QUEUED duplicate can be claimed between our insert and select, so retry a few times.
    for (let attempt = 0; attempt < 5; attempt++) {
      const [inserted] = await this.db.insert(jobs).values(row).onConflictDoNothing().returning();
      if (inserted) return mapJobRow(inserted);
      const [existing] = await this.db
        .select()
        .from(jobs)
        .where(
          and(eq(jobs.kind, input.kind), eq(jobs.dedupeKey, input.dedupeKey ?? ''), eq(jobs.status, 'QUEUED')),
        )
        .limit(1);
      if (existing) return mapJobRow(existing);
    }
    throw new Error('enqueueJob: could not insert or find the deduped job');
  }

  async claimJobs(params: {
    workerId: string;
    now: string;
    limit: number;
    leaseMs: number;
    ids?: string[];
  }): Promise<JobRecord[]> {
    if (params.ids && params.ids.length === 0) return [];
    const idFilter = params.ids
      ? sql`AND id IN (${sql.join(params.ids.map((i) => sql`${i}`), sql`, `)})`
      : sql``;
    const lockedUntil = new Date(Date.parse(params.now) + params.leaseMs).toISOString();
    const result = await this.db.execute(sql`
      UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1,
        locked_by = ${params.workerId}, locked_until = ${lockedUntil}
      WHERE id IN (
        SELECT id FROM jobs
        WHERE ((status = 'QUEUED' AND run_after <= ${params.now})
           OR (status = 'RUNNING' AND locked_until < ${params.now}))
           ${idFilter}
        ORDER BY run_after ASC
        LIMIT ${params.limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *`);
    const rows = (result.rows as Array<Record<string, unknown>>).map(mapRawJobRow);
    return rows.sort((a, b) => (a.runAfter < b.runAfter ? -1 : a.runAfter > b.runAfter ? 1 : 0));
  }

  async hasJobWithDedupe(kind: string, dedupeKey: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.kind, kind), eq(jobs.dedupeKey, dedupeKey)))
      .limit(1);
    return row !== undefined;
  }

  async completeJob(id: string, workerId: string, now: string): Promise<boolean> {
    const rows = await this.db
      .update(jobs)
      .set({ status: 'DONE', lockedBy: null, lockedUntil: null, finishedAt: now })
      .where(and(eq(jobs.id, id), eq(jobs.status, 'RUNNING'), eq(jobs.lockedBy, workerId)))
      .returning({ id: jobs.id });
    return rows.length > 0;
  }

  /** True when another QUEUED row with the same kind and dedupe key exists. */
  private async queuedTwinExists(row: { id: string; kind: string; dedupeKey: string | null }): Promise<boolean> {
    if (row.dedupeKey === null) return false;
    const [twin] = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(eq(jobs.kind, row.kind), eq(jobs.dedupeKey, row.dedupeKey), eq(jobs.status, 'QUEUED'), ne(jobs.id, row.id)),
      )
      .limit(1);
    return Boolean(twin);
  }

  async failJob(
    id: string,
    workerId: string,
    params: { now: string; error: string; retryAt: string | null },
  ): Promise<JobRecord | null> {
    const lastError = shortJobError(params.error);
    const lock = and(eq(jobs.id, id), eq(jobs.status, 'RUNNING'), eq(jobs.lockedBy, workerId));
    const [current] = await this.db.select().from(jobs).where(lock).limit(1);
    if (!current) return null;
    const finish = { status: 'DEAD', lastError, lockedBy: null, lockedUntil: null, finishedAt: params.now } as const;
    // A queued copy already covers this job: mark it DONE (superseded) instead of re-queueing.
    const superseded = { ...finish, status: 'DONE' } as const;
    if (params.retryAt === null) {
      const [row] = await this.db.update(jobs).set(finish).where(lock).returning();
      return row ? mapJobRow(row) : null;
    }
    const requeue = { status: 'QUEUED', lastError, lockedBy: null, lockedUntil: null, runAfter: params.retryAt } as const;
    let row;
    if (await this.queuedTwinExists(current)) {
      [row] = await this.db.update(jobs).set(superseded).where(lock).returning();
    } else {
      try {
        [row] = await this.db.update(jobs).set(requeue).where(lock).returning();
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error;
        [row] = await this.db.update(jobs).set(superseded).where(lock).returning();
      }
    }
    return row ? mapJobRow(row) : null;
  }

  async getJob(id: string): Promise<JobRecord | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    return row ? mapJobRow(row) : null;
  }

  async jobStats(sinceIso: string): Promise<Array<{ kind: string; status: JobStatus; count: number }>> {
    const rows = await this.db
      .select({ kind: jobs.kind, status: jobs.status, count: count() })
      .from(jobs)
      .where(sql`${jobs.createdAt} >= ${sinceIso} OR coalesce(${jobs.finishedAt}, ${jobs.createdAt}) >= ${sinceIso}`)
      .groupBy(jobs.kind, jobs.status);
    return rows.map((r) => ({ kind: r.kind, status: r.status as JobStatus, count: Number(r.count) }));
  }

  async listDeadJobs(limit: number): Promise<JobRecord[]> {
    const rows = await this.db
      .select()
      .from(jobs)
      .where(eq(jobs.status, 'DEAD'))
      .orderBy(desc(jobs.finishedAt))
      .limit(limit);
    return rows.map(mapJobRow);
  }

  async retryJob(id: string, now: string): Promise<boolean> {
    const where = and(eq(jobs.id, id), inArray(jobs.status, ['DEAD', 'FAILED']));
    const [current] = await this.db.select().from(jobs).where(where).limit(1);
    if (!current) return false;
    const superseded = { status: 'DONE', finishedAt: now, lockedBy: null, lockedUntil: null } as const;
    const requeue = { status: 'QUEUED', attempts: 0, runAfter: now, finishedAt: null, lockedBy: null, lockedUntil: null } as const;
    let rows: Array<{ id: string }>;
    if (await this.queuedTwinExists(current)) {
      rows = await this.db.update(jobs).set(superseded).where(where).returning({ id: jobs.id });
    } else {
      try {
        rows = await this.db.update(jobs).set(requeue).where(where).returning({ id: jobs.id });
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error;
        rows = await this.db.update(jobs).set(superseded).where(where).returning({ id: jobs.id });
      }
    }
    return rows.length > 0;
  }

  async pruneJobs(doneBeforeIso: string): Promise<number> {
    const rows = await this.db
      .delete(jobs)
      .where(and(eq(jobs.status, 'DONE'), lte(jobs.finishedAt, doneBeforeIso)))
      .returning({ id: jobs.id });
    return rows.length;
  }

  async pruneAuthAttempts(beforeIso: string): Promise<number> {
    const rows = await this.db.delete(authAttempts).where(lt(authAttempts.at, beforeIso)).returning({ id: authAttempts.id });
    return rows.length;
  }

  // Shops
  async getShop(shopId: string): Promise<ShopRecord | null> {
    const [row] = await this.db
      .select()
      .from(shops)
      .where(eq(shops.id, shopId))
      .limit(1);
    return row ? mapShopRow(row) : null;
  }

  async listShops(): Promise<ShopRecord[]> {
    const rows = await this.db.select().from(shops);
    return rows.map(mapShopRow);
  }

  async findShopByWhatsappPhone(phone: string): Promise<ShopRecord | null> {
    const norm = normalizeIndianPhone(phone);
    if (!norm) return null;
    const allShops = await this.listShops();
    for (const shop of allShops) {
      if (normalizeIndianPhone(shop.phone) === norm) return shop;
      if (shop.authorizedWhatsappPhones.some((p) => normalizeIndianPhone(p) === norm)) {
        return shop;
      }
    }
    return null;
  }

  async createShop(shop: ShopRecord): Promise<ShopRecord> {
    await this.db.insert(shops).values({
      id: shop.id,
      name: shop.name,
      tallyCompanyName: shop.tallyCompanyName,
      tallyCompanyGuid: shop.tallyCompanyGuid ?? null,
      gstin: shop.gstin ?? null,
      stateCode: shop.stateCode,
      stateName: shop.stateName,
      gstMode: shop.gstMode,
      tallyCashMode: shop.tallyCashMode,
      phone: shop.phone,
      address: shop.address ?? null,
      tallyProfile: shop.tallyProfile ?? null,
      tallySendEnabled: shop.tallySendEnabled ?? null,
      authorizedWhatsappPhones: shop.authorizedWhatsappPhones,
      createdAt: shop.createdAt,
      updatedAt: shop.updatedAt,
    });
    return shop;
  }

  async updateShop(
    shopId: string,
    patch: Partial<ShopRecord>,
  ): Promise<ShopRecord | null> {
    const existing = await this.getShop(shopId);
    if (!existing) return null;
    const merged: ShopRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };
    await this.db
      .update(shops)
      .set({
        name: merged.name,
        tallyCompanyName: merged.tallyCompanyName,
        tallyCompanyGuid: merged.tallyCompanyGuid ?? null,
        gstin: merged.gstin ?? null,
        stateCode: merged.stateCode,
        stateName: merged.stateName,
        gstMode: merged.gstMode,
        tallyCashMode: merged.tallyCashMode,
        phone: merged.phone,
        address: merged.address ?? null,
        tallyProfile: merged.tallyProfile ?? null,
        tallySendEnabled: merged.tallySendEnabled ?? null,
        authorizedWhatsappPhones: merged.authorizedWhatsappPhones,
        updatedAt: merged.updatedAt,
      })
      .where(eq(shops.id, shopId));
    return merged;
  }

  // Users, Shop Memberships, Devices, OTPs
  async getUserById(userId: string): Promise<UserRecord | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row ? mapUserRow(row) : null;
  }

  async getUserByPhone(phone: string): Promise<UserRecord | null> {
    const norm = normalizeIndianPhone(phone);
    const rows = await this.db.select().from(users);
    const found = rows.find((u) => normalizeIndianPhone(u.phone) === norm);
    return found ? mapUserRow(found) : null;
  }

  async upsertUser(user: UserRecord): Promise<UserRecord> {
    await this.db
      .insert(users)
      .values({
        id: user.id,
        phone: user.phone,
        name: user.name ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          phone: user.phone,
          name: user.name ?? null,
          updatedAt: user.updatedAt,
        },
      });
    return user;
  }

  async getUserShops(userId: string): Promise<UserShopRecord[]> {
    const rows = await this.db
      .select()
      .from(userShops)
      .where(eq(userShops.userId, userId))
      .orderBy(asc(userShops.createdAt), asc(userShops.shopId));
    return rows.map((r) => ({
      userId: r.userId,
      shopId: r.shopId,
      role: r.role as UserRole,
      createdAt: r.createdAt,
    }));
  }

  async deactivateUserDevices(userId: string, shopId: string): Promise<number> {
    const updated = await this.db
      .update(devices)
      .set({ isActive: false })
      .where(
        and(
          eq(devices.shopId, shopId),
          eq(devices.userId, userId),
          eq(devices.isActive, true),
        ),
      )
      .returning({ id: devices.id });
    return updated.length;
  }

  async removeUserShop(userId: string, shopId: string): Promise<boolean> {
    const removed = await this.db
      .delete(userShops)
      .where(and(eq(userShops.userId, userId), eq(userShops.shopId, shopId)))
      .returning({ userId: userShops.userId });
    return removed.length > 0;
  }

  async listShopMembers(shopId: string): Promise<ShopMemberRecord[]> {
    const rows = await this.db
      .select({
        userId: userShops.userId,
        shopId: userShops.shopId,
        role: userShops.role,
        createdAt: userShops.createdAt,
        phone: users.phone,
        name: users.name,
      })
      .from(userShops)
      .innerJoin(users, eq(users.id, userShops.userId))
      .where(eq(userShops.shopId, shopId))
      .orderBy(asc(userShops.createdAt), asc(users.phone));
    return rows.map((r) => ({
      userId: r.userId,
      shopId: r.shopId,
      role: r.role as UserRole,
      createdAt: r.createdAt,
      phone: r.phone,
      ...(r.name ? { name: r.name } : {}),
    }));
  }

  async getUserShop(userId: string, shopId: string): Promise<UserShopRecord | null> {
    const [row] = await this.db
      .select()
      .from(userShops)
      .where(and(eq(userShops.userId, userId), eq(userShops.shopId, shopId)))
      .limit(1);
    if (!row) return null;
    return {
      userId: row.userId,
      shopId: row.shopId,
      role: row.role as UserRole,
      createdAt: row.createdAt,
    };
  }

  async upsertUserShop(record: UserShopRecord): Promise<UserShopRecord> {
    await this.db
      .insert(userShops)
      .values({
        userId: record.userId,
        shopId: record.shopId,
        role: record.role,
        createdAt: record.createdAt,
      })
      .onConflictDoUpdate({
        target: [userShops.userId, userShops.shopId],
        set: { role: record.role },
      });
    return record;
  }

  async getDevice(shopId: string, deviceId: string): Promise<DeviceRecord | null> {
    const [row] = await this.db
      .select()
      .from(devices)
      .where(and(eq(devices.shopId, shopId), eq(devices.deviceId, deviceId)))
      .limit(1);
    return row ? mapDeviceRow(row) : null;
  }

  async getActivePrimaryDevice(shopId: string): Promise<DeviceRecord | null> {
    const [row] = await this.db
      .select()
      .from(devices)
      .where(
        and(
          eq(devices.shopId, shopId),
          eq(devices.role, 'PRIMARY_COUNTER'),
          eq(devices.isActive, true),
        ),
      )
      .limit(1);
    return row ? mapDeviceRow(row) : null;
  }

  async listDevices(shopId: string): Promise<DeviceRecord[]> {
    const rows = await this.db
      .select()
      .from(devices)
      .where(eq(devices.shopId, shopId));
    return rows.map(mapDeviceRow);
  }

  async upsertDevice(device: DeviceRecord): Promise<DeviceRecord> {
    await this.db
      .insert(devices)
      .values({
        id: device.id,
        shopId: device.shopId,
        userId: device.userId,
        deviceId: device.deviceId,
        deviceName: device.deviceName ?? null,
        role: device.role,
        isActive: device.isActive,
        lastSeenAt: device.lastSeenAt,
        createdAt: device.createdAt,
      })
      .onConflictDoUpdate({
        target: [devices.shopId, devices.deviceId],
        set: {
          userId: device.userId,
          deviceName: device.deviceName ?? null,
          role: device.role,
          isActive: device.isActive,
          lastSeenAt: device.lastSeenAt,
        },
      });
    return device;
  }

  async deactivatePrimaryDevices(
    shopId: string,
    exceptDeviceId?: string,
  ): Promise<void> {
    if (exceptDeviceId) {
      await this.db
        .update(devices)
        .set({ isActive: false })
        .where(
          and(
            eq(devices.shopId, shopId),
            eq(devices.role, 'PRIMARY_COUNTER'),
            sql`${devices.deviceId} <> ${exceptDeviceId}`,
          ),
        );
    } else {
      await this.db
        .update(devices)
        .set({ isActive: false })
        .where(
          and(eq(devices.shopId, shopId), eq(devices.role, 'PRIMARY_COUNTER')),
        );
    }
  }

  async createOtpCode(otp: OtpCodeRecord): Promise<OtpCodeRecord> {
    await this.db.insert(otpCodes).values({
      id: otp.id,
      phone: otp.phone,
      code: otp.code,
      expiresAt: otp.expiresAt,
      consumedAt: otp.consumedAt ?? null,
      createdAt: otp.createdAt,
    });
    return otp;
  }

  async getLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null> {
    const norm = normalizeIndianPhone(phone);
    const rows = await this.db
      .select()
      .from(otpCodes)
      .where(isNull(otpCodes.consumedAt))
      .orderBy(desc(otpCodes.createdAt));
    const found = rows.find((r) => normalizeIndianPhone(r.phone) === norm);
    return found ? mapOtpRow(found) : null;
  }

  async markOtpConsumed(otpId: string): Promise<void> {
    await this.db
      .update(otpCodes)
      .set({ consumedAt: new Date().toISOString() })
      .where(eq(otpCodes.id, otpId));
  }

  async incrementOtpFailedAttempts(otpId: string): Promise<number> {
    const [row] = await this.db
      .update(otpCodes)
      .set({ failedAttempts: sql`${otpCodes.failedAttempts} + 1` })
      .where(eq(otpCodes.id, otpId))
      .returning({ failedAttempts: otpCodes.failedAttempts });
    return row?.failedAttempts ?? 0;
  }

  async listActiveOtps(nowIso: string): Promise<OtpCodeRecord[]> {
    const rows = await this.db
      .select()
      .from(otpCodes)
      .where(and(isNull(otpCodes.consumedAt), gt(otpCodes.expiresAt, nowIso)))
      .orderBy(desc(otpCodes.createdAt));
    return rows.map(mapOtpRow);
  }

  async recordAuthAttempt(key: string, atIso: string): Promise<void> {
    await this.db.insert(authAttempts).values({ id: `auth_${randomUUID()}`, key, at: atIso });
  }

  async countAuthAttempts(key: string, sinceIso: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(authAttempts)
      .where(and(eq(authAttempts.key, key), gte(authAttempts.at, sinceIso)));
    return Number(row?.total ?? 0);
  }

  // Stock Items & Ledger
  async listStockItems(shopId: string): Promise<StockItem[]> {
    const rows = await this.db
      .select()
      .from(stockItems)
      .where(eq(stockItems.shopId, shopId));
    return rows.map(mapStockItemRow).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getStockItem(shopId: string, itemId: string): Promise<StockItem | null> {
    const [row] = await this.db
      .select()
      .from(stockItems)
      .where(and(eq(stockItems.shopId, shopId), eq(stockItems.id, itemId)))
      .limit(1);
    return row ? mapStockItemRow(row) : null;
  }

  async findStockItemByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<StockItem | null> {
    const items = await this.listStockItems(shopId);
    if (tallyGuid) {
      const byGuid = items.find((i) => i.tallyGuid === tallyGuid);
      if (byGuid) return byGuid;
    }
    const lower = tallyName.trim().toLowerCase();
    return items.find((i) => i.tallyName.trim().toLowerCase() === lower) ?? null;
  }

  async upsertStockItem(item: StockItem): Promise<StockItem> {
    const now = new Date().toISOString();
    await this.db
      .insert(stockItems)
      .values({
        id: item.id,
        shopId: item.shopId,
        name: item.name,
        tallyName: item.tallyName,
        tallyGuid: item.tallyGuid ?? null,
        sku: item.sku ?? null,
        barcode: item.barcode ?? null,
        hsnCode: item.hsnCode ?? null,
        gstSlab: item.gstSlab,
        baseUnit: item.baseUnit,
        mrp: item.mrp ?? null,
        sellingPrice: item.sellingPrice,
        isTaxInclusive: item.isTaxInclusive,
        isQuickItem: item.isQuickItem,
        isLooseItem: item.isLooseItem ?? null,
        onPakkaBillByDefault: item.onPakkaBillByDefault ?? null,
        gstPending: item.gstPending ?? false,
        alternateUnits: item.alternateUnits ?? null,
        priceStats: item.priceStats ?? null,
        aliases: item.aliases,
        openingStock: item.openingStock,
        openingRate: item.openingRate ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: stockItems.id,
        set: {
          name: item.name,
          tallyName: item.tallyName,
          tallyGuid: item.tallyGuid ?? null,
          sku: item.sku ?? null,
          barcode: item.barcode ?? null,
          hsnCode: item.hsnCode ?? null,
          gstSlab: item.gstSlab,
          baseUnit: item.baseUnit,
          mrp: item.mrp ?? null,
          sellingPrice: item.sellingPrice,
          isTaxInclusive: item.isTaxInclusive,
          isQuickItem: item.isQuickItem,
          isLooseItem: item.isLooseItem ?? null,
          onPakkaBillByDefault: item.onPakkaBillByDefault ?? null,
          gstPending: item.gstPending ?? false,
          alternateUnits: item.alternateUnits ?? null,
          priceStats: item.priceStats ?? null,
          aliases: item.aliases,
          openingStock: item.openingStock,
          openingRate: item.openingRate ?? null,
          updatedAt: now,
        },
      });
    return item;
  }

  async deleteStockItem(shopId: string, itemId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(stockItems)
      .where(and(eq(stockItems.shopId, shopId), eq(stockItems.id, itemId)))
      .returning({ id: stockItems.id });
    return deleted.length > 0;
  }

  async appendStockLedgerEntry(entry: StockLedgerEntry): Promise<StockLedgerEntry> {
    await this.db.insert(stockLedgerEntries).values({
      id: entry.id,
      shopId: entry.shopId,
      itemId: entry.itemId,
      channel: entry.channel,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      qtyDelta: entry.qtyDelta,
      unit: entry.unit,
      rate: entry.rate ?? null,
      clientEventId: entry.clientEventId,
      createdAt: entry.createdAt,
    });
    return entry;
  }

  async hasStockLedgerClientEventId(shopId: string, clientEventId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: stockLedgerEntries.id })
      .from(stockLedgerEntries)
      .where(
        and(
          eq(stockLedgerEntries.shopId, shopId),
          eq(stockLedgerEntries.clientEventId, clientEventId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async listStockLedgerEntries(
    shopId: string,
    itemId?: string,
  ): Promise<StockLedgerEntry[]> {
    const conds = [eq(stockLedgerEntries.shopId, shopId)];
    if (itemId) conds.push(eq(stockLedgerEntries.itemId, itemId));
    const rows = await this.db
      .select()
      .from(stockLedgerEntries)
      .where(and(...conds));
    return rows.map(mapStockLedgerRow);
  }

  async getStockDeltaMap(shopId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        itemId: stockLedgerEntries.itemId,
        totalDelta: sql<number>`coalesce(sum(${stockLedgerEntries.qtyDelta}), 0)`,
      })
      .from(stockLedgerEntries)
      .where(eq(stockLedgerEntries.shopId, shopId))
      .groupBy(stockLedgerEntries.itemId);
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(r.itemId, Math.round(Number(r.totalDelta) * 1000) / 1000);
    }
    return map;
  }

  async repointStockLedgerItem(
    shopId: string,
    fromItemId: string,
    toItemId: string,
  ): Promise<number> {
    const rows = await this.db
      .update(stockLedgerEntries)
      .set({ itemId: toItemId })
      .where(
        and(
          eq(stockLedgerEntries.shopId, shopId),
          eq(stockLedgerEntries.itemId, fromItemId),
        ),
      )
      .returning({ id: stockLedgerEntries.id });
    return rows.length;
  }

  // Parties & Ledger
  async listParties(shopId: string): Promise<Party[]> {
    const rows = await this.db
      .select()
      .from(parties)
      .where(eq(parties.shopId, shopId));
    return rows.map(mapPartyRow).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getParty(shopId: string, partyId: string): Promise<Party | null> {
    const [row] = await this.db
      .select()
      .from(parties)
      .where(and(eq(parties.shopId, shopId), eq(parties.id, partyId)))
      .limit(1);
    return row ? mapPartyRow(row) : null;
  }

  async findPartyByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<Party | null> {
    const list = await this.listParties(shopId);
    if (tallyGuid) {
      const byGuid = list.find((p) => p.tallyGuid === tallyGuid);
      if (byGuid) return byGuid;
    }
    const lower = tallyName.trim().toLowerCase();
    return list.find((p) => p.tallyName.trim().toLowerCase() === lower) ?? null;
  }

  async upsertParty(party: Party): Promise<Party> {
    const now = new Date().toISOString();
    await this.db
      .insert(parties)
      .values({
        id: party.id,
        shopId: party.shopId,
        name: party.name,
        tallyName: party.tallyName,
        tallyGuid: party.tallyGuid ?? null,
        role: party.role,
        phone: party.phone ?? null,
        gstin: party.gstin ?? null,
        stateCode: party.stateCode ?? null,
        stateName: party.stateName ?? null,
        aliases: party.aliases,
        group: party.group ?? null,
        openingBalance: party.openingBalance,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: parties.id,
        // Ids are global here: a clash with another shop's row must change nothing.
        setWhere: eq(parties.shopId, party.shopId),
        set: {
          name: party.name,
          tallyName: party.tallyName,
          tallyGuid: party.tallyGuid ?? null,
          role: party.role,
          phone: party.phone ?? null,
          gstin: party.gstin ?? null,
          stateCode: party.stateCode ?? null,
          stateName: party.stateName ?? null,
          aliases: party.aliases,
          group: party.group ?? null,
          openingBalance: party.openingBalance,
          updatedAt: now,
        },
      });
    return party;
  }

  async deleteParty(shopId: string, partyId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(parties)
      .where(and(eq(parties.shopId, shopId), eq(parties.id, partyId)))
      .returning({ id: parties.id });
    return deleted.length > 0;
  }

  async appendPartyLedgerEntry(entry: PartyLedgerEntry): Promise<PartyLedgerEntry> {
    await this.db.insert(partyLedgerEntries).values({
      id: entry.id,
      shopId: entry.shopId,
      partyId: entry.partyId,
      channel: entry.channel,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      amountDelta: entry.amountDelta,
      clientEventId: entry.clientEventId,
      createdAt: entry.createdAt,
    });
    return entry;
  }

  async listPartyLedgerEntries(
    shopId: string,
    partyId?: string,
  ): Promise<PartyLedgerEntry[]> {
    const conds = [eq(partyLedgerEntries.shopId, shopId)];
    if (partyId) conds.push(eq(partyLedgerEntries.partyId, partyId));
    const rows = await this.db
      .select()
      .from(partyLedgerEntries)
      .where(and(...conds));
    return rows.map(mapPartyLedgerRow);
  }

  async getPartyDeltaMap(shopId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        partyId: partyLedgerEntries.partyId,
        totalDelta: sql<number>`coalesce(sum(${partyLedgerEntries.amountDelta}), 0)`,
      })
      .from(partyLedgerEntries)
      .where(eq(partyLedgerEntries.shopId, shopId))
      .groupBy(partyLedgerEntries.partyId);
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(r.partyId, Math.round(Number(r.totalDelta) * 100) / 100);
    }
    return map;
  }

  async repointPartyLedgerParty(
    shopId: string,
    fromPartyId: string,
    toPartyId: string,
  ): Promise<number> {
    const rows = await this.db
      .update(partyLedgerEntries)
      .set({ partyId: toPartyId })
      .where(
        and(
          eq(partyLedgerEntries.shopId, shopId),
          eq(partyLedgerEntries.partyId, fromPartyId),
        ),
      )
      .returning({ id: partyLedgerEntries.id });
    return rows.length;
  }

  // Global Price Benchmarks
  async listGlobalPriceBenchmarks(): Promise<GlobalPriceBenchmark[]> {
    const rows = await this.db.select().from(globalPriceBenchmarks);
    return rows.map(mapBenchmarkRow);
  }

  async findGlobalPriceBenchmark(query: {
    barcode?: string;
    canonicalKey?: string;
    unit: string;
  }): Promise<GlobalPriceBenchmark | null> {
    const all = await this.listGlobalPriceBenchmarks();
    const unitLower = query.unit.trim().toLowerCase();
    if (query.barcode) {
      const bc = query.barcode.trim().toLowerCase();
      const hit = all.find(
        (b) =>
          b.barcode?.trim().toLowerCase() === bc &&
          b.unit.trim().toLowerCase() === unitLower,
      );
      if (hit) return hit;
    }
    if (query.canonicalKey) {
      const key = query.canonicalKey.trim().toLowerCase();
      const hit = all.find(
        (b) =>
          b.canonicalKey.trim().toLowerCase() === key &&
          b.unit.trim().toLowerCase() === unitLower,
      );
      if (hit) return hit;
    }
    return null;
  }

  async upsertGlobalPriceBenchmark(
    benchmark: GlobalPriceBenchmark,
  ): Promise<GlobalPriceBenchmark> {
    const updatedAt = benchmark.updatedAt ?? new Date().toISOString();
    await this.db
      .insert(globalPriceBenchmarks)
      .values({
        id: benchmark.id,
        barcode: benchmark.barcode ?? null,
        canonicalKey: benchmark.canonicalKey,
        hsnCode: benchmark.hsnCode ?? null,
        unit: benchmark.unit,
        avgSellingPrice: benchmark.avgSellingPrice,
        minPrice: benchmark.minPrice,
        maxPrice: benchmark.maxPrice,
        shopCount: benchmark.shopCount,
        sampleCount: benchmark.sampleCount,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: globalPriceBenchmarks.id,
        set: {
          barcode: benchmark.barcode ?? null,
          canonicalKey: benchmark.canonicalKey,
          hsnCode: benchmark.hsnCode ?? null,
          unit: benchmark.unit,
          avgSellingPrice: benchmark.avgSellingPrice,
          minPrice: benchmark.minPrice,
          maxPrice: benchmark.maxPrice,
          shopCount: benchmark.shopCount,
          sampleCount: benchmark.sampleCount,
          updatedAt,
        },
      });
    return { ...benchmark, updatedAt };
  }

  // Draft Bills
  async listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]> {
    const conds = [eq(draftBills.shopId, shopId)];
    if (filter?.status) conds.push(eq(draftBills.status, filter.status));
    if (filter?.channel) conds.push(eq(draftBills.channel, filter.channel));
    const rows = await this.db
      .select()
      .from(draftBills)
      .where(and(...conds))
      .orderBy(desc(draftBills.createdAt));
    return rows.map(mapDraftRow);
  }

  async getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null> {
    const [row] = await this.db
      .select()
      .from(draftBills)
      .where(and(eq(draftBills.shopId, shopId), eq(draftBills.id, draftId)))
      .limit(1);
    return row ? mapDraftRow(row) : null;
  }

  async getDraftForUpdate(
    shopId: string,
    draftId: string,
  ): Promise<DraftBillRecord | null> {
    const [row] = await this.db
      .select()
      .from(draftBills)
      .where(and(eq(draftBills.shopId, shopId), eq(draftBills.id, draftId)))
      .for('update')
      .limit(1);
    return row ? mapDraftRow(row) : null;
  }

  async upsertDraft(draft: DraftBillRecord): Promise<DraftBillRecord> {
    await this.db
      .insert(draftBills)
      .values({
        id: draft.id,
        shopId: draft.shopId,
        channel: draft.channel,
        voucherType: draft.voucherType,
        invoiceDate: draft.invoiceDate,
        partyId: draft.partyId ?? null,
        partyName: draft.partyName ?? null,
        partyGstin: draft.partyGstin ?? null,
        partyStateCode: draft.partyStateCode ?? null,
        paymentMode: draft.paymentMode,
        walkIn: draft.walkIn ?? null,
        lines: draft.lines,
        rawInputText: draft.rawInputText ?? null,
        narration: draft.narration ?? null,
        status: draft.status,
        documentKind: draft.documentKind ?? null,
        deductStockOnKacha: draft.deductStockOnKacha ?? null,
        inputSource: draft.inputSource ?? null,
        batchId: draft.batchId ?? null,
        capturedAt: draft.capturedAt ?? null,
        mediaRef: draft.mediaRef ?? null,
        aiLines: draft.aiLines ?? null,
        stockDeductedOnKacha: draft.stockDeductedOnKacha ?? null,
        kachaBillResult: draft.kachaBillResult ?? null,
        clarificationMeta: draft.clarificationMeta ?? null,
        sourcePhone: draft.sourcePhone ?? null,
        finalizedInvoiceId: draft.finalizedInvoiceId ?? null,
        shortRef: draft.shortRef ?? null,
        botMessageIds: draft.botMessageIds ?? null,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
      })
      .onConflictDoUpdate({
        target: draftBills.id,
        set: {
          voucherType: draft.voucherType,
          invoiceDate: draft.invoiceDate,
          partyId: draft.partyId ?? null,
          partyName: draft.partyName ?? null,
          partyGstin: draft.partyGstin ?? null,
          partyStateCode: draft.partyStateCode ?? null,
          paymentMode: draft.paymentMode,
          lines: draft.lines,
          rawInputText: draft.rawInputText ?? null,
          narration: draft.narration ?? null,
          status: draft.status,
          documentKind: draft.documentKind ?? null,
          deductStockOnKacha: draft.deductStockOnKacha ?? null,
          inputSource: draft.inputSource ?? null,
          batchId: draft.batchId ?? null,
          capturedAt: draft.capturedAt ?? null,
          mediaRef: draft.mediaRef ?? null,
          aiLines: draft.aiLines ?? null,
          stockDeductedOnKacha: draft.stockDeductedOnKacha ?? null,
          kachaBillResult: draft.kachaBillResult ?? null,
          clarificationMeta: draft.clarificationMeta ?? null,
          sourcePhone: draft.sourcePhone ?? null,
          finalizedInvoiceId: draft.finalizedInvoiceId ?? null,
          shortRef: draft.shortRef ?? null,
          botMessageIds: draft.botMessageIds ?? null,
          updatedAt: draft.updatedAt,
        },
      });
    return draft;
  }

  // Atomic Invoice Counters using SELECT ... FOR UPDATE
  async allocateSequence(
    shopId: string,
    financialYear: string,
    series: string,
  ): Promise<number> {
    const now = new Date().toISOString();
    await this.db
      .insert(invoiceCounters)
      .values({
        shopId,
        financialYear,
        series,
        lastSequence: 0,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const [counter] = await this.db
      .select()
      .from(invoiceCounters)
      .where(
        and(
          eq(invoiceCounters.shopId, shopId),
          eq(invoiceCounters.financialYear, financialYear),
          eq(invoiceCounters.series, series),
        ),
      )
      .for('update')
      .limit(1);

    const nextSeq = (counter?.lastSequence ?? 0) + 1;
    await this.db
      .update(invoiceCounters)
      .set({ lastSequence: nextSeq, updatedAt: now })
      .where(
        and(
          eq(invoiceCounters.shopId, shopId),
          eq(invoiceCounters.financialYear, financialYear),
          eq(invoiceCounters.series, series),
        ),
      );

    return nextSeq;
  }

  async ensureSequenceAtLeast(
    shopId: string,
    financialYear: string,
    series: string,
    minSequence: number,
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .insert(invoiceCounters)
      .values({
        shopId,
        financialYear,
        series,
        lastSequence: minSequence,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          invoiceCounters.shopId,
          invoiceCounters.financialYear,
          invoiceCounters.series,
        ],
        set: {
          lastSequence: sql`GREATEST(${invoiceCounters.lastSequence}, ${minSequence})`,
          updatedAt: now,
        },
      });
  }

  // Finalized Invoices
  async listInvoices(
    shopId: string,
    filter?: InvoiceListFilter,
  ): Promise<FinalizedInvoice[]> {
    const conds = [eq(invoices.shopId, shopId)];
    if (filter?.fromDate) conds.push(gte(invoices.invoiceDate, filter.fromDate));
    if (filter?.toDate) conds.push(lte(invoices.invoiceDate, filter.toDate));
    if (filter?.channel) conds.push(eq(invoices.channel, filter.channel));
    if (filter?.voucherType) conds.push(eq(invoices.voucherType, filter.voucherType));
    if (filter?.partyId) conds.push(eq(invoices.partyId, filter.partyId));

    const rows = await this.db
      .select()
      .from(invoices)
      .where(and(...conds))
      .orderBy(desc(invoices.invoiceDate), desc(invoices.createdAt));
    return rows.map(mapInvoiceRow);
  }

  async getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null> {
    const [row] = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.shopId, shopId), eq(invoices.id, invoiceId)))
      .limit(1);
    return row ? mapInvoiceRow(row) : null;
  }

  async getInvoiceByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<FinalizedInvoice | null> {
    const [row] = await this.db
      .select()
      .from(invoices)
      .where(
        and(eq(invoices.shopId, shopId), eq(invoices.clientEventId, clientEventId)),
      )
      .limit(1);
    return row ? mapInvoiceRow(row) : null;
  }

  async getInvoiceByNumber(
    shopId: string,
    invoiceNumber: string,
  ): Promise<FinalizedInvoice | null> {
    const [row] = await this.db
      .select()
      .from(invoices)
      .where(
        and(eq(invoices.shopId, shopId), eq(invoices.invoiceNumber, invoiceNumber)),
      )
      .limit(1);
    return row ? mapInvoiceRow(row) : null;
  }

  async setInvoiceTallyVoucherNumber(
    shopId: string,
    invoiceId: string,
    voucherNumber: string,
  ): Promise<void> {
    await this.db
      .update(invoices)
      .set({ tallyVoucherNumber: voucherNumber })
      .where(and(eq(invoices.shopId, shopId), eq(invoices.id, invoiceId)));
  }

  async insertInvoice(invoice: FinalizedInvoice): Promise<FinalizedInvoice> {
    await this.db.insert(invoices).values({
      id: invoice.id,
      shopId: invoice.shopId,
      channel: invoice.channel,
      invoiceSeries: invoice.invoiceSeries,
      invoiceNumber: invoice.invoiceNumber,
      financialYear: invoice.financialYear,
      voucherType: invoice.voucherType,
      invoiceDate: invoice.invoiceDate,
      partyId: invoice.partyId ?? null,
      partyName: invoice.partyName,
      tallyPartyName: invoice.tallyPartyName,
      partyGstin: invoice.partyGstin ?? null,
      partyStateCode: invoice.partyStateCode ?? null,
      paymentMode: invoice.paymentMode,
      lines: invoice.lines,
      gstSummary: invoice.gstSummary,
      hsnSummary: invoice.hsnSummary,
      totalTaxableValue: invoice.totalTaxableValue,
      totalCgst: invoice.totalCgst,
      totalSgst: invoice.totalSgst,
      totalIgst: invoice.totalIgst,
      roundOff: invoice.roundOff,
      grandTotal: invoice.grandTotal,
      narration: invoice.narration ?? null,
      clientEventId: invoice.clientEventId,
      tallyGuid: invoice.tallyGuid,
      tallyVoucherNumber: invoice.tallyVoucherNumber ?? null,
      createdAt: invoice.createdAt,
    });
    return invoice;
  }

  // Receipts
  async listReceipts(
    shopId: string,
    filter?: ReceiptListFilter,
  ): Promise<ReceiptVoucher[]> {
    const conds = [eq(receipts.shopId, shopId)];
    if (filter?.fromDate) conds.push(gte(receipts.voucherDate, filter.fromDate));
    if (filter?.toDate) conds.push(lte(receipts.voucherDate, filter.toDate));
    if (filter?.voucherType) conds.push(eq(receipts.voucherType, filter.voucherType));
    if (filter?.partyId) conds.push(eq(receipts.partyId, filter.partyId));

    const rows = await this.db
      .select()
      .from(receipts)
      .where(and(...conds))
      .orderBy(desc(receipts.voucherDate));
    return rows.map(mapReceiptRow);
  }

  async getReceipt(shopId: string, receiptId: string): Promise<ReceiptVoucher | null> {
    const [row] = await this.db
      .select()
      .from(receipts)
      .where(and(eq(receipts.shopId, shopId), eq(receipts.id, receiptId)))
      .limit(1);
    return row ? mapReceiptRow(row) : null;
  }

  async getReceiptByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<ReceiptVoucher | null> {
    const [row] = await this.db
      .select()
      .from(receipts)
      .where(
        and(eq(receipts.shopId, shopId), eq(receipts.clientEventId, clientEventId)),
      )
      .limit(1);
    return row ? mapReceiptRow(row) : null;
  }

  async insertReceipt(receipt: ReceiptVoucher): Promise<ReceiptVoucher> {
    await this.db.insert(receipts).values({
      id: receipt.id,
      shopId: receipt.shopId,
      voucherNumber: receipt.voucherNumber,
      voucherDate: receipt.voucherDate,
      voucherType: receipt.voucherType,
      partyId: receipt.partyId,
      partyName: receipt.partyName,
      tallyPartyName: receipt.tallyPartyName,
      amount: receipt.amount,
      paymentMode: receipt.paymentMode,
      bankLedgerName: receipt.bankLedgerName ?? null,
      narration: receipt.narration ?? null,
      clientEventId: receipt.clientEventId,
      tallyGuid: receipt.tallyGuid,
      createdAt: new Date().toISOString(),
    });
    return receipt;
  }

  // Tally Sync Outbox
  async enqueueTallySyncEvent(event: TallySyncEvent): Promise<TallySyncEvent> {
    await this.db.insert(tallySyncOutbox).values({
      eventId: event.eventId,
      shopId: event.shopId,
      entityType: event.entityType,
      entityId: event.entityId,
      tallyGuid: event.tallyGuid,
      status: event.status,
      payload: event.payload,
      attemptCount: event.attemptCount,
      lastError: event.lastError ?? null,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
    });
    return event;
  }

  async listTallySyncEvents(
    shopId: string,
    filter?: { status?: TallySyncStatus; entityType?: TallySyncEntityType },
  ): Promise<TallySyncEvent[]> {
    const conds = [eq(tallySyncOutbox.shopId, shopId)];
    if (filter?.status) conds.push(eq(tallySyncOutbox.status, filter.status));
    if (filter?.entityType) conds.push(eq(tallySyncOutbox.entityType, filter.entityType));

    const rows = await this.db
      .select()
      .from(tallySyncOutbox)
      .where(and(...conds));
    return rows.map(mapOutboxRow).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async updateTallySyncEventsStatus(
    shopId: string,
    eventIds: string[],
    status: TallySyncStatus,
    lastError?: string,
  ): Promise<number> {
    if (eventIds.length === 0) return 0;
    const now = new Date().toISOString();
    const updated = await this.db
      .update(tallySyncOutbox)
      .set({
        status,
        attemptCount: sql`${tallySyncOutbox.attemptCount} + 1`,
        updatedAt: now,
        ...(lastError !== undefined ? { lastError } : {}),
      })
      .where(
        and(
          eq(tallySyncOutbox.shopId, shopId),
          inArray(tallySyncOutbox.eventId, eventIds),
        ),
      )
      .returning({ eventId: tallySyncOutbox.eventId });
    return updated.length;
  }

  // Merge Records
  async addPriceObservations(observations: PriceObservation[]): Promise<number> {
    if (observations.length === 0) return 0;
    const inserted = await this.db.insert(priceObservations).values(
      observations.map((obs) => ({
        id: obs.id,
        shopId: obs.shopId,
        itemId: obs.itemId,
        canonicalKey: obs.canonicalKey,
        unit: obs.unit,
        ratePaise: obs.ratePaise,
        qtyBase: obs.qtyBase,
        source: obs.source,
        invoiceId: obs.invoiceId,
        partyId: obs.partyId ?? null,
        observedAt: obs.observedAt,
      })),
    ).onConflictDoNothing().returning({ id: priceObservations.id });
    return inserted.length;
  }

  async listPriceObservations(query: PriceObservationQuery = {}): Promise<PriceObservation[]> {
    const conds = [];
    if (query.shopId) conds.push(eq(priceObservations.shopId, query.shopId));
    if (query.itemId) conds.push(eq(priceObservations.itemId, query.itemId));
    if (query.canonicalKey) conds.push(eq(priceObservations.canonicalKey, query.canonicalKey));
    if (query.since) conds.push(gte(priceObservations.observedAt, query.since));
    const base = this.db.select().from(priceObservations);
    const filtered = conds.length > 0 ? base.where(and(...conds)) : base;
    const rows = await (query.limit !== undefined ? filtered.limit(query.limit) : filtered);
    return rows.map(mapPriceObservationRow);
  }

  // Knowledge base
  async listTallyVoucherLines(shopId: string, since?: string): Promise<TallyVoucherLine[]> {
    const conds = [eq(tallyVoucherLines.shopId, shopId)];
    if (since) conds.push(gte(tallyVoucherLines.voucherDate, since));
    const rows = await this.db
      .select()
      .from(tallyVoucherLines)
      .where(and(...conds))
      .orderBy(tallyVoucherLines.voucherDate, tallyVoucherLines.voucherGuid, tallyVoucherLines.lineIndex);
    return rows.map(mapTallyVoucherLineRow);
  }

  async upsertTallyVoucherLines(shopId: string, lines: TallyVoucherLine[]): Promise<number> {
    const CHUNK = 500;
    for (let i = 0; i < lines.length; i += CHUNK) {
      const values = lines.slice(i, i + CHUNK).map((line) => ({
        shopId,
        voucherGuid: line.voucherGuid,
        lineIndex: line.lineIndex,
        voucherDate: line.voucherDate,
        voucherNumber: line.voucherNumber,
        partyName: line.partyName,
        stockItemName: line.stockItemName,
        qty: line.qty,
        unit: line.unit,
        taxablePaise: line.taxablePaise,
        gstSlab: line.gstSlab ?? null,
      }));
      await this.db
        .insert(tallyVoucherLines)
        .values(values)
        .onConflictDoUpdate({
          target: [tallyVoucherLines.shopId, tallyVoucherLines.voucherGuid, tallyVoucherLines.lineIndex],
          set: {
            voucherDate: sql`excluded.voucher_date`,
            voucherNumber: sql`excluded.voucher_number`,
            partyName: sql`excluded.party_name`,
            stockItemName: sql`excluded.stock_item_name`,
            qty: sql`excluded.qty`,
            unit: sql`excluded.unit`,
            taxablePaise: sql`excluded.taxable_paise`,
            gstSlab: sql`excluded.gst_slab`,
          },
        });
    }
    return lines.length;
  }

  async listShopKnowledge(shopId: string): Promise<ItemKnowledge[]> {
    const rows = await this.db.select().from(shopItemKnowledge).where(eq(shopItemKnowledge.shopId, shopId));
    return rows.map(mapShopKnowledgeRow);
  }

  async replaceShopKnowledge(shopId: string, rows: ItemKnowledge[]): Promise<void> {
    // One transaction: readers never see the shop's knowledge base empty mid-replace, and a
    // failed insert rolls the delete back so the old rows stay in place.
    await this.db.transaction(async (tx) => {
      await tx.delete(shopItemKnowledge).where(eq(shopItemKnowledge.shopId, shopId));
      const CHUNK = 500;
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx.insert(shopItemKnowledge).values(
          rows.slice(i, i + CHUNK).map((row) => ({
            shopId,
            itemKey: row.itemKey,
            canonicalKey: row.canonicalKey,
            itemName: row.itemName,
            baseUnit: row.baseUnit,
            tallyBillCount: row.tallyBillCount,
            kiranBillCount: row.kiranBillCount,
            lastSoldAt: row.lastSoldAt ?? null,
            medianRatePaise: row.medianRatePaise ?? null,
            p10RatePaise: row.p10RatePaise ?? null,
            p90RatePaise: row.p90RatePaise ?? null,
            usualGstSlab: row.usualGstSlab ?? null,
            gstConsistency: row.gstConsistency ?? null,
            onPakkaShare: row.onPakkaShare ?? null,
            kiranPakkaBillCount: row.kiranPakkaBillCount ?? null,
            pakkaCategory: row.pakkaCategory ?? null,
            pakkaSetByKnowledge: row.pakkaSetByKnowledge ?? null,
            confidence: row.confidence,
            updatedAt: row.updatedAt,
          })),
        );
      }
    });
  }

  async listGlobalKnowledge(canonicalKeys?: string[]): Promise<GlobalItemKnowledge[]> {
    const base = this.db.select().from(globalItemKnowledge);
    const rows = await (canonicalKeys
      ? canonicalKeys.length === 0
        ? Promise.resolve([])
        : base.where(inArray(globalItemKnowledge.canonicalKey, canonicalKeys))
      : base);
    return rows.map(mapGlobalKnowledgeRow);
  }

  async replaceGlobalKnowledge(rows: GlobalItemKnowledge[]): Promise<void> {
    // Same as replaceShopKnowledge: delete and insert commit together or not at all.
    await this.db.transaction(async (tx) => {
      await tx.delete(globalItemKnowledge);
      const CHUNK = 500;
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx.insert(globalItemKnowledge).values(
          rows.slice(i, i + CHUNK).map((row) => ({
            canonicalKey: row.canonicalKey,
            itemName: row.itemName,
            baseUnit: row.baseUnit,
            shopCount: row.shopCount,
            sampleCount: row.sampleCount,
            medianRatePaise: row.medianRatePaise ?? null,
            p10RatePaise: row.p10RatePaise ?? null,
            p90RatePaise: row.p90RatePaise ?? null,
            usualGstSlab: row.usualGstSlab ?? null,
            gstConsistency: row.gstConsistency ?? null,
            confidence: row.confidence,
            updatedAt: row.updatedAt,
          })),
        );
      }
    });
  }

  async insertMergeRecord(record: MergeRecord): Promise<MergeRecord> {
    await this.db.insert(mergeRecords).values({
      id: record.id,
      shopId: record.shopId,
      entityType: record.entityType,
      primaryId: record.primaryId,
      duplicateId: record.duplicateId,
      mergedAliases: record.mergedAliases,
      duplicateTallyName: record.duplicateTallyName ?? null,
      duplicateTallyGuid: record.duplicateTallyGuid ?? null,
      reason: record.reason ?? null,
      createdAt: record.createdAt,
    });
    return record;
  }

  async listMergeRecords(shopId: string): Promise<MergeRecord[]> {
    const rows = await this.db
      .select()
      .from(mergeRecords)
      .where(eq(mergeRecords.shopId, shopId));
    return rows.map(mapMergeRow);
  }
}

// Same relative path from src/db (tsx) and dist/db (built).
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * Production PostgreSQL + Drizzle ORM implementation of `KiranRepository`.
 * Uses SQL transactions + `SELECT ... FOR UPDATE` on `invoice_counters` and `draft_bills`
 * for atomic sequential GST numbering and race-free App <-> WhatsApp draft finalization.
 */
export class PostgresRepository
  extends PostgresStoreOperations
  implements KiranRepository
{
  private readonly pool: Pool;
  private readonly rootDb: DrizzleDb;

  /**
   * @param onClose extra cleanup run by `close()` after the pool ends (e.g. stopping the
   *   on-disk PGlite server for `DATABASE_URL=file:`).
   */
  constructor(
    connectionStringOrPool: string | Pool,
    private readonly onClose?: () => Promise<void>,
  ) {
    const pool =
      typeof connectionStringOrPool === 'string'
        ? new Pool({ connectionString: connectionStringOrPool })
        : connectionStringOrPool;
    const db = drizzle(pool, { schema: dbSchema });
    super(db);
    this.pool = pool;
    this.rootDb = db;
  }

  /** The Drizzle handle, for stores that live in the same database (voice log, correction log). */
  database(): DrizzleDb {
    return this.rootDb;
  }

  /** Admin tables (ai_usage, knowledge_changes, parser_reviews) on this same database. */
  createAdminStore(): AdminStore {
    return new PostgresAdminStore(this.rootDb);
  }

  async withShopTransaction<T>(
    shopId: string,
    fn: (tx: KiranStoreOperations) => Promise<T>,
  ): Promise<T> {
    return this.rootDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${shopId}))`);
      const txStore = new PostgresStoreOperations(tx);
      return fn(txStore);
    });
  }

  /**
   * Creates or upgrades the database tables by applying the SQL migrations in
   * `apps/api/drizzle` (generated by `npm run db:generate`). Safe to call on
   * every start: already-applied migrations are skipped.
   */
  async migrate(): Promise<void> {
    await migrate(this.rootDb, { migrationsFolder: MIGRATIONS_FOLDER });
  }

  async ping(): Promise<void> {
    await this.rootDb.execute(sql`select 1`);
  }

  async close(): Promise<void> {
    await this.pool.end();
    await this.onClose?.();
  }
}
