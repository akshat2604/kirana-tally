// Pure helpers for the Bill tab rows. No React Native imports, so they run under vitest.
import { phoneticSkeleton, suggestKiranaHsnGst, transliterateDevanagari } from '@kirana/shared';
import type { CartLine, KnowledgeItemSummary, StockItemWithLive } from '../../types';
import { itemCategoryFor } from './itemCategory';
import { cartLineAmount, unitWord } from '../../store/billingLogic';
import { formatRupees } from '../../i18n';

type Lang = Parameters<typeof unitWord>[1];

/** Amount shown on a row: the override total when set, else qty x rate. */
export function billRowAmount(line: CartLine): number {
  return cartLineAmount(line);
}

/** A row with no price yet: the shopkeeper must tap it to set one. */
export function billRowUnpriced(line: CartLine): boolean {
  return cartLineAmount(line) <= 0;
}

/** Priced, but a new item or AI guess that is not verified yet (shows the Verify button). */
export function billRowAwaitingVerify(line: CartLine): boolean {
  return !billRowUnpriced(line) && Boolean(line.isNewItem || line.needsCheck) && !line.verified;
}

/** Same per-line rule as cartLinesNeedingVerification: the row is tinted and blocks the bill. */
export function billRowNeedsCheck(line: CartLine): boolean {
  return billRowUnpriced(line) || billRowAwaitingVerify(line) || Boolean(line.gstNeedsPick);
}

/** Everything needed is filled in and only the shopkeeper's OK is missing: one tap approves. */
export function billRowCanQuickApprove(line: CartLine): boolean {
  return billRowAwaitingVerify(line) && !line.gstNeedsPick && line.qty > 0;
}

/** "GST 5%" for a row; "?" while it is a guess; empty while no rate has been picked. */
export function billRowGstText(line: CartLine): string {
  if (line.gstNeedsPick) return '';
  return `GST ${line.gstSlab}%${line.gstGuessed && !line.verified ? '?' : ''}`;
}

/** Quantity with its unit word, e.g. "2 kg" (rounded to 3 decimals). */
export function billRowQtyText(line: CartLine, lang: Lang): string {
  const qty = Math.round(line.qty * 1000) / 1000;
  return `${qty} ${unitWord(line.unit, lang)}`;
}

/**
 * Row subtitle: "2 kg × ₹44". The price per unit stays visible after Verify. A typed total that
 * overrides qty x rate, or a missing price, shows the quantity only.
 */
export function billRowQtyRateText(line: CartLine, lang: Lang): string {
  const qty = billRowQtyText(line, lang);
  if (line.overrideLineTotal !== undefined || !(line.rate > 0)) return qty;
  return `${qty} × ${formatRupees(line.rate)}`;
}

/** First cart line that blocks the bill, so the Make bill button can open it. */
export function firstLineNeedingCheck(cart: readonly CartLine[]): CartLine | undefined {
  return cart.find(billRowNeedsCheck);
}

export interface KachaSummary {
  count: number;
  total: number;
}

/** Collapsed "Not on bill" line: how many lines and their total (rupees, 2 decimals). */
export function kachaSummary(lines: readonly CartLine[]): KachaSummary {
  const sum = lines.reduce((acc, line) => acc + cartLineAmount(line), 0);
  return { count: lines.length, total: Math.round(sum * 100) / 100 };
}

const parseAmount = (text: string): number => Number(text.replace(/[^0-9.]/g, ''));
const money = (n: number): number => Math.round(n * 100) / 100;
const filled = (n: number): string => (Number.isFinite(n) && n > 0 ? String(money(n)) : '');

/** Total box while the price is being typed. */
export function editorTotalFromRate(qtyText: string, rateText: string): string {
  return filled(parseAmount(qtyText) * parseAmount(rateText));
}

/** Price box while the total is being typed. */
export function editorRateFromTotal(qtyText: string, totalText: string): string {
  return filled(parseAmount(totalText) / parseAmount(qtyText));
}

function knowledgeFor(line: CartLine, knowledge: readonly KnowledgeItemSummary[]) {
  const name = line.itemName.trim().toLowerCase();
  return knowledge.find((k) => k.itemKey === line.itemId || k.itemName.trim().toLowerCase() === name);
}

export interface PriceSuggestion {
  kind: 'USUAL' | 'OTHER_SHOPS' | 'SHOP_PRICE';
  /** Rupees per one of the line's own unit. */
  rate: number;
}

/** Prices to offer in the item editor: what it usually sells for, then the shop's saved price. */
export function editorPriceSuggestions(
  line: CartLine,
  item: StockItemWithLive | undefined,
  knowledge: readonly KnowledgeItemSummary[],
): PriceSuggestion[] {
  const out: PriceSuggestion[] = [];
  const add = (kind: PriceSuggestion['kind'], rate: number) => {
    const rounded = money(rate);
    if (rounded > 0 && !out.some((s) => s.rate === rounded)) out.push({ kind, rate: rounded });
  };
  const reco = knowledgeFor(line, knowledge)?.recommendation;
  if (reco?.suggestedRatePaise) {
    add(
      reco.source === 'GLOBAL' ? 'OTHER_SHOPS' : 'USUAL',
      (reco.suggestedRatePaise / 100) * line.conversionFactor,
    );
  } else if (line.suggestedRate) {
    add('USUAL', line.suggestedRate);
  }
  if (item) add('SHOP_PRICE', item.sellingPrice * line.conversionFactor);
  return out;
}

/** GST to propose for a new item: what shops have billed it at, else a guess from its name. */
export function editorGstSuggestion(
  line: CartLine,
  knowledge: readonly KnowledgeItemSummary[],
): { gstSlab: CartLine['gstSlab']; hsnCode?: string } | null {
  const slab = knowledgeFor(line, knowledge)?.recommendation.suggestedGstSlab;
  if (slab !== undefined) return { gstSlab: slab as CartLine['gstSlab'] };
  const guess = suggestKiranaHsnGst(line.itemName);
  return guess ? { gstSlab: guess.gstSlab, hsnCode: guess.hsnCode } : null;
}

export interface SearchableItem {
  name: string;
  barcode?: string | null;
  aliases?: readonly string[] | null;
}

/** Name form used for search: Devanagari to Latin, lower case, no diacritics or punctuation. */
function normaliseForSearch(text: string): string {
  return transliterateDevanagari(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Item search for the Bill tab. Hindi and English queries find each other ("चीनी" finds
 * "Sugar (Loose Cheeni)"). Pass 1 is a substring match on the normalised text; pass 2 (only when
 * pass 1 finds fewer than 3) compares phonetic skeletons. Barcodes match exactly as typed.
 * A category name ("oil", "तेल", "dairy") also lists every item of that category, after name hits.
 */
export function searchCatalogItems<T extends SearchableItem>(items: readonly T[], query: string, limit = 8): T[] {
  const raw = query.trim();
  if (!raw) return [];
  const needle = normaliseForSearch(raw);
  const skelNeedle = needle ? phoneticSkeleton(needle) : '';
  const names = (item: T) => [item.name, ...(item.aliases ?? [])].map(normaliseForSearch);

  const byText = items.filter((item) => {
    if ((item.barcode ?? '').includes(raw)) return true;
    return needle !== '' && names(item).some((n) => n.includes(needle));
  });
  const out = [...byText];
  if (needle.length >= 3) {
    for (const item of items) {
      if (out.includes(item)) continue;
      const category = itemCategoryFor(item.name);
      if (!category) continue;
      const labels = [category.labelEn, category.labelHi].map(normaliseForSearch);
      if (labels.some((l) => l.startsWith(needle))) out.push(item);
    }
  }
  if (out.length < 3 && skelNeedle) {
    for (const item of items) {
      if (out.includes(item)) continue;
      const hit = names(item).some((n) => phoneticSkeleton(n).includes(skelNeedle));
      if (hit) out.push(item);
    }
  }
  return out.slice(0, limit);
}
