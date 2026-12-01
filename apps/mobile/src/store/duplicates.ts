import { phoneticSkeleton, transliterateDevanagari } from '@kirana/shared';
import type { PartyWithLive } from '../types';

/**
 * Finds customer pairs that are probably the same person or shop.
 * Pure (no React), so it can be tested and memoized by the screen.
 *
 * LOOK_ALIKE: same phonetic skeleton, or one name's words all inside the other's
 *             with at least 2 shared words ("X..Anil Ji Kalawat" vs "Anil Kalawat").
 * SAME_PHONE: both parties have the same phone number (last 10 digits).
 */

export type DuplicateKind = 'LOOK_ALIKE' | 'SAME_PHONE';

export interface DuplicatePair {
  kind: DuplicateKind;
  /** Party to keep (more bills, then Tally-imported, then the longer name). */
  keep: PartyWithLive;
  /** Party that would be merged into `keep`. */
  duplicate: PartyWithLive;
  score: number;
}

export interface FindDuplicateOptions {
  /** Pair keys (see `duplicatePairKey`) the owner marked "Not the same". */
  dismissed?: ReadonlySet<string>;
  /** Number of bills per party id; used to choose the party to keep. */
  billCounts?: ReadonlyMap<string, number>;
}

/** Bills per customer id, for `FindDuplicateOptions.billCounts`. */
export function billCountsByParty(invoices: readonly { partyId?: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const invoice of invoices) {
    if (invoice.partyId) counts.set(invoice.partyId, (counts.get(invoice.partyId) ?? 0) + 1);
  }
  return counts;
}

/** Stable key for an unordered pair: sorted ids joined with `|`. */
export function duplicatePairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
}

const HONORIFICS = new Set(['ji', 'jee']);
/** Tokens longer than this are not indexed for word pairs (keeps the index small). */
const MAX_WORD_TOKENS = 8;

/** Lowercase, Devanagari transliterated, accountant markers ("X..", leading dots) and punctuation removed. */
export function normalizeDuplicateName(name: string): string {
  return transliterateDevanagari(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(^|\s)[a-z]?\.+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok && !HONORIFICS.has(tok))
    .join(' ');
}

interface Profile {
  party: PartyWithLive;
  skeleton: string;
  /** Unique phonetic word skeletons, sorted, capped at MAX_WORD_TOKENS. */
  words: string[];
  phone: string;
  bills: number;
}

function phoneKey(phone: string | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/** Unique phonetic skeletons of the words of a normalized name, sorted, capped at MAX_WORD_TOKENS. */
export function wordSkeletons(normalizedName: string): string[] {
  const words = [
    ...new Set(
      normalizedName
        .split(' ')
        .filter(Boolean)
        .map((tok) => phoneticSkeleton(tok))
        .filter(Boolean),
    ),
  ].sort();
  return words.slice(0, MAX_WORD_TOKENS);
}

function profileOf(party: PartyWithLive, billCounts: ReadonlyMap<string, number> | undefined): Profile {
  return {
    party,
    skeleton: phoneticSkeleton(normalizeDuplicateName(party.name)),
    words: wordSkeletons(normalizeDuplicateName(party.name)),
    phone: phoneKey(party.phone),
    bills: billCounts?.get(party.id) ?? 0,
  };
}

/** Owner's rule for which party survives: more bills, then Tally-imported, then the longer name. */
function chooseKeep(a: Profile, b: Profile): { keep: Profile; duplicate: Profile } {
  const pick = (first: boolean) => (first ? { keep: a, duplicate: b } : { keep: b, duplicate: a });
  if (a.bills !== b.bills) return pick(a.bills > b.bills);
  const aTally = Boolean(a.party.tallyGuid);
  const bTally = Boolean(b.party.tallyGuid);
  if (aTally !== bTally) return pick(aTally);
  const aLen = a.party.name.trim().length;
  const bLen = b.party.name.trim().length;
  if (aLen !== bLen) return pick(aLen > bLen);
  return pick(a.party.id < b.party.id);
}

/** Every 2-word combination of a name; two names sharing 2 words always share one of these keys. */
export function wordPairKeys(words: readonly string[]): string[] {
  const keys: string[] = [];
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) keys.push(`${words[i]}|${words[j]}`);
  }
  return keys;
}

/** Number of shared words when the shorter word set is fully inside the longer one (and >= 2 shared); else 0. */
export function wordsContained(a: readonly string[], b: readonly string[]): number {
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  const largeSet = new Set(large);
  let shared = 0;
  for (const word of small) if (largeSet.has(word)) shared++;
  return shared >= 2 && shared === small.length ? shared : 0;
}

function addToBucket(index: Map<string, number[]>, key: string, position: number): void {
  const bucket = index.get(key);
  if (bucket) bucket.push(position);
  else index.set(key, [position]);
}

/**
 * Returns likely duplicate pairs, best first. Candidates come from buckets (same skeleton,
 * same phone, or a shared word pair), so the cost is not O(n^2) over all parties.
 */
export function findDuplicateParties(
  parties: readonly PartyWithLive[],
  opts: FindDuplicateOptions = {},
): DuplicatePair[] {
  const profiles = parties.map((p) => profileOf(p, opts.billCounts));
  const skeletonIndex = new Map<string, number[]>();
  const phoneIndex = new Map<string, number[]>();
  const wordIndex = new Map<string, number[]>();

  profiles.forEach((profile, position) => {
    if (profile.skeleton) addToBucket(skeletonIndex, profile.skeleton, position);
    if (profile.phone) addToBucket(phoneIndex, profile.phone, position);
    for (const key of wordPairKeys(profile.words)) addToBucket(wordIndex, key, position);
  });

  const candidates = new Set<string>();
  for (const index of [skeletonIndex, phoneIndex, wordIndex]) {
    for (const bucket of index.values()) {
      for (let i = 0; i < bucket.length; i++) {
        for (let j = i + 1; j < bucket.length; j++) {
          candidates.add(`${Math.min(bucket[i], bucket[j])},${Math.max(bucket[i], bucket[j])}`);
        }
      }
    }
  }

  const dismissed = opts.dismissed ?? new Set<string>();
  const seen = new Set<string>();
  const pairs: DuplicatePair[] = [];
  for (const candidate of candidates) {
    const [i, j] = candidate.split(',').map(Number) as [number, number];
    const a = profiles[i]!;
    const b = profiles[j]!;
    if (a.party.id === b.party.id) continue;
    const key = duplicatePairKey(a.party.id, b.party.id);
    if (dismissed.has(key) || seen.has(key)) continue;

    const samePhone = Boolean(a.phone) && a.phone === b.phone;
    const sameSkeleton = Boolean(a.skeleton) && a.skeleton === b.skeleton;
    const shared = wordsContained(a.words, b.words);

    let kind: DuplicateKind | null = null;
    let score = 0;
    if (samePhone) {
      kind = 'SAME_PHONE';
      score = sameSkeleton ? 1 : 0.9;
    } else if (sameSkeleton) {
      kind = 'LOOK_ALIKE';
      score = 0.95;
    } else if (shared > 0) {
      kind = 'LOOK_ALIKE';
      score = Math.min(0.89, 0.7 + 0.05 * shared);
    }
    if (!kind) continue;

    seen.add(key);
    const { keep, duplicate } = chooseKeep(a, b);
    pairs.push({ kind, keep: keep.party, duplicate: duplicate.party, score });
  }

  return pairs.sort(
    (x, y) =>
      y.score - x.score ||
      duplicatePairKey(x.keep.id, x.duplicate.id).localeCompare(duplicatePairKey(y.keep.id, y.duplicate.id)),
  );
}
