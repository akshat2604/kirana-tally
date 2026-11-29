import { canonicalPriceKey } from '@kirana/shared';
import type { GlobalItemKnowledge, ItemKnowledge, KnowledgeConfidence } from '../kb/types.js';

/** Items billed on Tally at least this often are trusted from the shop's own knowledge. */
export const SHOP_TRUST_TALLY_BILLS = 5;

export interface RecommendationInput {
  itemId?: string;
  itemName: string;
  unit: string;
  /** Rate the speaker or the counter already said. A recommendation never overrides it. */
  spokenRatePaise?: number;
}

export type RecommendationSource = 'SHOP' | 'GLOBAL' | 'NONE';

export interface LineRecommendation {
  /** Tax-inclusive paise per base unit. Omitted when the speaker gave a rate or there is no history. */
  suggestedRatePaise?: number;
  suggestedGstSlab?: number;
  /** From the shop's pakka share: below 0.2 false, above 0.8 true, otherwise undefined. */
  usuallyOnPakkaBill?: boolean;
  reason: string;
  source: RecommendationSource;
  confidence: KnowledgeConfidence;
}

export function pakkaFlagFromShare(share: number | undefined): boolean | undefined {
  if (share === undefined) return undefined;
  if (share < 0.2) return false;
  if (share > 0.8) return true;
  return undefined;
}

function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/**
 * Recommends rate, GST slab and pakka-bill habit for one billed line.
 * Rule: an item the shop bills on Tally often (tallyBillCount >= 5) uses the shop's knowledge for rate
 * and GST; otherwise the cross-shop knowledge is used. The pakka flag always comes from the shop's own
 * share when the shop has history for the item. Pure: no I/O.
 */
export function recommendForLine(
  input: RecommendationInput,
  shopKb: readonly ItemKnowledge[],
  globalKb: readonly GlobalItemKnowledge[],
): LineRecommendation {
  const canonical = canonicalPriceKey(input.itemName, input.unit);
  const shopRow =
    (input.itemId ? shopKb.find((r) => r.itemKey === input.itemId) : undefined) ??
    shopKb.find((r) => r.canonicalKey === canonical);
  const usuallyOnPakkaBill = pakkaFlagFromShare(shopRow?.onPakkaShare);
  const rateSpoken = input.spokenRatePaise !== undefined;
  const pakkaNote =
    usuallyOnPakkaBill === undefined ? '' : usuallyOnPakkaBill ? ' Usually on a pakka bill.' : ' Usually a cash/kacha sale.';

  if (shopRow && shopRow.tallyBillCount >= SHOP_TRUST_TALLY_BILLS) {
    const rate = rateSpoken ? undefined : shopRow.medianRatePaise;
    const slab = shopRow.usualGstSlab;
    return {
      ...(rate !== undefined ? { suggestedRatePaise: rate } : {}),
      ...(slab !== undefined ? { suggestedGstSlab: slab } : {}),
      ...(usuallyOnPakkaBill !== undefined ? { usuallyOnPakkaBill } : {}),
      reason:
        `Billed on Tally ${shopRow.tallyBillCount} times.` +
        (rate !== undefined ? ` Usual rate ${rupees(rate)}/${shopRow.baseUnit}.` : '') +
        (slab !== undefined ? ` GST ${slab}%.` : '') +
        pakkaNote +
        (rateSpoken ? ' Rate you said is kept.' : ''),
      source: 'SHOP',
      confidence: shopRow.confidence,
    };
  }

  const global = globalKb.find((g) => g.canonicalKey === canonical);
  if (global) {
    const rate = rateSpoken ? undefined : global.medianRatePaise;
    const slab = global.usualGstSlab;
    return {
      ...(rate !== undefined ? { suggestedRatePaise: rate } : {}),
      ...(slab !== undefined ? { suggestedGstSlab: slab } : {}),
      ...(usuallyOnPakkaBill !== undefined ? { usuallyOnPakkaBill } : {}),
      reason:
        `Seen in ${global.shopCount} shops.` +
        (rate !== undefined ? ` Typical rate ${rupees(rate)}/${global.baseUnit}.` : '') +
        (slab !== undefined ? ` GST ${slab}% in most shops.` : '') +
        pakkaNote +
        (rateSpoken ? ' Rate you said is kept.' : ''),
      source: 'GLOBAL',
      confidence: global.confidence,
    };
  }

  return {
    ...(usuallyOnPakkaBill !== undefined ? { usuallyOnPakkaBill } : {}),
    reason: 'No sales history for this item yet.' + pakkaNote,
    source: 'NONE',
    confidence: 'LOW',
  };
}
