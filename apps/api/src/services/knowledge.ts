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
import { canonicalPriceKey, type StockItem } from '@kirana/shared';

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
  /** Items whose default section (pakka / not on pakka bill) was set from the knowledge base. */
  itemsUpdated: number;
  /** Items set to on-pakka-bill by default (category PAKKA). */
  setPakka: number;
  /** Items set to not-on-pakka-bill by default (category KACHA). */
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
  /** Pulls Tally sales vouchers. Omit to rebuild from stored data only. Throws when Tally is unreachable. */
  pullVouchers?: (shopId: string, range: TallyPullRange) => Promise<TallyVoucherLine[]>;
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

  /**
   * Sets each item's `onPakkaBillByDefault` from its pakka category. An item the owner set by hand is
   * never overwritten: the knowledge base only changes a flag that is unset, or that still holds the
   * value the knowledge base last wrote (`pakkaSetByKnowledge` on the previous row). Mutates
   * `shopRows` to record the value written, so the next refresh can tell owner from knowledge.
   */
  async function applyPakkaDefaults(
    shopId: string,
    shopRows: ItemKnowledge[],
    previousByKey: Map<string, ItemKnowledge>,
  ): Promise<{ setPakka: number; setKacha: number }> {
    const counts = { setPakka: 0, setKacha: 0 };
    const items: StockItem[] = await repo.listStockItems(shopId);
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const row of shopRows) {
      const item = byId.get(row.itemKey);
      if (!item) continue;
      const previouslySet = previousByKey.get(row.itemKey)?.pakkaSetByKnowledge;
      const current = item.onPakkaBillByDefault;
      const kbOwns = current === undefined || (previouslySet !== undefined && current === previouslySet);
      // The owner's own choice: leave it alone and stop treating the item as knowledge-set.
      if (!kbOwns) continue;
      const desired = desiredPakkaFlag(row.pakkaCategory);
      if (desired === undefined) {
        // No opinion this time: keep the value the knowledge base set earlier, if it still holds.
        if (current !== undefined) row.pakkaSetByKnowledge = previouslySet;
        continue;
      }
      if (current !== desired) {
        await repo.upsertStockItem({ ...item, onPakkaBillByDefault: desired });
        if (desired) counts.setPakka += 1;
        else counts.setKacha += 1;
      }
      row.pakkaSetByKnowledge = desired;
    }
    return counts;
  }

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

      // Teach the cart: an item the shop usually puts on (or keeps off) a pakka bill gets that default.
      // Read the previous rows first, so the "set by knowledge" record survives the replace below.
      const previousByKey = new Map((await store.getShopKnowledge(shopId)).map((r) => [r.itemKey, r]));
      const shopRows = buildShopKnowledge({ shopId, items, tallyVoucherLines, kiranSaleLines, now: today });
      const { setPakka, setKacha } = await applyPakkaDefaults(shopId, shopRows, previousByKey);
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
 * at. Only MEDIUM or HIGH confidence counts. Pure reads, no writes.
 */
export async function readUsualGst(
  ops: Pick<KiranRepository, 'listShopKnowledge' | 'listGlobalKnowledge'>,
  shopId: string,
  input: { itemId?: string; itemName: string; unit: string },
): Promise<UsualGstReading | null> {
  const canonical = canonicalPriceKey(input.itemName, input.unit);
  const shopRows = await ops.listShopKnowledge(shopId);
  const shopRow =
    (input.itemId ? shopRows.find((r) => r.itemKey === input.itemId) : undefined) ??
    shopRows.find((r) => r.canonicalKey === canonical);
  if (shopRow && shopRow.usualGstSlab !== undefined && GST_TRUST_LEVELS.has(shopRow.confidence)) {
    return { slab: shopRow.usualGstSlab, source: 'SHOP', confidence: shopRow.confidence };
  }
  const [global] = (await ops.listGlobalKnowledge([canonical])).filter(
    (g) => g.canonicalKey === canonical,
  );
  if (global && global.usualGstSlab !== undefined && GST_TRUST_LEVELS.has(global.confidence)) {
    return { slab: global.usualGstSlab, source: 'GLOBAL', confidence: global.confidence };
  }
  return null;
}
