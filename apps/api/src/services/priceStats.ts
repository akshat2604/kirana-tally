import { randomUUID } from 'node:crypto';
import {
  canonicalPriceKey,
  checkPriceOutlier,
  robustPriceStats,
  type FinalizedInvoice,
  type GlobalPriceBenchmark,
  type InvoiceLineInput,
  type PriceObservation,
  type PriceObservationSource,
  type PriceOutlierResult,
  type RobustPriceStats,
} from '@kirana/shared';
import type { KiranRepository } from '../db/repository.js';
import { logBackground } from '../platform/logging.js';

/**
 * Price database: records tax-inclusive selling rates per base unit from finalized
 * sales and answers "is this rate normal?" for shop-level and cross-shop history.
 * All money is integer paise; cross-shop results never expose shop identities.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 90;
const DEFAULT_MIN_SHOPS = 3;
/** Minimum samples before a shop's own history is trusted (matches checkPriceOutlier default). */
const SHOP_MIN_SAMPLES = 5;

export interface CrossShopPriceStats {
  canonicalKey: string;
  /** False when fewer than `minShops` distinct shops contributed; `stats` is then null. */
  reported: boolean;
  shopCount: number;
  sampleCount: number;
  /** Computed over per-shop medians, so each shop counts once. */
  stats: RobustPriceStats | null;
}

export type PriceCheckSource = 'SHOP' | 'CROSS_SHOP' | 'NONE';

export interface PriceCheckResult extends PriceOutlierResult {
  source: PriceCheckSource;
  sampleCount: number;
}

export interface PriceWindowOptions {
  days?: number;
}

export interface CrossShopOptions extends PriceWindowOptions {
  minShops?: number;
}

function sinceIso(days: number, now = Date.now()): string {
  return new Date(now - days * DAY_MS).toISOString();
}

function sourceForChannel(channel: FinalizedInvoice['channel']): PriceObservationSource {
  return channel === 'WHATSAPP_BOT' ? 'WHATSAPP' : 'COUNTER';
}

/**
 * Appends one observation per sales line of a finalized invoice. Purchase vouchers are
 * skipped (purchase rates are cost prices, not selling prices), as are lines with a
 * zero rate or zero amount (nothing to learn from them). Call after the billing
 * transaction has committed; errors are the caller's to handle.
 */
export async function recordInvoicePrices(
  repo: KiranRepository,
  shop: { id: string },
  invoice: FinalizedInvoice,
): Promise<number> {
  if (invoice.voucherType !== 'SALES') return 0;
  const source = sourceForChannel(invoice.channel);
  const observations: PriceObservation[] = [];

  for (const line of invoice.lines) {
    const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
    if (line.rate <= 0 || line.lineTotal <= 0 || baseQty <= 0) continue;
    const baseUnit = line.baseUnit ?? line.unit;
    observations.push({
      id: `pobs_${randomUUID()}`,
      shopId: shop.id,
      itemId: line.itemId,
      canonicalKey: canonicalPriceKey(line.itemName, baseUnit),
      unit: baseUnit.trim().toLowerCase(),
      // lineTotal is the tax-inclusive amount the customer paid for the line.
      ratePaise: Math.round((line.lineTotal * 100) / baseQty),
      qtyBase: baseQty,
      source,
      invoiceId: invoice.id,
      observedAt: invoice.createdAt,
    });
  }

  const first = observations[0];
  if (!first) return 0;
  // Idempotent: a retried job must not double-count the bill's prices.
  const existing = await repo.listPriceObservations({
    shopId: shop.id,
    itemId: first.itemId,
    since: invoice.createdAt,
  });
  if (existing.some((o) => o.invoiceId === invoice.id)) return 0;
  return repo.addPriceObservations(observations);
}

/**
 * Appends one KACHA observation per kacha line (sold, kept off the GST bill). These are real
 * selling prices and tell the knowledge base which items the shop keeps off pakka bills.
 */
export async function recordKachaPrices(
  repo: KiranRepository,
  shopId: string,
  slip: { clientEventId: string; lines: readonly InvoiceLineInput[]; observedAt: string },
): Promise<number> {
  const observations: PriceObservation[] = [];
  for (const line of slip.lines) {
    const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
    const amount = line.overrideLineTotal ?? line.qty * line.rate;
    if (line.rate <= 0 || amount <= 0 || baseQty <= 0) continue;
    const baseUnit = line.baseUnit ?? line.unit;
    observations.push({
      id: `pobs_${randomUUID()}`,
      shopId,
      itemId: line.itemId,
      canonicalKey: canonicalPriceKey(line.itemName, baseUnit),
      unit: baseUnit.trim().toLowerCase(),
      ratePaise: Math.round((amount * 100) / baseQty),
      qtyBase: baseQty,
      source: 'KACHA',
      invoiceId: `kacha:${slip.clientEventId}`,
      observedAt: slip.observedAt,
    });
  }
  return repo.addPriceObservations(observations);
}

/** Robust stats of one shop's own selling prices for one item over the window. */
export async function shopPriceStats(
  repo: KiranRepository,
  shopId: string,
  itemId: string,
  opts: PriceWindowOptions = {},
): Promise<RobustPriceStats> {
  const rows = await repo.listPriceObservations({
    shopId,
    itemId,
    since: sinceIso(opts.days ?? DEFAULT_DAYS),
  });
  return robustPriceStats(rows.map((r) => r.ratePaise));
}

/**
 * Cross-shop stats for a canonical key. Each shop is first reduced to its median so a
 * single high-volume shop cannot dominate; the reported stats are then computed over
 * those shop medians. Not reported unless at least `minShops` distinct shops contributed.
 */
export async function crossShopPriceStats(
  repo: KiranRepository,
  canonicalKey: string,
  opts: CrossShopOptions = {},
): Promise<CrossShopPriceStats> {
  const minShops = opts.minShops ?? DEFAULT_MIN_SHOPS;
  const rows = await repo.listPriceObservations({
    canonicalKey,
    since: sinceIso(opts.days ?? DEFAULT_DAYS),
  });

  const byShop = new Map<string, number[]>();
  for (const row of rows) {
    const list = byShop.get(row.shopId) ?? [];
    list.push(row.ratePaise);
    byShop.set(row.shopId, list);
  }
  const shopCount = byShop.size;
  const sampleCount = rows.length;

  if (shopCount < minShops) {
    return { canonicalKey, reported: false, shopCount, sampleCount, stats: null };
  }

  const shopMedians = Array.from(byShop.values()).map((rates) => robustPriceStats(rates).medianPaise);
  return {
    canonicalKey,
    reported: true,
    shopCount,
    sampleCount,
    stats: robustPriceStats(shopMedians),
  };
}

/**
 * Recomputes GlobalPriceBenchmark rows from cross-shop history. Only keys with at least
 * `minShops` contributing shops get a benchmark. Prices in the benchmark are rupees, as
 * the existing pricing code expects. Returns the number of benchmarks written.
 */
export async function refreshGlobalBenchmarks(
  repo: KiranRepository,
  opts: CrossShopOptions = {},
): Promise<number> {
  const minShops = opts.minShops ?? DEFAULT_MIN_SHOPS;
  const rows = await repo.listPriceObservations({ since: sinceIso(opts.days ?? DEFAULT_DAYS) });

  const groups = new Map<
    string,
    { unit: string; byShop: Map<string, number[]>; sampleCount: number }
  >();
  for (const row of rows) {
    const group = groups.get(row.canonicalKey) ?? {
      unit: row.unit,
      byShop: new Map<string, number[]>(),
      sampleCount: 0,
    };
    const list = group.byShop.get(row.shopId) ?? [];
    list.push(row.ratePaise);
    group.byShop.set(row.shopId, list);
    group.sampleCount += 1;
    groups.set(row.canonicalKey, group);
  }

  const updatedAt = new Date().toISOString();
  let written = 0;
  for (const [canonicalKey, group] of groups) {
    if (group.byShop.size < minShops) continue;
    const shopMedians = Array.from(group.byShop.values()).map(
      (rates) => robustPriceStats(rates).medianPaise,
    );
    const stats = robustPriceStats(shopMedians);
    const benchmark: GlobalPriceBenchmark = {
      id: `gpb:${canonicalKey}`,
      canonicalKey,
      unit: group.unit,
      avgSellingPrice: stats.medianPaise / 100,
      minPrice: Math.min(...shopMedians) / 100,
      maxPrice: Math.max(...shopMedians) / 100,
      shopCount: group.byShop.size,
      sampleCount: group.sampleCount,
      updatedAt,
    };
    await repo.upsertGlobalPriceBenchmark(benchmark);
    written += 1;
  }
  return written;
}

/**
 * Checks one billed line (voice, WhatsApp or counter) against history. Shop history is
 * used when it has enough samples; otherwise the cross-shop median is the fallback.
 * The rate compared is tax-inclusive and per base unit, like the stored observations.
 */
export async function priceCheckForLine(
  repo: KiranRepository,
  shopId: string,
  line: InvoiceLineInput,
  opts: PriceWindowOptions & CrossShopOptions = {},
): Promise<PriceCheckResult> {
  const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
  const gross =
    line.overrideLineTotal ??
    (line.isTaxInclusive ? line.qty * line.rate : line.qty * line.rate * (1 + line.gstSlab / 100));
  if (line.rate <= 0 || gross <= 0 || baseQty <= 0) {
    return { outlier: false, typicalPaise: 0, source: 'NONE', sampleCount: 0 };
  }
  const ratePaise = Math.round((gross * 100) / baseQty);
  const baseUnit = line.baseUnit ?? line.unit;

  const shop = await shopPriceStats(repo, shopId, line.itemId, opts);
  if (shop.count >= SHOP_MIN_SAMPLES) {
    return {
      ...checkPriceOutlier(ratePaise, shop),
      source: 'SHOP',
      sampleCount: shop.count,
    };
  }

  const minShops = opts.minShops ?? DEFAULT_MIN_SHOPS;
  const cross = await crossShopPriceStats(repo, canonicalPriceKey(line.itemName, baseUnit), opts);
  if (cross.reported && cross.stats) {
    // Cross-shop "samples" are shops, so the minimum is the shop minimum.
    return {
      ...checkPriceOutlier(ratePaise, cross.stats, { minSamples: minShops }),
      source: 'CROSS_SHOP',
      sampleCount: cross.sampleCount,
    };
  }

  return { outlier: false, typicalPaise: 0, source: 'NONE', sampleCount: cross.sampleCount };
}

/**
 * Marks voice/AI lines whose price is an outlier against the shop's (or cross-shop) history as a
 * best guess (CLARIFY), so the counter cart shows Check and billing waits for Verify.
 * Never throws: price history is advisory.
 */
export async function flagUnusualPrices<
  L extends {
    status: string;
    draftLine?: InvoiceLineInput;
    reason?: string;
    clarificationType?: string;
    isNewItem?: boolean;
  },
>(repo: KiranRepository, shopId: string, lines: readonly L[]): Promise<L[]> {
  return Promise.all(
    lines.map(async (l) => {
      if (l.status !== 'AUTO_MATCH' || !l.draftLine || l.isNewItem) return l;
      try {
        const check = await priceCheckForLine(repo, shopId, l.draftLine);
        if (!check.outlier) return l;
        return {
          ...l,
          status: 'CLARIFY',
          clarificationType: 'PRICING_AMBIGUOUS',
          reason: `Unusual price: ${check.reason ?? 'far from the usual price'}`,
        };
      } catch (err) {
        logBackground(err, { event: 'price_check', shopId, itemId: l.draftLine.itemId });
        return l;
      }
    }),
  );
}
