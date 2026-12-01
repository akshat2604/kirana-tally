// Customer decision for the offline quick-order parser. Uses the server's own rules from
// @kirana/shared party-rules (drift items 2 and 3, owner decision 2026-12-01).
import { AUTO_PARTY_SCORE, PARTY_CUE_RE, looksLikeCatalogItem, resolvePartyDeterministically } from '@kirana/shared';
import type { Party, StockItem } from '@kirana/shared';
import type { PartyWithLive } from '../../../types';

export { AUTO_PARTY_SCORE, PARTY_CUE_RE };

/** Same bar the server uses to call a spoken word "an item" (see gemini.ts looksLikeCatalogItem). */
export const ITEM_LIKE_SCORE = 0.7;

/** Words that carry no name when a customer clause is reduced to the name ("Ramesh ji ke khate mein"). */
export const PARTY_FILLER_RE =
  /^(?:ke|ka|ki|ko|mein|me|men|par|pe|liye|likho|likh|lo|do|dena|bill|khata|khate|khaate|udhaar|udhar|naam|ji|bhai|bhaiya|seth|account|for|party|customer|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी|में|के|का|की|को)$/iu;

export function normalizePartyText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * True when the spoken words are plausibly a catalog item (an item always wins over a customer),
 * except when a customer matches the words strongly and no item matches them exactly (server rule).
 */
export function isItemLikeText(
  text: string,
  items: readonly StockItem[],
  parties: readonly Party[] = [],
): boolean {
  return looksLikeCatalogItem(text, items, parties);
}

/**
 * The customer name a clause speaks, or undefined when the clause is not a customer reference.
 * "for Ramesh", "party Sharma" and any cue-word clause without digits ("Ramesh ji ke khate mein")
 * name a customer, unless the words could be a catalog item (then they stay an item).
 */
export function partyNameFromClause(
  clause: string,
  items: readonly StockItem[],
  parties: readonly Party[] = [],
): string | undefined {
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
  if (isItemLikeText(name, items, parties)) return undefined;
  return name;
}

export type QuickPartyDecision =
  | { kind: 'AUTO'; party: PartyWithLive }
  | { kind: 'SUGGEST'; parties: PartyWithLive[] }
  | { kind: 'NONE' };

/**
 * Customer rule for the phone's offline parser, the same as the server's
 * (`resolvePartyDeterministically` with `requireCue`): AUTO only with a strong match AND a cue word
 * (or the exact name/alias); generic words ("cash", "counter") and exact item names are never a
 * customer; look-alikes below 0.6 are not offered.
 */
export function resolveQuickOrderParty(
  clause: string,
  spokenName: string,
  parties: readonly PartyWithLive[],
  items: readonly StockItem[] = [],
): QuickPartyDecision {
  const res = resolvePartyDeterministically(spokenName, parties, {
    utterance: clause,
    items,
    requireCue: true,
  });
  if (!res || res.candidates.length === 0) return { kind: 'NONE' };
  if (res.decision === 'AUTO_MATCH' && res.party) return { kind: 'AUTO', party: res.party };
  const byId = new Map(parties.map((p) => [p.id, p]));
  const suggested = res.candidates
    .map((c) => byId.get(c.partyId))
    .filter((p): p is PartyWithLive => p !== undefined);
  return suggested.length > 0 ? { kind: 'SUGGEST', parties: suggested } : { kind: 'NONE' };
}
