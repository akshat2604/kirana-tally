/**
 * Knowledge base service: pulls Tally sales history, rebuilds the shop and global item knowledge, and
 * serves recommendations. The @kirana/knowledge package holds the pure logic; this file wires it to the
 * repository (the storage port) and to the Tally connector (the voucher pull).
 */
import {
  buildGlobalKnowledge,
  buildShopKnowledge,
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
  /** Pulls Tally sales vouchers. Omit to rebuild from stored data only. Throws when Tally is unreachable. */
  pullVouchers?: (shopId: string, range: TallyPullRange) => Promise<TallyVoucherLine[]>;
  now?: () => Date;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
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
      // Kiran sales are the price observations of finalized invoices. Every finalized Kiran invoice
      // is a pakka GST bill (C/W series), with or without a buyer GSTIN. Lines the owner keeps off
      // the pakka bill (kacha slips) are the "not pakka" signal and are added separately.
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
          pakka: true,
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

  async function pullTally(shopId: string, today: Date): Promise<KnowledgeRefreshResult['tally']> {
    if (!opts.pullVouchers) return { status: 'SKIPPED', reason: 'Tally pull not configured' };
    const stored = await store.listTallyVoucherLines(shopId);
    const newest = stored.reduce<string | undefined>((max, l) => (max === undefined || l.voucherDate > max ? l.voucherDate : max), undefined);
    const to = isoDay(today);
    const from = newest ?? isoDay(addDays(today, -TALLY_FIRST_PULL_DAYS));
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

      const shopRows = buildShopKnowledge({ shopId, items, tallyVoucherLines, kiranSaleLines, now: today });
      await store.saveShopKnowledge(shopId, shopRows);

      // Global knowledge is built from every shop's own rows; no shop identity is kept in the output.
      const shops = await repo.listShops();
      const allShopRows: ItemKnowledge[] = [];
      for (const shop of shops) allShopRows.push(...(await store.getShopKnowledge(shop.id)));
      const globalRows: GlobalItemKnowledge[] = buildGlobalKnowledge(allShopRows, { minShops: 3, now: today });
      await store.saveGlobalKnowledge(globalRows);

      return {
        tally,
        shopItems: shopRows.length,
        tallyLines: tallyVoucherLines.length,
        kiranLines: kiranSaleLines.length,
        globalItems: globalRows.length,
        refreshedAt: today.toISOString(),
      };
    },

    async listShopItems(shopId) {
      const rows = await store.getShopKnowledge(shopId);
      const globalRows = await store.getGlobalKnowledge(rows.map((r) => r.canonicalKey));
      return rows.map((row) => ({
        ...row,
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
