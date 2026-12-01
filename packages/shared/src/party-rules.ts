// Customer (party) rules for spoken and typed orders, shared by the server voice parser and the
// phone's offline parser (moved from apps/api/src/services/voice/party.ts, drift items 2 and 3).
import type { Party, StockItem } from './schemas.js';
import { matchCatalogItem, matchParty, type MatchDecision } from './matching.js';
import { AUTO_PARTY_SCORE, PARTY_CUE_RE } from './shared-rules.js';

export interface PartyCandidateSummary {
  partyId: string;
  partyName: string;
  score: number;
  matchedOn: string;
  phone?: string;
}

export interface ParsedPartyResolution<P extends Party = Party> {
  rawText: string;
  decision: MatchDecision;
  party?: P;
  candidates: PartyCandidateSummary[];
  /** The customer's name as heard, cue words removed. Set whenever a name was heard, matched or not. */
  spokenName?: string;
}

export function normalizePartyKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Lowercase words of a spoken name, without punctuation. */
export function spokenWords(text: string): string[] {
  return normalizePartyKey(text).split(' ').filter(Boolean);
}

export const GENERIC_CASH_PARTY_RE =
  /^(?:cash|nakad|nakhad|walk[- ]?in|counter|customer|grahak|none|null|n\/a)$/i;

/** True when the spoken words could be a catalog item: an item always wins over a party. */
export function looksLikeCatalogItem(
  text: string,
  items: readonly StockItem[] | undefined,
  parties?: readonly Party[],
): boolean {
  if (!items || items.length === 0) return false;
  // The item matcher proposes weak CLARIFY candidates for almost any word; only a plausible
  // item name (auto-match strength) counts as "this is an item".
  const match = matchCatalogItem(text, items);
  const itemLike = match.decision === 'AUTO_MATCH' || match.candidates.some((c) => c.score >= 0.7);
  if (!itemLike) return false;
  // An item only sounds like the word ("Suresh" ~ "Saras Desi Ghee") while a party matches it
  // strongly: that word is the customer, not a line. Exact, alias or whole-word item matches win.
  if (!parties || parties.length === 0) return true;
  if (matchesItemByWords(text, items)) return true;
  return !partyMatchesStrongly(text, parties);
}

/** True when the words are an exact name, alias, or every word appears exactly in an item label. */
export function matchesItemByWords(text: string, items: readonly StockItem[]): boolean {
  const words = spokenWords(text);
  if (words.length === 0) return false;
  const key = words.join(' ');
  return items.some((item) => {
    const labels = [item.name, item.tallyName, ...item.aliases]
      .filter((l): l is string => Boolean(l))
      .map((l) => spokenWords(l));
    return labels.some((label) => label.join(' ') === key) ||
      labels.some((label) => words.every((w) => label.includes(w)));
  });
}

/** A party matches strongly: auto-match, or a score >= AUTO_PARTY_SCORE for the name or an alias. */
export function partyMatchesStrongly(text: string, parties: readonly Party[]): boolean {
  const { name } = stripPartyLabels(text);
  const match = matchParty(name, parties);
  if (!match.bestMatch) return false;
  const bestScore = match.candidates.find((c) => c.item === match.bestMatch)?.score ?? 0;
  return match.decision === 'AUTO_MATCH' || bestScore >= AUTO_PARTY_SCORE;
}

/**
 * Words that say "this is the customer" in front of a name: "customer Ramesh Sharma",
 * "grahak: Ramesh", "party Ramesh", "for Ramesh". Only leading words are stripped.
 */
export const PARTY_LABEL_PREFIX_RE =
  /^(?:customer\s+name|party\s+name|customer|party|grahak|ग्राहक|naam\s+se|naam|for)\s*[:\-]?\s+/iu;

export const PARTY_LABEL_SUFFIX_RE =
  /\s+(?:ke\s+naam(?:\s+se)?|ka\s+naam|naam\s+se|customer\s+name|party\s+name)$/iu;

/** Removes a leading party label or a trailing "ke naam" phrase; reports whether one was present. */
export function stripPartyLabels(text: string): { name: string; labelled: boolean } {
  let name = text.trim();
  let labelled = false;
  const prefix = name.match(PARTY_LABEL_PREFIX_RE);
  if (prefix) {
    name = name.slice(prefix[0].length).trim();
    labelled = true;
  }
  const suffix = name.match(PARTY_LABEL_SUFFIX_RE);
  if (suffix) {
    name = name.slice(0, suffix.index).trim();
    labelled = true;
  }
  return { name, labelled };
}

/** "for Ramesh" at the start of a spoken clause is a customer cue ("for" alone is not). */
export const PARTY_CLAUSE_FOR_RE = /(?:^|[,;\n])\s*for\s+\p{L}/iu;

/** Party look-alikes below this score are dropped from the suggestions (the spokenName is kept). */
export const MIN_PARTY_CANDIDATE_SCORE = 0.6;

/**
 * Resolves the party named in a bill.
 * - Without `requireCue` (printed purchase bills) the matcher's own decision is used.
 * - With `requireCue` (spoken or typed orders) a party is AUTO_MATCH only when the score is strong
 *   AND the utterance has a cue word (khata, ji, bhai, ...) or the spoken name equals the party's
 *   name or alias exactly. Anything else is returned as a CLARIFY suggestion with candidates and
 *   no `party`, so it is never auto-set (a wrong customer means wrong udhaar).
 * - A spoken word that is also a catalog item, or equals a line's item text, is never a party.
 */
export function resolvePartyDeterministically<P extends Party>(
  partyText: string | null | undefined,
  parties: readonly P[],
  options: {
    utterance?: string;
    lineItemTexts?: readonly string[];
    items?: readonly StockItem[];
    requireCue?: boolean;
  } = {},
): ParsedPartyResolution<P> | null {
  const stripped = stripPartyLabels(partyText?.trim() ?? '');
  const clean = stripped.name;
  if (!clean || GENERIC_CASH_PARTY_RE.test(clean)) return null;

  const key = normalizePartyKey(clean);
  if ((options.lineItemTexts ?? []).some((t) => normalizePartyKey(t) === key)) return null;
  // Only an exact item name, alias or whole-word item label blocks the party. A fuzzy item
  // look-alike ("Amni" ~ some item) must not swallow the customer's name: it stays the spoken name.
  if (options.items && matchesItemByWords(clean, options.items)) return null;

  const match = matchParty(clean, parties);
  // Weak look-alikes (score below MIN_PARTY_CANDIDATE_SCORE) are not offered to the shopkeeper.
  const kept = match.candidates.filter((c) => c.score >= MIN_PARTY_CANDIDATE_SCORE);
  if (kept.length === 0) {
    return { rawText: clean, decision: 'UNKNOWN', candidates: [], spokenName: clean };
  }
  const candidates = kept.map((c) => ({
    partyId: c.item.id,
    partyName: c.item.name,
    score: c.score,
    matchedOn: c.matchedOn,
    ...(c.item.phone ? { phone: c.item.phone } : {}),
  }));
  const best = (match.bestMatch && kept.some((c) => c.item === match.bestMatch) ? match.bestMatch : undefined) as
    | P
    | undefined;
  const decision = best ? match.decision : 'CLARIFY';

  if (!options.requireCue) {
    return {
      rawText: clean,
      spokenName: clean,
      decision,
      ...(best ? { party: best } : {}),
      candidates,
    };
  }

  const bestScore = best ? (kept.find((c) => c.item === best)?.score ?? 0) : 0;
  const strong = match.decision === 'AUTO_MATCH' && best !== undefined && bestScore >= AUTO_PARTY_SCORE;
  const utterance = options.utterance ?? '';
  const cued = stripped.labelled || PARTY_CUE_RE.test(utterance) || PARTY_CLAUSE_FOR_RE.test(utterance);
  const exactName =
    best !== undefined &&
    [best.name, best.tallyName, ...best.aliases].some((n) => Boolean(n) && normalizePartyKey(n) === key);

  if (best && strong && (cued || exactName)) {
    return { rawText: clean, decision: 'AUTO_MATCH', party: best, candidates, spokenName: clean };
  }
  return { rawText: clean, decision: 'CLARIFY', candidates, spokenName: clean };
}
