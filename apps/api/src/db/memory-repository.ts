import { round3 } from '@kirana/shared';
import type {
  GlobalItemKnowledge,
  ItemKnowledge,
  TallyVoucherLine,
} from '@kirana/knowledge';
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
import { randomUUID } from 'node:crypto';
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
import type {
  KiranRepository,
  KiranStoreOperations,
  PriceObservationQuery,
  ShopMemberRecord,
} from './repository.js';

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}


function round2(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 100) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

interface MemoryState {
  shops: Map<string, ShopRecord>;
  users: Map<string, UserRecord>;
  userShops: Map<string, UserShopRecord>; // `${userId}::${shopId}`
  devices: Map<string, DeviceRecord>; // `${shopId}::${deviceId}`
  otpCodes: OtpCodeRecord[];
  authAttempts: Array<{ id: string; key: string; at: string }>;
  stockItems: Map<string, StockItem>; // `${shopId}::${itemId}`
  parties: Map<string, Party>; // `${shopId}::${partyId}`
  globalBenchmarks: Map<string, GlobalPriceBenchmark>;
  drafts: Map<string, DraftBillRecord>; // `${shopId}::${draftId}`
  invoiceCounters: Map<string, number>; // `${shopId}::${fy}::${series}`
  invoices: Map<string, FinalizedInvoice>; // `${shopId}::${invoiceId}`
  receipts: Map<string, ReceiptVoucher>; // `${shopId}::${receiptId}`
  stockLedger: StockLedgerEntry[];
  partyLedger: PartyLedgerEntry[];
  tallyOutbox: Map<string, TallySyncEvent>; // eventId
  mergeRecords: MergeRecord[];
  priceObservations: PriceObservation[];
  tallyVoucherLines: Map<string, TallyVoucherLine>; // `${shopId}::${voucherGuid}::${lineIndex}`
  shopKnowledge: Map<string, ItemKnowledge>; // `${shopId}::${itemKey}`
  globalKnowledge: Map<string, GlobalItemKnowledge>; // canonicalKey
  jobs: Map<string, JobRecord>; // id
}

function cloneState(state: MemoryState): MemoryState {
  return {
    shops: structuredClone(state.shops),
    users: structuredClone(state.users),
    userShops: structuredClone(state.userShops),
    devices: structuredClone(state.devices),
    otpCodes: structuredClone(state.otpCodes),
    authAttempts: structuredClone(state.authAttempts),
    stockItems: structuredClone(state.stockItems),
    parties: structuredClone(state.parties),
    globalBenchmarks: structuredClone(state.globalBenchmarks),
    drafts: structuredClone(state.drafts),
    invoiceCounters: new Map(state.invoiceCounters),
    invoices: structuredClone(state.invoices),
    receipts: structuredClone(state.receipts),
    stockLedger: structuredClone(state.stockLedger),
    partyLedger: structuredClone(state.partyLedger),
    tallyOutbox: structuredClone(state.tallyOutbox),
    mergeRecords: structuredClone(state.mergeRecords),
    priceObservations: structuredClone(state.priceObservations),
    tallyVoucherLines: structuredClone(state.tallyVoucherLines),
    shopKnowledge: structuredClone(state.shopKnowledge),
    globalKnowledge: structuredClone(state.globalKnowledge),
    jobs: structuredClone(state.jobs),
  };
}

function createEmptyState(): MemoryState {
  return {
    shops: new Map(),
    users: new Map(),
    userShops: new Map(),
    devices: new Map(),
    otpCodes: [],
    authAttempts: [],
    stockItems: new Map(),
    parties: new Map(),
    globalBenchmarks: new Map(),
    drafts: new Map(),
    invoiceCounters: new Map(),
    invoices: new Map(),
    receipts: new Map(),
    stockLedger: [],
    partyLedger: [],
    tallyOutbox: new Map(),
    mergeRecords: [],
    priceObservations: [],
    tallyVoucherLines: new Map(),
    shopKnowledge: new Map(),
    globalKnowledge: new Map(),
    jobs: new Map(),
  };
}

class MemoryStoreOperations implements KiranStoreOperations {
  constructor(private readonly getState: () => MemoryState) {}

  private get s(): MemoryState {
    return this.getState();
  }

  // Background jobs
  async enqueueJob(input: EnqueueJobInput): Promise<JobRecord> {
    const dedupeKey = input.dedupeKey ?? null;
    if (dedupeKey !== null) {
      for (const j of this.s.jobs.values()) {
        if (j.kind === input.kind && j.dedupeKey === dedupeKey && j.status === 'QUEUED') {
          return structuredClone(j);
        }
      }
    }
    const now = new Date().toISOString();
    const job: JobRecord = {
      id: randomUUID(),
      kind: input.kind,
      shopId: input.shopId ?? null,
      dedupeKey,
      payload: structuredClone(input.payload),
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      runAfter: input.runAfter ?? now,
      lockedUntil: null,
      lockedBy: null,
      lastError: null,
      createdAt: now,
      finishedAt: null,
    };
    this.s.jobs.set(job.id, job);
    return structuredClone(job);
  }

  async claimJobs(params: {
    workerId: string;
    now: string;
    limit: number;
    leaseMs: number;
    ids?: string[];
  }): Promise<JobRecord[]> {
    const only = params.ids ? new Set(params.ids) : null;
    const due = Array.from(this.s.jobs.values())
      .filter(
        (j) =>
          (!only || only.has(j.id)) &&
          ((j.status === 'QUEUED' && j.runAfter <= params.now) ||
          (j.status === 'RUNNING' && j.lockedUntil !== null && j.lockedUntil < params.now)),
      )
      .sort((a, b) => (a.runAfter < b.runAfter ? -1 : a.runAfter > b.runAfter ? 1 : 0))
      .slice(0, params.limit);
    const lockedUntil = new Date(Date.parse(params.now) + params.leaseMs).toISOString();
    for (const j of due) {
      j.status = 'RUNNING';
      j.attempts += 1;
      j.lockedBy = params.workerId;
      j.lockedUntil = lockedUntil;
    }
    return due.map((j) => structuredClone(j));
  }

  async hasJobWithDedupe(kind: string, dedupeKey: string): Promise<boolean> {
    for (const j of this.s.jobs.values()) if (j.kind === kind && j.dedupeKey === dedupeKey) return true;
    return false;
  }

  async completeJob(id: string, workerId: string, now: string): Promise<boolean> {
    const j = this.s.jobs.get(id);
    if (!j || j.status !== 'RUNNING' || j.lockedBy !== workerId) return false;
    j.status = 'DONE';
    j.lockedBy = null;
    j.lockedUntil = null;
    j.finishedAt = now;
    return true;
  }

  async failJob(
    id: string,
    workerId: string,
    params: { now: string; error: string; retryAt: string | null },
  ): Promise<JobRecord | null> {
    const j = this.s.jobs.get(id);
    if (!j || j.status !== 'RUNNING' || j.lockedBy !== workerId) return null;
    j.lastError = (params.error.split('\n')[0] ?? '').slice(0, 200);
    j.lockedBy = null;
    j.lockedUntil = null;
    if (params.retryAt === null) {
      j.status = 'DEAD';
      j.finishedAt = params.now;
    } else if (this.hasQueuedTwin(j)) {
      // A queued copy already covers this job: superseded.
      j.status = 'DONE';
      j.finishedAt = params.now;
    } else {
      j.status = 'QUEUED';
      j.runAfter = params.retryAt;
    }
    return structuredClone(j);
  }

  private hasQueuedTwin(job: JobRecord): boolean {
    if (job.dedupeKey === null) return false;
    for (const o of this.s.jobs.values()) {
      if (o.id !== job.id && o.kind === job.kind && o.dedupeKey === job.dedupeKey && o.status === 'QUEUED') return true;
    }
    return false;
  }

  async getJob(id: string): Promise<JobRecord | null> {
    const j = this.s.jobs.get(id);
    return j ? structuredClone(j) : null;
  }

  async jobStats(sinceIso: string): Promise<Array<{ kind: string; status: JobStatus; count: number }>> {
    const counts = new Map<string, { kind: string; status: JobStatus; count: number }>();
    for (const j of this.s.jobs.values()) {
      if (j.createdAt < sinceIso && (j.finishedAt ?? j.createdAt) < sinceIso) continue;
      const key = `${j.kind}::${j.status}`;
      const row = counts.get(key) ?? { kind: j.kind, status: j.status, count: 0 };
      row.count += 1;
      counts.set(key, row);
    }
    return Array.from(counts.values());
  }

  async listDeadJobs(limit: number): Promise<JobRecord[]> {
    return Array.from(this.s.jobs.values())
      .filter((j) => j.status === 'DEAD')
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
      .slice(0, limit)
      .map((j) => structuredClone(j));
  }

  async retryJob(id: string, now: string): Promise<boolean> {
    const j = this.s.jobs.get(id);
    if (!j || (j.status !== 'DEAD' && j.status !== 'FAILED')) return false;
    j.lockedBy = null;
    j.lockedUntil = null;
    if (this.hasQueuedTwin(j)) {
      j.status = 'DONE';
      j.finishedAt = now;
      return true;
    }
    j.status = 'QUEUED';
    j.attempts = 0;
    j.runAfter = now;
    j.finishedAt = null;
    j.lockedBy = null;
    j.lockedUntil = null;
    return true;
  }

  async pruneJobs(doneBeforeIso: string): Promise<number> {
    let n = 0;
    for (const [id, j] of this.s.jobs) {
      if (j.status === 'DONE' && j.finishedAt !== null && j.finishedAt <= doneBeforeIso) {
        this.s.jobs.delete(id);
        n += 1;
      }
    }
    return n;
  }

  async pruneAuthAttempts(beforeIso: string): Promise<number> {
    const before = this.s.authAttempts.length;
    this.s.authAttempts = this.s.authAttempts.filter((a) => a.at >= beforeIso);
    return before - this.s.authAttempts.length;
  }

  // Shops
  async getShop(shopId: string): Promise<ShopRecord | null> {
    const shop = this.s.shops.get(shopId);
    return shop ? structuredClone(shop) : null;
  }

  async listShops(): Promise<ShopRecord[]> {
    return Array.from(this.s.shops.values()).map((s) => structuredClone(s));
  }

  async findShopByWhatsappPhone(phone: string): Promise<ShopRecord | null> {
    const norm = normalizeIndianPhone(phone);
    if (!norm) return null;
    for (const shop of this.s.shops.values()) {
      if (normalizeIndianPhone(shop.phone) === norm) {
        return structuredClone(shop);
      }
      if (
        shop.authorizedWhatsappPhones.some((p) => normalizeIndianPhone(p) === norm)
      ) {
        return structuredClone(shop);
      }
    }
    return null;
  }

  async createShop(shop: ShopRecord): Promise<ShopRecord> {
    const copy = structuredClone(shop);
    this.s.shops.set(copy.id, copy);
    return structuredClone(copy);
  }

  async updateShop(
    shopId: string,
    patch: Partial<ShopRecord>,
  ): Promise<ShopRecord | null> {
    const existing = this.s.shops.get(shopId);
    if (!existing) return null;
    const updated: ShopRecord = {
      ...existing,
      ...structuredClone(patch),
      id: existing.id,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };
    this.s.shops.set(shopId, updated);
    return structuredClone(updated);
  }

  // Users, Shop Memberships, Devices, OTPs
  async getUserById(userId: string): Promise<UserRecord | null> {
    const user = this.s.users.get(userId);
    return user ? structuredClone(user) : null;
  }

  async getUserByPhone(phone: string): Promise<UserRecord | null> {
    const norm = normalizeIndianPhone(phone);
    for (const user of this.s.users.values()) {
      if (normalizeIndianPhone(user.phone) === norm) {
        return structuredClone(user);
      }
    }
    return null;
  }

  async upsertUser(user: UserRecord): Promise<UserRecord> {
    const copy = structuredClone(user);
    this.s.users.set(copy.id, copy);
    return structuredClone(copy);
  }

  async getUserShops(userId: string): Promise<UserShopRecord[]> {
    const out: UserShopRecord[] = [];
    for (const rec of this.s.userShops.values()) {
      if (rec.userId === userId) out.push(structuredClone(rec));
    }
    // Same order as Postgres: oldest membership first, then shopId (so "first" is deterministic).
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.shopId.localeCompare(b.shopId));
  }

  async getUserShop(userId: string, shopId: string): Promise<UserShopRecord | null> {
    const rec = this.s.userShops.get(`${userId}::${shopId}`);
    return rec ? structuredClone(rec) : null;
  }

  async upsertUserShop(record: UserShopRecord): Promise<UserShopRecord> {
    const copy = structuredClone(record);
    this.s.userShops.set(`${copy.userId}::${copy.shopId}`, copy);
    return structuredClone(copy);
  }

  async removeUserShop(userId: string, shopId: string): Promise<boolean> {
    return this.s.userShops.delete(`${userId}::${shopId}`);
  }

  async listShopMembers(shopId: string): Promise<ShopMemberRecord[]> {
    const out: ShopMemberRecord[] = [];
    for (const rec of this.s.userShops.values()) {
      if (rec.shopId !== shopId) continue;
      const user = this.s.users.get(rec.userId);
      if (!user) continue;
      out.push({
        ...structuredClone(rec),
        phone: user.phone,
        ...(user.name ? { name: user.name } : {}),
      });
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.phone.localeCompare(b.phone));
  }

  async deactivateUserDevices(userId: string, shopId: string): Promise<number> {
    let count = 0;
    for (const dev of this.s.devices.values()) {
      if (dev.shopId === shopId && dev.userId === userId && dev.isActive) {
        dev.isActive = false;
        count += 1;
      }
    }
    return count;
  }

  async getDevice(shopId: string, deviceId: string): Promise<DeviceRecord | null> {
    const rec = this.s.devices.get(`${shopId}::${deviceId}`);
    return rec ? structuredClone(rec) : null;
  }

  async getActivePrimaryDevice(shopId: string): Promise<DeviceRecord | null> {
    for (const dev of this.s.devices.values()) {
      if (
        dev.shopId === shopId &&
        dev.role === 'PRIMARY_COUNTER' &&
        dev.isActive
      ) {
        return structuredClone(dev);
      }
    }
    return null;
  }

  async listDevices(shopId: string): Promise<DeviceRecord[]> {
    const out: DeviceRecord[] = [];
    for (const dev of this.s.devices.values()) {
      if (dev.shopId === shopId) out.push(structuredClone(dev));
    }
    return out;
  }

  async upsertDevice(device: DeviceRecord): Promise<DeviceRecord> {
    const copy = structuredClone(device);
    this.s.devices.set(`${copy.shopId}::${copy.deviceId}`, copy);
    return structuredClone(copy);
  }

  async deactivatePrimaryDevices(
    shopId: string,
    exceptDeviceId?: string,
  ): Promise<void> {
    for (const dev of this.s.devices.values()) {
      if (
        dev.shopId === shopId &&
        dev.role === 'PRIMARY_COUNTER' &&
        dev.deviceId !== exceptDeviceId
      ) {
        dev.isActive = false;
      }
    }
  }

  async createOtpCode(otp: OtpCodeRecord): Promise<OtpCodeRecord> {
    const copy = structuredClone(otp);
    this.s.otpCodes.push(copy);
    return structuredClone(copy);
  }

  async getLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null> {
    const norm = normalizeIndianPhone(phone);
    for (let i = this.s.otpCodes.length - 1; i >= 0; i--) {
      const otp = this.s.otpCodes[i]!;
      if (normalizeIndianPhone(otp.phone) === norm && !otp.consumedAt) {
        return structuredClone(otp);
      }
    }
    return null;
  }

  async markOtpConsumed(otpId: string): Promise<void> {
    const otp = this.s.otpCodes.find((o) => o.id === otpId);
    if (otp) {
      otp.consumedAt = new Date().toISOString();
    }
  }

  async incrementOtpFailedAttempts(otpId: string): Promise<number> {
    const otp = this.s.otpCodes.find((o) => o.id === otpId);
    if (!otp) return 0;
    otp.failedAttempts = (otp.failedAttempts ?? 0) + 1;
    return otp.failedAttempts;
  }

  async listActiveOtps(nowIso: string): Promise<OtpCodeRecord[]> {
    return this.s.otpCodes
      .filter((o) => !o.consumedAt && o.expiresAt > nowIso)
      .map((o) => structuredClone(o));
  }

  async recordAuthAttempt(key: string, atIso: string): Promise<void> {
    this.s.authAttempts.push({ id: `auth_${this.s.authAttempts.length + 1}`, key, at: atIso });
  }

  async countAuthAttempts(key: string, sinceIso: string): Promise<number> {
    return this.s.authAttempts.filter((a) => a.key === key && a.at >= sinceIso).length;
  }

  // Stock Items & Ledger
  async listStockItems(shopId: string): Promise<StockItem[]> {
    const out: StockItem[] = [];
    for (const item of this.s.stockItems.values()) {
      if (item.shopId === shopId) out.push(structuredClone(item));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getStockItem(shopId: string, itemId: string): Promise<StockItem | null> {
    const item = this.s.stockItems.get(`${shopId}::${itemId}`);
    return item ? structuredClone(item) : null;
  }

  async findStockItemByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<StockItem | null> {
    const nameLower = tallyName.trim().toLowerCase();
    for (const item of this.s.stockItems.values()) {
      if (item.shopId !== shopId) continue;
      if (tallyGuid && item.tallyGuid && item.tallyGuid === tallyGuid) {
        return structuredClone(item);
      }
    }
    for (const item of this.s.stockItems.values()) {
      if (item.shopId !== shopId) continue;
      if (item.tallyName.trim().toLowerCase() === nameLower) {
        return structuredClone(item);
      }
    }
    return null;
  }

  async upsertStockItem(item: StockItem): Promise<StockItem> {
    const copy = structuredClone(item);
    this.s.stockItems.set(`${copy.shopId}::${copy.id}`, copy);
    return structuredClone(copy);
  }

  async deleteStockItem(shopId: string, itemId: string): Promise<boolean> {
    return this.s.stockItems.delete(`${shopId}::${itemId}`);
  }

  async appendStockLedgerEntry(entry: StockLedgerEntry): Promise<StockLedgerEntry> {
    const copy = structuredClone(entry);
    this.s.stockLedger.push(copy);
    return structuredClone(copy);
  }

  async hasStockLedgerClientEventId(shopId: string, clientEventId: string): Promise<boolean> {
    return this.s.stockLedger.some(
      (e) => e.shopId === shopId && e.clientEventId === clientEventId,
    );
  }

  async listStockLedgerEntries(
    shopId: string,
    itemId?: string,
  ): Promise<StockLedgerEntry[]> {
    return this.s.stockLedger
      .filter((e) => e.shopId === shopId && (!itemId || e.itemId === itemId))
      .map((e) => structuredClone(e));
  }

  async getStockDeltaMap(shopId: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const entry of this.s.stockLedger) {
      if (entry.shopId !== shopId) continue;
      const prev = map.get(entry.itemId) ?? 0;
      map.set(entry.itemId, round3(prev + entry.qtyDelta));
    }
    return map;
  }

  async repointStockLedgerItem(
    shopId: string,
    fromItemId: string,
    toItemId: string,
  ): Promise<number> {
    let count = 0;
    for (const entry of this.s.stockLedger) {
      if (entry.shopId === shopId && entry.itemId === fromItemId) {
        entry.itemId = toItemId;
        count += 1;
      }
    }
    return count;
  }

  // Parties & Ledger
  async listParties(shopId: string): Promise<Party[]> {
    const out: Party[] = [];
    for (const party of this.s.parties.values()) {
      if (party.shopId === shopId) out.push(structuredClone(party));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getParty(shopId: string, partyId: string): Promise<Party | null> {
    const party = this.s.parties.get(`${shopId}::${partyId}`);
    return party ? structuredClone(party) : null;
  }

  async findPartyByTallyIdentity(
    shopId: string,
    tallyName: string,
    tallyGuid?: string,
  ): Promise<Party | null> {
    const nameLower = tallyName.trim().toLowerCase();
    for (const party of this.s.parties.values()) {
      if (party.shopId !== shopId) continue;
      if (tallyGuid && party.tallyGuid && party.tallyGuid === tallyGuid) {
        return structuredClone(party);
      }
    }
    for (const party of this.s.parties.values()) {
      if (party.shopId !== shopId) continue;
      if (party.tallyName.trim().toLowerCase() === nameLower) {
        return structuredClone(party);
      }
    }
    return null;
  }

  async upsertParty(party: Party): Promise<Party> {
    const copy = structuredClone(party);
    this.s.parties.set(`${copy.shopId}::${copy.id}`, copy);
    return structuredClone(copy);
  }

  async deleteParty(shopId: string, partyId: string): Promise<boolean> {
    return this.s.parties.delete(`${shopId}::${partyId}`);
  }

  async appendPartyLedgerEntry(entry: PartyLedgerEntry): Promise<PartyLedgerEntry> {
    const copy = structuredClone(entry);
    this.s.partyLedger.push(copy);
    return structuredClone(copy);
  }

  async listPartyLedgerEntries(
    shopId: string,
    partyId?: string,
  ): Promise<PartyLedgerEntry[]> {
    return this.s.partyLedger
      .filter((e) => e.shopId === shopId && (!partyId || e.partyId === partyId))
      .map((e) => structuredClone(e));
  }

  async getPartyDeltaMap(shopId: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const entry of this.s.partyLedger) {
      if (entry.shopId !== shopId) continue;
      const prev = map.get(entry.partyId) ?? 0;
      map.set(entry.partyId, round2(prev + entry.amountDelta));
    }
    return map;
  }

  async repointPartyLedgerParty(
    shopId: string,
    fromPartyId: string,
    toPartyId: string,
  ): Promise<number> {
    let count = 0;
    for (const entry of this.s.partyLedger) {
      if (entry.shopId === shopId && entry.partyId === fromPartyId) {
        entry.partyId = toPartyId;
        count += 1;
      }
    }
    return count;
  }

  // Global Price Benchmarks
  async listGlobalPriceBenchmarks(): Promise<GlobalPriceBenchmark[]> {
    return Array.from(this.s.globalBenchmarks.values()).map((b) => structuredClone(b));
  }

  async findGlobalPriceBenchmark(query: {
    barcode?: string;
    canonicalKey?: string;
    unit: string;
  }): Promise<GlobalPriceBenchmark | null> {
    const unitLower = query.unit.trim().toLowerCase();
    if (query.barcode) {
      const bc = query.barcode.trim().toLowerCase();
      for (const b of this.s.globalBenchmarks.values()) {
        if (
          b.barcode &&
          b.barcode.trim().toLowerCase() === bc &&
          b.unit.trim().toLowerCase() === unitLower
        ) {
          return structuredClone(b);
        }
      }
    }
    if (query.canonicalKey) {
      const key = query.canonicalKey.trim().toLowerCase();
      for (const b of this.s.globalBenchmarks.values()) {
        if (
          b.canonicalKey.trim().toLowerCase() === key &&
          b.unit.trim().toLowerCase() === unitLower
        ) {
          return structuredClone(b);
        }
      }
    }
    return null;
  }

  async upsertGlobalPriceBenchmark(
    benchmark: GlobalPriceBenchmark,
  ): Promise<GlobalPriceBenchmark> {
    const copy = structuredClone(benchmark);
    this.s.globalBenchmarks.set(copy.id, copy);
    return structuredClone(copy);
  }

  // Price Observations (append-only)
  async addPriceObservations(observations: PriceObservation[]): Promise<number> {
    const seen = new Set(this.s.priceObservations.map((obs) => obs.id));
    let added = 0;
    for (const obs of observations) {
      if (seen.has(obs.id)) continue;
      seen.add(obs.id);
      this.s.priceObservations.push(structuredClone(obs));
      added += 1;
    }
    return added;
  }

  async listPriceObservations(query: PriceObservationQuery = {}): Promise<PriceObservation[]> {
    const out: PriceObservation[] = [];
    for (const obs of this.s.priceObservations) {
      if (query.shopId && obs.shopId !== query.shopId) continue;
      if (query.itemId && obs.itemId !== query.itemId) continue;
      if (query.canonicalKey && obs.canonicalKey !== query.canonicalKey) continue;
      if (query.since && obs.observedAt < query.since) continue;
      out.push(structuredClone(obs));
      if (query.limit !== undefined && out.length >= query.limit) break;
    }
    return out;
  }

  // Knowledge base
  async listTallyVoucherLines(shopId: string, since?: string): Promise<TallyVoucherLine[]> {
    const out: TallyVoucherLine[] = [];
    for (const line of this.s.tallyVoucherLines.values()) {
      if (line.shopId !== shopId) continue;
      if (since && line.voucherDate < since) continue;
      out.push(structuredClone(line));
    }
    return out.sort((a, b) => a.voucherDate.localeCompare(b.voucherDate) || a.voucherGuid.localeCompare(b.voucherGuid) || a.lineIndex - b.lineIndex);
  }

  async upsertTallyVoucherLines(shopId: string, lines: TallyVoucherLine[]): Promise<number> {
    for (const line of lines) {
      const copy = structuredClone({ ...line, shopId });
      this.s.tallyVoucherLines.set(`${shopId}::${line.voucherGuid}::${line.lineIndex}`, copy);
    }
    return lines.length;
  }

  async listShopKnowledge(shopId: string): Promise<ItemKnowledge[]> {
    const out: ItemKnowledge[] = [];
    for (const row of this.s.shopKnowledge.values()) {
      if (row.shopId === shopId) out.push(structuredClone(row));
    }
    return out;
  }

  async replaceShopKnowledge(shopId: string, rows: ItemKnowledge[]): Promise<void> {
    for (const [key, row] of [...this.s.shopKnowledge.entries()]) {
      if (row.shopId === shopId) this.s.shopKnowledge.delete(key);
    }
    for (const row of rows) {
      this.s.shopKnowledge.set(`${shopId}::${row.itemKey}`, structuredClone({ ...row, shopId }));
    }
  }

  async listGlobalKnowledge(canonicalKeys?: string[]): Promise<GlobalItemKnowledge[]> {
    const wanted = canonicalKeys ? new Set(canonicalKeys) : undefined;
    const out: GlobalItemKnowledge[] = [];
    for (const row of this.s.globalKnowledge.values()) {
      if (wanted && !wanted.has(row.canonicalKey)) continue;
      out.push(structuredClone(row));
    }
    return out;
  }

  async replaceGlobalKnowledge(rows: GlobalItemKnowledge[]): Promise<void> {
    this.s.globalKnowledge.clear();
    for (const row of rows) this.s.globalKnowledge.set(row.canonicalKey, structuredClone(row));
  }

  // Draft Bills
  async listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]> {
    const out: DraftBillRecord[] = [];
    for (const draft of this.s.drafts.values()) {
      if (draft.shopId !== shopId) continue;
      if (filter?.status && draft.status !== filter.status) continue;
      if (filter?.channel && draft.channel !== filter.channel) continue;
      out.push(structuredClone(draft));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null> {
    const draft = this.s.drafts.get(`${shopId}::${draftId}`);
    return draft ? structuredClone(draft) : null;
  }

  async getDraftForUpdate(
    shopId: string,
    draftId: string,
  ): Promise<DraftBillRecord | null> {
    return this.getDraft(shopId, draftId);
  }

  async upsertDraft(draft: DraftBillRecord): Promise<DraftBillRecord> {
    const copy = structuredClone(draft);
    this.s.drafts.set(`${copy.shopId}::${copy.id}`, copy);
    return structuredClone(copy);
  }

  // Invoice Counters
  async allocateSequence(
    shopId: string,
    financialYear: string,
    series: string,
  ): Promise<number> {
    const key = `${shopId}::${financialYear}::${series}`;
    const next = (this.s.invoiceCounters.get(key) ?? 0) + 1;
    this.s.invoiceCounters.set(key, next);
    return next;
  }

  async ensureSequenceAtLeast(
    shopId: string,
    financialYear: string,
    series: string,
    minSequence: number,
  ): Promise<void> {
    const key = `${shopId}::${financialYear}::${series}`;
    const current = this.s.invoiceCounters.get(key) ?? 0;
    if (minSequence > current) {
      this.s.invoiceCounters.set(key, minSequence);
    }
  }

  // Finalized Invoices
  async listInvoices(
    shopId: string,
    filter?: InvoiceListFilter,
  ): Promise<FinalizedInvoice[]> {
    const out: FinalizedInvoice[] = [];
    for (const inv of this.s.invoices.values()) {
      if (inv.shopId !== shopId) continue;
      if (filter?.fromDate && inv.invoiceDate < filter.fromDate) continue;
      if (filter?.toDate && inv.invoiceDate > filter.toDate) continue;
      if (filter?.channel && inv.channel !== filter.channel) continue;
      if (filter?.voucherType && inv.voucherType !== filter.voucherType) continue;
      if (filter?.partyId && inv.partyId !== filter.partyId) continue;
      out.push(structuredClone(inv));
    }
    return out.sort(
      (a, b) =>
        b.invoiceDate.localeCompare(a.invoiceDate) ||
        b.createdAt.localeCompare(a.createdAt),
    );
  }

  async getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null> {
    const inv = this.s.invoices.get(`${shopId}::${invoiceId}`);
    return inv ? structuredClone(inv) : null;
  }

  async getInvoiceByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<FinalizedInvoice | null> {
    for (const inv of this.s.invoices.values()) {
      if (inv.shopId === shopId && inv.clientEventId === clientEventId) {
        return structuredClone(inv);
      }
    }
    return null;
  }

  async getInvoiceByNumber(
    shopId: string,
    invoiceNumber: string,
  ): Promise<FinalizedInvoice | null> {
    for (const inv of this.s.invoices.values()) {
      if (inv.shopId === shopId && inv.invoiceNumber === invoiceNumber) {
        return structuredClone(inv);
      }
    }
    return null;
  }

  async setInvoiceTallyVoucherNumber(
    shopId: string,
    invoiceId: string,
    voucherNumber: string,
  ): Promise<void> {
    const key = `${shopId}::${invoiceId}`;
    const inv = this.s.invoices.get(key);
    if (!inv) return;
    this.s.invoices.set(key, { ...inv, tallyVoucherNumber: voucherNumber });
  }

  async insertInvoice(invoice: FinalizedInvoice): Promise<FinalizedInvoice> {
    const copy = structuredClone(invoice);
    this.s.invoices.set(`${copy.shopId}::${copy.id}`, copy);
    return structuredClone(copy);
  }

  // Receipts
  async listReceipts(
    shopId: string,
    filter?: ReceiptListFilter,
  ): Promise<ReceiptVoucher[]> {
    const out: ReceiptVoucher[] = [];
    for (const rec of this.s.receipts.values()) {
      if (rec.shopId !== shopId) continue;
      if (filter?.fromDate && rec.voucherDate < filter.fromDate) continue;
      if (filter?.toDate && rec.voucherDate > filter.toDate) continue;
      if (filter?.voucherType && rec.voucherType !== filter.voucherType) continue;
      if (filter?.partyId && rec.partyId !== filter.partyId) continue;
      out.push(structuredClone(rec));
    }
    return out.sort((a, b) => b.voucherDate.localeCompare(a.voucherDate));
  }

  async getReceipt(shopId: string, receiptId: string): Promise<ReceiptVoucher | null> {
    const rec = this.s.receipts.get(`${shopId}::${receiptId}`);
    return rec ? structuredClone(rec) : null;
  }

  async getReceiptByClientEventId(
    shopId: string,
    clientEventId: string,
  ): Promise<ReceiptVoucher | null> {
    for (const rec of this.s.receipts.values()) {
      if (rec.shopId === shopId && rec.clientEventId === clientEventId) {
        return structuredClone(rec);
      }
    }
    return null;
  }

  async insertReceipt(receipt: ReceiptVoucher): Promise<ReceiptVoucher> {
    const copy = structuredClone(receipt);
    this.s.receipts.set(`${copy.shopId}::${copy.id}`, copy);
    return structuredClone(copy);
  }

  // Tally Sync Outbox
  async enqueueTallySyncEvent(event: TallySyncEvent): Promise<TallySyncEvent> {
    const copy = structuredClone(event);
    this.s.tallyOutbox.set(copy.eventId, copy);
    return structuredClone(copy);
  }

  async listTallySyncEvents(
    shopId: string,
    filter?: { status?: TallySyncStatus; entityType?: TallySyncEntityType },
  ): Promise<TallySyncEvent[]> {
    const out: TallySyncEvent[] = [];
    for (const ev of this.s.tallyOutbox.values()) {
      if (ev.shopId !== shopId) continue;
      if (filter?.status && ev.status !== filter.status) continue;
      if (filter?.entityType && ev.entityType !== filter.entityType) continue;
      out.push(structuredClone(ev));
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async updateTallySyncEventsStatus(
    shopId: string,
    eventIds: string[],
    status: TallySyncStatus,
    lastError?: string,
  ): Promise<number> {
    const idSet = new Set(eventIds);
    const now = new Date().toISOString();
    let updated = 0;
    for (const ev of this.s.tallyOutbox.values()) {
      if (ev.shopId === shopId && idSet.has(ev.eventId)) {
        ev.status = status;
        ev.attemptCount += 1;
        ev.updatedAt = now;
        if (lastError !== undefined) {
          ev.lastError = lastError;
        }
        updated += 1;
      }
    }
    return updated;
  }

  // Merge Records
  async insertMergeRecord(record: MergeRecord): Promise<MergeRecord> {
    const copy = structuredClone(record);
    this.s.mergeRecords.push(copy);
    return structuredClone(copy);
  }

  async listMergeRecords(shopId: string): Promise<MergeRecord[]> {
    return this.s.mergeRecords
      .filter((r) => r.shopId === shopId)
      .map((r) => structuredClone(r));
  }
}

/**
 * Full transactional in-memory implementation of `KiranRepository` with per-shop
 * async mutex locking and snapshot rollback semantics (simulating PostgreSQL
 * row-level locking and ACID transactions for zero-config local dev & testing).
 */
export class MemoryRepository extends MemoryStoreOperations implements KiranRepository {
  private state: MemoryState;
  private readonly shopLocks = new Map<string, Promise<void>>();

  constructor() {
    let ref: MemoryState = createEmptyState();
    super(() => ref);
    this.state = ref;
    // Rebind getter to always point at `this.state`
    Object.defineProperty(this, 'getState', {
      value: () => this.state,
      writable: false,
    });
  }

  async withShopTransaction<T>(
    shopId: string,
    fn: (tx: KiranStoreOperations) => Promise<T>,
  ): Promise<T> {
    const prevLock = this.shopLocks.get(shopId) ?? Promise.resolve();
    let releaseLock!: () => void;
    const currentLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const chained = prevLock.then(() => currentLock);
    this.shopLocks.set(shopId, chained);

    await prevLock;

    const workingCopy = cloneState(this.state);
    const txOps = new MemoryStoreOperations(() => workingCopy);

    try {
      const result = await fn(txOps);
      this.state = workingCopy;
      return result;
    } finally {
      releaseLock();
      if (this.shopLocks.get(shopId) === chained) {
        this.shopLocks.delete(shopId);
      }
    }
  }

  async close(): Promise<void> {
    // No external handles to close
  }

  async ping(): Promise<void> {
    // In-memory: always reachable
  }
}
