// Customer decision for the offline quick-order parser (phone mirror of the server rule).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { matchCatalogItem, matchParty } from '@kirana/shared';
import type { StockItem } from '@kirana/shared';
import type { PartyWithLive } from '../../../types';

/** Same strength the server uses for an automatic customer (see gemini.ts AUTO_PARTY_SCORE). */
export const AUTO_PARTY_SCORE = 0.85;

/** Same bar the server uses to call a spoken word "an item" (see gemini.ts looksLikeCatalogItem). */
export const ITEM_LIKE_SCORE = 0.7;

/** Cue words that say "this is a customer / khata" (Latin and Devanagari). Mirrors gemini.ts. */
export const PARTY_CUE_RE =
  /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी)(?![\p{L}\p{M}])/iu;

/** Words that carry no name when a customer clause is reduced to the name ("Ramesh ji ke khate mein"). */
export const PARTY_FILLER_RE =
  /^(?:ke|ka|ki|ko|mein|me|men|par|pe|liye|likho|likh|lo|do|dena|bill|khata|khate|khaate|udhaar|udhar|naam|ji|bhai|bhaiya|seth|account|for|party|customer|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी|में|के|का|की|को)$/iu;

export function normalizePartyText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** True when the spoken words are plausibly a catalog item (an item always wins over a customer). */
export function isItemLikeText(text: string, items: readonly StockItem[]): boolean {
  if (items.length === 0) return false;
  const match = matchCatalogItem(text, items);
  return match.decision === 'AUTO_MATCH' || match.candidates.some((c) => c.score >= ITEM_LIKE_SCORE);
}

/**
 * The customer name a clause speaks, or undefined when the clause is not a customer reference.
 * "for Ramesh", "party Sharma" and any cue-word clause without digits ("Ramesh ji ke khate mein")
 * name a customer, unless the words could be a catalog item (then they stay an item).
 */
export function partyNameFromClause(clause: string, items: readonly StockItem[]): string | undefined {
  const prefix = clause.match(/^(?:for|party|customer|grahak|ग्राहक)\s+(.+)$/i);
  let name: string | undefined;
  if (prefix) {
    name = prefix[1]
      .trim()
      .split(/\s+/)
      .filter((w) => w && !PARTY_FILLER_RE.test(w))
      .join(' ');
  } else {
    if (!PARTY_CUE_RE.test(clause) || /\d/.test(clause)) return undefined;
    name = clause
      .split(/\s+/)
      .filter((w) => w && !PARTY_FILLER_RE.test(w))
      .join(' ');
  }
  if (!name || /\d/.test(name) || !/\p{L}/u.test(name)) return undefined;
  if (isItemLikeText(name, items)) return undefined;
  return name;
}

export type QuickPartyDecision =
  | { kind: 'AUTO'; party: PartyWithLive }
  | { kind: 'SUGGEST'; parties: PartyWithLive[] }
  | { kind: 'NONE' };

/**
 * Customer rule for the phone's offline parser: set the customer automatically only when the
 * match is AUTO_MATCH with a strong score AND the clause has a cue word or the spoken name is
 * exactly the party's name or alias. Otherwise the candidates are suggestions.
 */
export function resolveQuickOrderParty(
  clause: string,
  spokenName: string,
  parties: readonly PartyWithLive[],
): QuickPartyDecision {
  const match = matchParty(spokenName, parties, { clarifyThreshold: 0.65 });
  if (match.candidates.length === 0) return { kind: 'NONE' };
  const best = match.bestMatch as PartyWithLive | undefined;
  const score = best ? (match.candidates.find((c) => c.item === best)?.score ?? 0) : 0;
  const strong = match.decision === 'AUTO_MATCH' && best !== undefined && score >= AUTO_PARTY_SCORE;
  const key = normalizePartyText(spokenName);
  const exactName =
    best !== undefined &&
    [best.name, best.tallyName, ...best.aliases].some((n) => Boolean(n) && normalizePartyText(n) === key);
  if (best && strong && (PARTY_CUE_RE.test(clause) || exactName)) {
    return { kind: 'AUTO', party: best };
  }
  return {
    kind: 'SUGGEST',
    parties: match.candidates.slice(0, 2).map((c) => c.item as PartyWithLive),
  };
}
