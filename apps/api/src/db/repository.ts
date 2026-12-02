import type {
  DraftBillStatus,
  FinalizedInvoice,
  GlobalPriceBenchmark,
  InvoiceChannel,
  MergeRecord,
  Party,
  PartyLedgerEntry,
  PriceObservation,
  ReceiptVoucher,
  StockItem,
  StockLedgerEntry,
  TallySyncEntityType,
  TallySyncEvent,
  TallySyncStatus,
} from '@kirana/shared';
import type {
  GlobalItemKnowledge,
  ItemKnowledge,
  TallyVoucherLine,
} from '@kirana/knowledge';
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
  UserShopRecord,
} from '../types.js';

/** A shop membership with the member's phone and name (for the admin tool). */
export interface ShopMemberRecord extends UserShopRecord {
  phone: string;
  name?: string;
}

export interface PriceObservationQuery {
  shopId?: string;
  itemId?: string;
  canonicalKey?: string;
  /** ISO timestamp; only observations at or after this time. */
  since?: string;
  limit?: number;
}

/**
 * Persistence operations available both directly on `KiranRepository` and inside
 * an exclusive per-shop transaction (`KiranRepository.withShopTransaction`).
 */
export interface KiranStoreOperations {
  // Shops
  getShop(shopId: string): Promise<ShopRecord | null>;
  listShops(): Promise<ShopRecord[]>;
  findShopByWhatsappPhone(phone: string): Promise<ShopRecord | null>;
  createShop(shop: ShopRecord): Promise<ShopRecord>;
  updateShop(shopId: string, patch: Partial<ShopRecord>): Promise<ShopRecord | null>;

  // Users, Shop Memberships, Devices, OTPs
  getUserById(userId: string): Promise<UserRecord | null>;
  getUserByPhone(phone: string): Promise<UserRecord | null>;
  upsertUser(user: UserRecord): Promise<UserRecord>;
  getUserShops(userId: string): Promise<UserShopRecord[]>;
  getUserShop(userId: string, shopId: string): Promise<UserShopRecord | null>;
  upsertUserShop(record: UserShopRecord): Promise<UserShopRecord>;
  /** Deletes one membership; false when the user was not a member of the shop. */
  removeUserShop(userId: string, shopId: string): Promise<boolean>;
  listShopMembers(shopId: string): Promise<ShopMemberRecord[]>;
  /** Deactivates every device the user has in the shop; returns how many were active. */
  deactivateUserDevices(userId: string, shopId: string): Promise<number>;
  getDevice(shopId: string, deviceId: string): Promise<DeviceRecord | null>;
  getActivePrimaryDevice(shopId: string): Promise<DeviceRecord | null>;
  listDevices(shopId: string): Promise<DeviceRecord[]>;
  upsertDevice(device: DeviceRecord): Promise<DeviceRecord>;
  deactivatePrimaryDevices(shopId: string, exceptDeviceId?: string): Promise<void>;
  createOtpCode(otp: OtpCodeRecord): Promise<OtpCodeRecord>;
  getLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null>;
  markOtpConsumed(otpId: string): Promise<void>;
  /** Adds one wrong guess to a code and returns the new count. */
  incrementOtpFailedAttempts(otpId: string): Promise<number>;
  /** Codes not consumed and not yet expired at `nowIso` (locked codes are the caller's to drop). */
  listActiveOtps(nowIso: string): Promise<OtpCodeRecord[]>;

  // Login rate limits
  recordAuthAttempt(key: string, atIso: string): Promise<void>;
  countAuthAttempts(key: string, sinceIso: string): Promise<number>;

  // Stock Items & Append-Only Stock Ledger
  listStockItems(shopId: string): Promise<StockItem[]>;
  getStockItem(shopId: string, itemId: string): Promise<StockItem | null>;
  findStockItemByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<StockItem | null>;
  upsertStockItem(item: StockItem): Promise<StockItem>;
  deleteStockItem(shopId: string, itemId: string): Promise<boolean>;
  appendStockLedgerEntry(entry: StockLedgerEntry): Promise<StockLedgerEntry>;
  listStockLedgerEntries(shopId: string, itemId?: string): Promise<StockLedgerEntry[]>;
  /** True when a stock ledger row with this clientEventId exists (used for kacha-slip idempotency). */
  hasStockLedgerClientEventId(shopId: string, clientEventId: string): Promise<boolean>;
  getStockDeltaMap(shopId: string): Promise<Map<string, number>>;
  repointStockLedgerItem(
    shopId: string,
    fromItemId: string,
    toItemId: string,
  ): Promise<number>;

  // Parties & Append-Only Party Ledger
  listParties(shopId: string): Promise<Party[]>;
  getParty(shopId: string, partyId: string): Promise<Party | null>;
  findPartyByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<Party | null>;
  upsertParty(party: Party): Promise<Party>;
  deleteParty(shopId: string, partyId: string): Promise<boolean>;
  appendPartyLedgerEntry(entry: PartyLedgerEntry): Promise<PartyLedgerEntry>;
  listPartyLedgerEntries(shopId: string, partyId?: string): Promise<PartyLedgerEntry[]>;
  getPartyDeltaMap(shopId: string): Promise<Map<string, number>>;
  repointPartyLedgerParty(
    shopId: string,
    fromPartyId: string,
    toPartyId: string,
  ): Promise<number>;

  // Anonymized Cross-Shop Price Benchmarks
  listGlobalPriceBenchmarks(): Promise<GlobalPriceBenchmark[]>;
  findGlobalPriceBenchmark(query: {
    barcode?: string;
    canonicalKey?: string;
    unit: string;
  }): Promise<GlobalPriceBenchmark | null>;
  upsertGlobalPriceBenchmark(
    benchmark: GlobalPriceBenchmark,
  ): Promise<GlobalPriceBenchmark>;

  // Append-Only Selling-Price Observations (price database)
  /** Appends observations; an id already stored is skipped. Returns how many were newly added. */
  addPriceObservations(observations: PriceObservation[]): Promise<number>;
  listPriceObservations(query?: PriceObservationQuery): Promise<PriceObservation[]>;

  // Knowledge base: Tally sales lines (idempotent by voucher GUID + line index), shop and global item knowledge
  listTallyVoucherLines(shopId: string, since?: string): Promise<TallyVoucherLine[]>;
  upsertTallyVoucherLines(shopId: string, lines: TallyVoucherLine[]): Promise<number>;
  listShopKnowledge(shopId: string): Promise<ItemKnowledge[]>;
  replaceShopKnowledge(shopId: string, rows: ItemKnowledge[]): Promise<void>;
  listGlobalKnowledge(canonicalKeys?: string[]): Promise<GlobalItemKnowledge[]>;
  replaceGlobalKnowledge(rows: GlobalItemKnowledge[]): Promise<void>;

  // Draft Bills
  listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]>;
  getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null>;
  getDraftForUpdate(shopId: string, draftId: string): Promise<DraftBillRecord | null>;
  upsertDraft(draft: DraftBillRecord): Promise<DraftBillRecord>;

  // Atomic Invoice / Voucher Sequence Counters
  allocateSequence(
    shopId: string,
    financialYear: string,
    series: string,
  ): Promise<number>;
  ensureSequenceAtLeast(
    shopId: string,
    financialYear: string,
    series: string,
    minSequence: number,
  ): Promise<void>;

  // Finalized Invoices
  listInvoices(shopId: string, filter?: InvoiceListFilter): Promise<FinalizedInvoice[]>;
  getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null>;
  getInvoiceByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<FinalizedInvoice | null>;
  getInvoiceByNumber(
    shopId: string,
    invoiceNumber: string,
  ): Promise<FinalizedInvoice | null>;
  insertInvoice(invoice: FinalizedInvoice): Promise<FinalizedInvoice>;
  /** Records the Tally voucher number (e.g. "921") of a Kiran invoice once it is matched in Tally. */
  setInvoiceTallyVoucherNumber(
    shopId: string,
    invoiceId: string,
    voucherNumber: string,
  ): Promise<void>;

  // Receipts & Payments
  listReceipts(shopId: string, filter?: ReceiptListFilter): Promise<ReceiptVoucher[]>;
  getReceipt(shopId: string, receiptId: string): Promise<ReceiptVoucher | null>;
  getReceiptByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<ReceiptVoucher | null>;
  insertReceipt(receipt: ReceiptVoucher): Promise<ReceiptVoucher>;

  // Durable Tally Sync Outbox
  enqueueTallySyncEvent(event: TallySyncEvent): Promise<TallySyncEvent>;
  listTallySyncEvents(
    shopId: string,
    filter?: { status?: TallySyncStatus; entityType?: TallySyncEntityType },
  ): Promise<TallySyncEvent[]>;
  updateTallySyncEventsStatus(
    shopId: string,
    eventIds: string[],
    status: TallySyncStatus,
    lastError?: string,
  ): Promise<number>;

  // Audit Merge Records
  insertMergeRecord(record: MergeRecord): Promise<MergeRecord>;
  listMergeRecords(shopId: string): Promise<MergeRecord[]>;

  // Background jobs (ADR 0003). Enqueue is here so it joins the caller's transaction.
  /** Queues a job; a dedupe hit returns the existing QUEUED row. */
  enqueueJob(input: EnqueueJobInput): Promise<JobRecord>;
}

export interface KiranRepository extends KiranStoreOperations {
  /**
   * Executes `fn` inside a serialized per-shop transaction (PostgreSQL `BEGIN ... COMMIT`
   * with row-level `FOR UPDATE` locking, or per-shop async mutex in `MemoryRepository`).
   */
  withShopTransaction<T>(
    shopId: string,
    fn: (tx: KiranStoreOperations) => Promise<T>,
  ): Promise<T>;

  /** Claims due QUEUED jobs and RUNNING jobs whose lease expired; increments attempts. */
  claimJobs(params: {
    workerId: string;
    now: string;
    limit: number;
    leaseMs: number;
    /** Only these jobs (still subject to the due / expired-lease rule). */
    ids?: string[];
  }): Promise<JobRecord[]>;
  /** True when a job of this kind and dedupe key exists in any status. */
  hasJobWithDedupe(kind: string, dedupeKey: string): Promise<boolean>;
  /** Marks DONE, only while still locked by `workerId`. */
  completeJob(id: string, workerId: string, now: string): Promise<boolean>;
  /** Back to QUEUED at `retryAt`, or DEAD when `retryAt` is null. Null if not locked by `workerId`. */
  failJob(
    id: string,
    workerId: string,
    params: { now: string; error: string; retryAt: string | null },
  ): Promise<JobRecord | null>;
  getJob(id: string): Promise<JobRecord | null>;
  jobStats(sinceIso: string): Promise<Array<{ kind: string; status: JobStatus; count: number }>>;
  listDeadJobs(limit: number): Promise<JobRecord[]>;
  /** DEAD/FAILED -> QUEUED with attempts 0. */
  retryJob(id: string, now: string): Promise<boolean>;
  /** Deletes DONE jobs finished before the cut-off. */
  pruneJobs(doneBeforeIso: string): Promise<number>;
  /** Deletes login-attempt rows recorded before this instant; returns how many. */
  pruneAuthAttempts(beforeIso: string): Promise<number>;

  /** Releases database connections or resources. */
  close(): Promise<void>;

  /** Resolves when the database answers; throws when it cannot be reached (used by /ready). */
  ping(): Promise<void>;
}
