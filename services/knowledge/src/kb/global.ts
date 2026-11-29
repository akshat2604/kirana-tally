import { robustPriceStats } from '@kirana/shared';
import { usualSlab } from './shop.js';
import type { GlobalItemKnowledge, ItemKnowledge, KnowledgeConfidence } from './types.js';

export const DEFAULT_MIN_SHOPS = 3;

export interface GlobalKnowledgeOptions {
  minShops?: number;
  now?: Date;
}

function confidenceFromShops(shopCount: number, consistency: number | undefined): KnowledgeConfidence {
  if (consistency === undefined) return 'LOW';
  if (shopCount >= 5 && consistency >= 0.8) return 'HIGH';
  if (consistency >= 0.6) return 'MEDIUM';
  return 'LOW';
}

/**
 * Cross-shop knowledge per canonical item. Each shop contributes once (its own median rate and its
 * usual GST slab); an item is only reported when at least `minShops` distinct shops sell it.
 * The output has no shop identities. Pure: no I/O.
 */
export function buildGlobalKnowledge(
  shopKnowledge: readonly ItemKnowledge[],
  options: GlobalKnowledgeOptions = {},
): GlobalItemKnowledge[] {
  const minShops = options.minShops ?? DEFAULT_MIN_SHOPS;
  const updatedAt = (options.now ?? new Date()).toISOString();

  const groups = new Map<string, ItemKnowledge[]>();
  for (const row of shopKnowledge) {
    const list = groups.get(row.canonicalKey) ?? [];
    list.push(row);
    groups.set(row.canonicalKey, list);
  }

  const out: GlobalItemKnowledge[] = [];
  for (const [canonicalKey, rows] of groups) {
    // One contribution per shop: a shop may appear once per canonical key.
    const perShop = new Map<string, ItemKnowledge>();
    for (const row of rows) perShop.set(row.shopId, row);
    const contributions = [...perShop.values()];
    if (contributions.length < minShops) continue;

    const medians = contributions
      .map((r) => r.medianRatePaise)
      .filter((m): m is number => m !== undefined);
    const stats = medians.length > 0 ? robustPriceStats(medians) : undefined;

    const slabs = contributions
      .map((r) => r.usualGstSlab)
      .filter((s): s is number => s !== undefined);
    const slab = usualSlab(slabs);

    const sampleCount = contributions.reduce((sum, r) => sum + r.tallyBillCount + r.kiranBillCount, 0);
    const first = contributions[0]!;

    out.push({
      canonicalKey,
      itemName: first.itemName,
      baseUnit: first.baseUnit,
      shopCount: contributions.length,
      sampleCount,
      ...(stats
        ? {
            medianRatePaise: stats.medianPaise,
            p10RatePaise: stats.p10Paise,
            p90RatePaise: stats.p90Paise,
          }
        : {}),
      ...(slab.slab !== undefined ? { usualGstSlab: slab.slab } : {}),
      ...(slab.consistency !== undefined ? { gstConsistency: slab.consistency } : {}),
      confidence: confidenceFromShops(contributions.length, slab.consistency),
      updatedAt,
    });
  }

  return out.sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));
}
