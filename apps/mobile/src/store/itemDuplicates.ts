import { phoneticSkeleton, transliterateDevanagari } from '@kirana/shared';
import type { StockItemWithLive } from '../types';
import {
  duplicatePairKey,
  normalizeDuplicateName,
  wordPairKeys,
  wordSkeletons,
  wordsContained,
} from './duplicates';

/**
 * Finds stock item pairs that are probably the same product. Pure (no React).
 *
 * SAME_NAME: same normalized name.          SCRIPT: same name, one in Devanagari.
 * ALIAS:     one item's alias is the other's name.
 * SOUND:     same phonetic skeleton (cheeni / chini).
 * WORDS:     all words of the shorter name are in the longer one (2+ shared words).
 *
 * Never paired: different sizes ("1L" vs "5L", "16 mm" vs "12 mm", or one sized and one not),
 * different base units (unless one item is still new: gstPending), two items both from Tally.
 */

export type ItemDuplicateKind = 'SAME_NAME' | 'SCRIPT' | 'ALIAS' | 'SOUND' | 'WORDS';

export interface ItemDuplicatePair {
  kind: ItemDuplicateKind;
  /** Item to keep: the Tally item, then more sales, then the longer name. */
  keep: StockItemWithLive;
  /** Item that would be merged into `keep`. */
  duplicate: StockItemWithLive;
  score: number;
}

export interface FindItemDuplicateOptions {
  /** Invoice lines per item id, used to choose the item to keep. */
  saleCounts?: ReadonlyMap<string, number>;
  /** Pair keys (see `duplicatePairKey`) the owner marked "Not the same". */
  dismissed?: ReadonlySet<string>;
}

/** Sales lines per item id, for `FindItemDuplicateOptions.saleCounts`. */
export function itemSaleCounts(invoices: readonly { lines: readonly { itemId: string }[] }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const invoice of invoices) {
    for (const line of invoice.lines) counts.set(line.itemId, (counts.get(line.itemId) ?? 0) + 1);
  }
  return counts;
}

/** Spellings of units that mean the same thing, mapped to one short form. */
const UNIT_ALIASES: Readonly<Record<string, string>> = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  l: 'l', lt: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
  ml: 'ml', mm: 'mm', cm: 'cm',
  pc: 'pc', pcs: 'pc', piece: 'pc', pieces: 'pc',
};

function canonicalUnit(unit: string): string {
  const lower = unit.trim().toLowerCase();
  return UNIT_ALIASES[lower] ?? lower;
}

/**
 * Every number in the name with the word right after it ("1L", "16 mm", "5 kg"), spelling-normalized and sorted.
 * Empty when the name has no size. Two names with different signatures have different sizes.
 */
export function itemSizeSignature(name: string): string {
  const text = transliterateDevanagari(name).toLowerCase();
  const tokens = new Set<string>();
  for (const match of text.matchAll(/(\d+(?:[.,]\d+)?)\s*([a-z]+)?/g)) {
    const number = (match[1] ?? '').replace(',', '.');
    tokens.add(`${number}${canonicalUnit(match[2] ?? '')}`);
  }
  return [...tokens].sort().join(' ');
}

interface Profile {
  item: StockItemWithLive;
  name: string;
  skeleton: string;
  words: string[];
  aliases: string[];
  size: string;
  unit: string;
  tally: boolean;
  isNew: boolean;
  sales: number;
  devanagari: boolean;
}

/**
 * Normalized name without its size words ("fortune oil 1 litre" and "fortune oil 1l" both become
 * "fortune oil"). Sizes are compared separately by `itemSizeSignature`, so dropping them here is safe.
 */
function nameWithoutSize(name: string): string {
  return normalizeDuplicateName(name)
    .split(' ')
    .filter((tok) => tok && !/^\d/.test(tok) && !(tok in UNIT_ALIASES))
    .join(' ');
}

function profileOf(item: StockItemWithLive, saleCounts: ReadonlyMap<string, number> | undefined): Profile {
  const name = nameWithoutSize(item.name);
  return {
    item,
    name,
    skeleton: phoneticSkeleton(name),
    words: wordSkeletons(name),
    aliases: (item.aliases ?? []).map((a) => nameWithoutSize(a)).filter(Boolean),
    size: itemSizeSignature(item.name),
    unit: canonicalUnit(item.baseUnit),
    tally: Boolean(item.tallyGuid),
    isNew: item.gstPending === true,
    sales: saleCounts?.get(item.id) ?? 0,
    devanagari: /[ऀ-ॿ]/.test(item.name),
  };
}

/** Pairs that must never be suggested, whatever their names say. */
function blocked(a: Profile, b: Profile): boolean {
  if (a.size !== b.size) return true;
  if (a.unit !== b.unit && !a.isNew && !b.isNew) return true;
  if (a.tally && b.tally) return true;
  return false;
}

function matchOf(a: Profile, b: Profile): { kind: ItemDuplicateKind; score: number } | null {
  if (!a.name || !b.name) return null;
  if (a.name === b.name) {
    return a.devanagari !== b.devanagari ? { kind: 'SCRIPT', score: 0.98 } : { kind: 'SAME_NAME', score: 1 };
  }
  if (a.aliases.includes(b.name) || b.aliases.includes(a.name)) return { kind: 'ALIAS', score: 0.97 };
  if (a.skeleton && a.skeleton === b.skeleton) return { kind: 'SOUND', score: 0.9 };
  const shared = wordsContained(a.words, b.words);
  if (shared > 0) return { kind: 'WORDS', score: Math.min(0.89, 0.7 + 0.05 * shared) };
  return null;
}

/** Tally item first, then more sales, then the longer name, then the lower id (stable). */
function chooseKeep(a: Profile, b: Profile): { keep: Profile; duplicate: Profile } {
  const pick = (first: boolean) => (first ? { keep: a, duplicate: b } : { keep: b, duplicate: a });
  if (a.tally !== b.tally) return pick(a.tally);
  if (a.sales !== b.sales) return pick(a.sales > b.sales);
  const aLen = a.item.name.trim().length;
  const bLen = b.item.name.trim().length;
  if (aLen !== bLen) return pick(aLen > bLen);
  return pick(a.item.id < b.item.id);
}

function addToBucket(index: Map<string, number[]>, key: string, position: number): void {
  const bucket = index.get(key);
  if (bucket) bucket.push(position);
  else index.set(key, [position]);
}

/**
 * Returns likely duplicate stock items, best first. Candidates come from buckets (same name,
 * same skeleton, a shared word pair, or an alias equal to a name), so this is not O(n^2).
 */
export function findDuplicateItems(
  items: readonly StockItemWithLive[],
  opts: FindItemDuplicateOptions = {},
): ItemDuplicatePair[] {
  const profiles = items.map((item) => profileOf(item, opts.saleCounts));
  const nameIndex = new Map<string, number[]>();
  const skeletonIndex = new Map<string, number[]>();
  const wordIndex = new Map<string, number[]>();

  profiles.forEach((profile, position) => {
    if (profile.name) addToBucket(nameIndex, profile.name, position);
    if (profile.skeleton) addToBucket(skeletonIndex, profile.skeleton, position);
    for (const key of wordPairKeys(profile.words)) addToBucket(wordIndex, key, position);
  });

  const candidates = new Set<string>();
  const addCandidate = (i: number, j: number) => {
    if (i === j) return;
    candidates.add(`${Math.min(i, j)},${Math.max(i, j)}`);
  };
  for (const index of [nameIndex, skeletonIndex, wordIndex]) {
    for (const bucket of index.values()) {
      for (let i = 0; i < bucket.length; i++) {
        for (let j = i + 1; j < bucket.length; j++) addCandidate(bucket[i]!, bucket[j]!);
      }
    }
  }
  // An alias of one item equal to the name of another.
  profiles.forEach((profile, position) => {
    for (const alias of profile.aliases) {
      for (const other of nameIndex.get(alias) ?? []) addCandidate(position, other);
    }
  });

  const dismissed = opts.dismissed ?? new Set<string>();
  const seen = new Set<string>();
  const pairs: ItemDuplicatePair[] = [];
  for (const candidate of candidates) {
    const [i, j] = candidate.split(',').map(Number) as [number, number];
    const a = profiles[i]!;
    const b = profiles[j]!;
    const key = duplicatePairKey(a.item.id, b.item.id);
    if (dismissed.has(key) || seen.has(key)) continue;
    if (blocked(a, b)) continue;
    const match = matchOf(a, b);
    if (!match) continue;

    seen.add(key);
    const { keep, duplicate } = chooseKeep(a, b);
    pairs.push({ kind: match.kind, keep: keep.item, duplicate: duplicate.item, score: match.score });
  }

  return pairs.sort(
    (x, y) =>
      y.score - x.score ||
      duplicatePairKey(x.keep.id, x.duplicate.id).localeCompare(duplicatePairKey(y.keep.id, y.duplicate.id)),
  );
}
