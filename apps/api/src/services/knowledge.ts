/**
 * Knowledge base service: pulls Tally sales history, rebuilds the shop and global item knowledge, and
 * serves recommendations. The @kirana/knowledge package holds the pure logic; this file wires it to the
 * repository (the storage port) and to the Tally connector (the voucher pull).
 */
import {
  buildGlobalKnowledge,
  buildShopKnowledge,
  pakkaCategoryFor,
  recommendForLine,
  type GlobalItemKnowledge,
  type ItemKnowledge,
  type KbItemInput,
  type KiranSaleLine,
  type KnowledgeStore,
  type LineRecommendation,
  type RecommendationInput,
  type TallyVoucherLine,
} from '@kirana/knowledge';
import type { KiranRepository } from '../db/repository.js';
import type { JobRecord, JobRunner } from '../types.js';
import { MemoryAdminStore, type AdminStore } from '../db/adminStore.js';
import { canonicalPriceKey, type StockItem } from '@kirana/shared';
import { approvedUsualGst, proposeChange } from './knowledgeChanges.js';

/** How far back the knowledge base looks at sales. */
export const KB_WINDOW_DAYS = 180;
/** First Tally pull covers this many days; later pulls start from the newest stored voucher date. */
export const TALLY_FIRST_PULL_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TallyPullRange {
  from: string;
  to: string;
}

export interface KnowledgeRefreshResult {
  tally:
    | { status: 'PULLED'; fetched: number; saved: number; from: string; to: string }
    | { status: 'SKIPPED'; reason: string };
  shopItems: number;
  tallyLines: number;
  kiranLines: number;
  globalItems: number;
  /** Pakka/kacha default changes proposed by this refresh; they wait for the owner's approval. */
  itemsUpdated: number;
  /** Proposals to set an item on-pakka-bill by default (category PAKKA). */
  setPakka: number;
  /** Proposals to set an item not-on-pakka-bill by default (category KACHA). */
  setKacha: number;
  refreshedAt: string;
}

export interface KnowledgeItemView extends ItemKnowledge {
  recommendation: LineRecommendation;
}

export interface KnowledgeService {
  refreshShopKnowledge(shopId: string): Promise<KnowledgeRefreshResult>;
  listShopItems(shopId: string): Promise<KnowledgeItemView[]>;
  recommend(shopId: string, input: RecommendationInput): Promise<LineRecommendation>;
}

export interface KnowledgeServiceOptions {
  repo: KiranRepository;
  /** Holds the knowledge_changes rows. Defaults to an in-memory store (tests, demo mode). */
  adminStore?: AdminStore;
  /** Pulls Tally sales vouchers. Omit to rebuild from stored data only. Throws when Tally is unreachable. */
  pullVouchers?: (shopId: string, range: TallyPullRange) => Promise<TallyVoucherLine[]>;
  /** tally.firstPullDays: how far back the first pull goes. Default 90. */
  tallyFirstPullDays?: number;
  now?: () => Date;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The default section an item gets from its pakka category; undefined leaves the flag as it is. */
function desiredPakkaFlag(category: ItemKnowledge['pakkaCategory']): boolean | undefined {
  if (category === 'PAKKA') return true;
  if (category === 'KACHA') return false;
  return undefined;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** The KnowledgeStore port, implemented on top of the repository. */
export function createKnowledgeStore(repo: KiranRepository): KnowledgeStore {
  return {
    listTallyVoucherLines: (shopId, since) => repo.listTallyVoucherLines(shopId, since),
    saveTallyVoucherLines: (shopId, lines) => repo.upsertTallyVoucherLines(shopId, lines),
    async listKiranSaleLines(shopId, since): Promise<KiranSaleLine[]> {
      // Kiran sales are price observations. Every finalized Kiran invoice is a pakka GST bill
      // (C/W series), with or without a buyer GSTIN; KACHA observations are lines the owner kept
      // off the pakka bill, which is the "not on pakka bill" signal.
      const [observations, invoices] = await Promise.all([
        repo.listPriceObservations({ shopId, since }),
        repo.listInvoices(shopId),
      ]);
      const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
      return observations.map((obs) => {
        const invoice = invoiceById.get(obs.invoiceId);
        const line = invoice?.lines.find((l) => l.itemId === obs.itemId);
        return {
          shopId,
          invoiceId: obs.invoiceId,
          itemId: obs.itemId,
          itemName: line?.itemName ?? obs.canonicalKey,
          canonicalKey: obs.canonicalKey,
          unit: obs.unit,
          ratePaise: obs.ratePaise,
          qtyBase: obs.qtyBase,
          ...(line?.gstSlab !== undefined ? { gstSlab: line.gstSlab } : {}),
          pakka: obs.source !== 'KACHA',
          observedAt: obs.observedAt,
        };
      });
    },
    saveShopKnowledge: (shopId, rows) => repo.replaceShopKnowledge(shopId, rows),
    getShopKnowledge: (shopId) => repo.listShopKnowledge(shopId),
    saveGlobalKnowledge: (rows) => repo.replaceGlobalKnowledge(rows),
    getGlobalKnowledge: (keys) => repo.listGlobalKnowledge(keys),
  };
}

export function createKnowledgeService(opts: KnowledgeServiceOptions): KnowledgeService {
  const { repo } = opts;
  const store = createKnowledgeStore(repo);
  const now = opts.now ?? (() => new Date());
  const adminStore = opts.adminStore ?? new MemoryAdminStore();
  const deps = { repo, adminStore, now };

  /**
   * Proposes each item's `onPakkaBillByDefault` from its pakka category. Nothing is written here: a
   * proposal that differs from the item's current flag is recorded as PENDING_APPROVAL and waits for the
   * owner (a changed-by-hand flag is caught when the owner decides).
   */
  async function proposePakkaDefaults(
    shopId: string,
    shopRows: ItemKnowledge[],
  ): Promise<{ setPakka: number; setKacha: number }> {
    const counts = { setPakka: 0, setKacha: 0 };
    const items: StockItem[] = await repo.listStockItems(shopId);
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const row of shopRows) {
      const item = byId.get(row.itemKey);
      const desired = desiredPakkaFlag(row.pakkaCategory);
      if (!item || desired === undefined || item.onPakkaBillByDefault === desired) continue;
      await proposeChange(deps, {
        shopId,
        kind: 'PAKKA_FLAG',
        itemId: item.id,
        before: item.onPakkaBillByDefault ?? null,
        after: desired,
        evidence: {
          pakkaCategory: row.pakkaCategory,
          tallyBillCount: row.tallyBillCount,
          kiranBillCount: row.kiranBillCount,
          onPakkaShare: row.onPakkaShare,
        },
      });
      if (desired) counts.setPakka += 1;
      else counts.setKacha += 1;
    }
    return counts;
  }

  /**
   * Proposes a usual GST for each item whose knowledge slab differs from the owner-approved one. The shop
   * keeps serving the approved slab until the proposal is approved (see `readUsualGst`).
   */
  async function proposeUsualGst(
    shopId: string | null,
    rows: Array<{ key: string; slab: number | undefined; confidence: ItemKnowledge['confidence']; evidence: Record<string, unknown> }>,
  ): Promise<void> {
    for (const row of rows) {
      if (row.slab === undefined) continue;
      const approved = await approvedUsualGst(adminStore, shopId, row.key);
      if (approved?.slab === row.slab) continue;
      await proposeChange(deps, {
        shopId,
        kind: 'USUAL_GST',
        itemId: row.key,
        before: approved,
        after: { slab: row.slab },
        evidence: { ...row.evidence, confidence: row.confidence },
      });
    }
  }

  async function pullTally(shopId: string, today: Date): Promise<KnowledgeRefreshResult['tally']> {
    if (!opts.pullVouchers) return { status: 'SKIPPED', reason: 'Tally pull not configured' };
    const stored = await store.listTallyVoucherLines(shopId);
    const newest = stored.reduce<string | undefined>((max, l) => (max === undefined || l.voucherDate > max ? l.voucherDate : max), undefined);
    const to = isoDay(today);
    const from = newest ?? isoDay(addDays(today, -(opts.tallyFirstPullDays ?? TALLY_FIRST_PULL_DAYS)));
    try {
      const pulled = await opts.pullVouchers(shopId, { from, to });
      // Invoices Kiran pushed to Tally are already in the Kiran sales lines: do not count them twice.
      const kiranGuids = new Set((await repo.listInvoices(shopId)).map((inv) => inv.tallyGuid));
      const fresh = pulled.filter((l) => !kiranGuids.has(l.voucherGuid));
      const saved = await store.saveTallyVoucherLines(shopId, fresh);
      return { status: 'PULLED', fetched: pulled.length, saved, from, to };
    } catch (err) {
      return { status: 'SKIPPED', reason: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    async refreshShopKnowledge(shopId) {
      const today = now();
      const tally = await pullTally(shopId, today);

      const since = addDays(today, -KB_WINDOW_DAYS);
      const [items, tallyVoucherLines, kiranSaleLines]: [KbItemInput[], TallyVoucherLine[], KiranSaleLine[]] = await Promise.all([
        repo.listStockItems(shopId),
        store.listTallyVoucherLines(shopId, isoDay(since)),
        store.listKiranSaleLines(shopId, since.toISOString()),
      ]);

      // Teach the cart: an item the shop usually puts on (or keeps off) a pakka bill is proposed that default.
      const shopRows = buildShopKnowledge({ shopId, items, tallyVoucherLines, kiranSaleLines, now: today });
      const { setPakka, setKacha } = await proposePakkaDefaults(shopId, shopRows);
      await proposeUsualGst(
        shopId,
        shopRows.map((r) => ({
          key: r.itemKey,
          slab: r.usualGstSlab,
          confidence: r.confidence,
          evidence: { tallyBillCount: r.tallyBillCount, kiranBillCount: r.kiranBillCount },
        })),
      );
      await store.saveShopKnowledge(shopId, shopRows);

      // Global knowledge is built from every shop's own rows; no shop identity is kept in the output.
      const shops = await repo.listShops();
      const allShopRows: ItemKnowledge[] = [];
      for (const shop of shops) allShopRows.push(...(await store.getShopKnowledge(shop.id)));
      const globalRows: GlobalItemKnowledge[] = buildGlobalKnowledge(allShopRows, { minShops: 3, now: today });
      await proposeUsualGst(
        null,
        globalRows.map((g) => ({ key: g.canonicalKey, slab: g.usualGstSlab, confidence: g.confidence, evidence: {} })),
      );
      await store.saveGlobalKnowledge(globalRows);

      return {
        tally,
        shopItems: shopRows.length,
        tallyLines: tallyVoucherLines.length,
        kiranLines: kiranSaleLines.length,
        globalItems: globalRows.length,
        itemsUpdated: setPakka + setKacha,
        setPakka,
        setKacha,
        refreshedAt: today.toISOString(),
      };
    },

    async listShopItems(shopId) {
      const rows = await store.getShopKnowledge(shopId);
      const globalRows = await store.getGlobalKnowledge(rows.map((r) => r.canonicalKey));
      return rows.map((row) => ({
        ...row,
        pakkaCategory: pakkaCategoryFor(row),
        recommendation: recommendForLine(
          { itemId: row.itemKey, itemName: row.itemName, unit: row.baseUnit },
          rows,
          globalRows,
        ),
      }));
    },

    async recommend(shopId, input) {
      const rows = await store.getShopKnowledge(shopId);
      const globalRows = await store.getGlobalKnowledge();
      return recommendForLine(input, rows, globalRows);
    },
  };
}

/** Confidence at which the knowledge base's usual GST is trusted for a draft line. */
const GST_TRUST_LEVELS: ReadonlySet<string> = new Set(['MEDIUM', 'HIGH']);

export interface UsualGstReading {
  slab: number;
  source: 'SHOP' | 'GLOBAL';
  confidence: ItemKnowledge['confidence'];
}

/**
 * Read helper: the GST this shop (or, failing that, the cross-shop knowledge) usually bills an item
 * at. Only MEDIUM or HIGH confidence counts, and only a slab the owner has approved (an APPLIED
 * USUAL_GST change); a proposed slab is not served. Reads only, no writes.
 */
export async function readUsualGst(
  ops: Pick<KiranRepository, 'listShopKnowledge' | 'listGlobalKnowledge'>,
  shopId: string,
  input: { itemId?: string; itemName: string; unit: string },
  adminStore: AdminStore,
): Promise<UsualGstReading | null> {
  const canonical = canonicalPriceKey(input.itemName, input.unit);
  const shopRows = await ops.listShopKnowledge(shopId);
  const shopRow =
    (input.itemId ? shopRows.find((r) => r.itemKey === input.itemId) : undefined) ??
    shopRows.find((r) => r.canonicalKey === canonical);
  if (shopRow && shopRow.usualGstSlab !== undefined && GST_TRUST_LEVELS.has(shopRow.confidence)) {
    const approved = await approvedUsualGst(adminStore, shopId, shopRow.itemKey);
    if (approved) return { slab: approved.slab, source: 'SHOP', confidence: shopRow.confidence };
  }
  const [global] = (await ops.listGlobalKnowledge([canonical])).filter(
    (g) => g.canonicalKey === canonical,
  );
  if (global && global.usualGstSlab !== undefined && GST_TRUST_LEVELS.has(global.confidence)) {
    const approved = await approvedUsualGst(adminStore, null, global.canonicalKey);
    if (approved) return { slab: approved.slab, source: 'GLOBAL', confidence: global.confidence };
  }
  return null;
}

export const KNOWLEDGE_REFRESH_JOB = 'knowledge.refresh';

/** Knowledge refresh as a background job (ADR 0003): one queued refresh per shop at a time. */
export function createKnowledgeJobs(deps: {
  repo: KiranRepository;
  jobs: JobRunner;
  knowledge: KnowledgeService;
  /** Inline mode: keep each result so the request that ran the job can return it. */
  inline: boolean;
}) {
  // Inline mode answers the request with the refresh result; kept by job id until read.
  const results = new Map<string, KnowledgeRefreshResult>();
  deps.jobs.register(KNOWLEDGE_REFRESH_JOB, async (job) => {
    if (!job.shopId) throw new Error('knowledge.refresh job has no shop');
    const result = await deps.knowledge.refreshShopKnowledge(job.shopId);
    if (deps.inline) results.set(job.id, result);
    if (results.size > 50) results.delete(results.keys().next().value as string);
  });
  return {
    /** Queues a refresh (a second one before it runs is absorbed) and lets the runtime start it. */
    async enqueueRefresh(shopId: string): Promise<JobRecord> {
      const job = await deps.repo.enqueueJob({
        kind: KNOWLEDGE_REFRESH_JOB,
        shopId,
        payload: {},
        dedupeKey: shopId,
      });
      await deps.jobs.afterCommit([job]);
      return job;
    },
    takeResult(jobId: string): KnowledgeRefreshResult | undefined {
      const r = results.get(jobId);
      results.delete(jobId);
      return r;
    },
  };
}
