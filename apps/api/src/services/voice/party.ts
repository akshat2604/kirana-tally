import { type StockItem, type Party, matchCatalogItem, matchParty } from '@kirana/shared';
import { spokenWords, EXPLICIT_RUPEE_RE, normalizePartyKey } from './text.js';
import { EXPLICIT_UNIT_TOKEN_RE } from './units.js';
import { type ParsedPartyResolution } from './types.js';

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

export function isPlausiblePartyPhrase(
  candidate: string,
  parties: readonly Party[],
  items?: readonly StockItem[],
  options: { allowGenericCash?: boolean } = {},
): boolean {
  const clean = candidate.trim();
  if (!clean || !/\p{L}/u.test(clean)) return false;
  if (/\d/.test(clean)) return false;
  if (EXPLICIT_UNIT_TOKEN_RE.test(clean)) return false;
  if (EXPLICIT_RUPEE_RE.test(clean)) return false;
  if (!options.allowGenericCash && GENERIC_CASH_PARTY_RE.test(clean)) return false;
  if (looksLikeCatalogItem(clean, items, parties)) return false;
  return true;
}

export function extractPartyAndCleanUtterance(
  text: string,
  parties: readonly Party[],
  items?: readonly StockItem[],
): { partyText: string | null; cleanedText: string } {
  let working = text.trim();
  let partyText: string | null = null;

  // Pattern 1: "... shrma ji ra khata mein" / "Ramesh ke khate mein likh do"
  const khataPattern =
    /(?:^|[,\n;]|\baur\b|\band\b)\s*([^,\n;]+?)\s+(?:ra|ri|re|ke|ka|ki|रा|री|रे|के|का|की)\s+(?:khata|khate|account|naam|bill|खाता|खाते)\s*(?:mein|me|m|par|pe|में)?(?:\s+(?:likh\s*(?:do|lo|dena)?|daal\s*(?:do|de)?|jod\s*(?:do|de)?|add\s*karo?))?/i;
  const khataMatch = working.match(khataPattern);
  if (khataMatch) {
    const candidate = khataMatch[1]
      .replace(/\b(?:udhaar|udhar|baaki|cash|upi|bill|banao|de\s+do)\b/gi, '')
      .trim();
    if (candidate && !/\d/.test(candidate) && !looksLikeCatalogItem(candidate, items, parties)) {
      partyText = candidate;
      working = working.replace(khataMatch[0], ' ').trim();
    }
  }

  // Pattern 1b: the name just before the cue, with no comma: "cheeni 2 kilo Ramesh ji ke khate mein".
  // Only the last 1-2 words are considered, and only when they are a plausible customer.
  if (!partyText) {
    // Two words first ("Ramesh ji"), then one ("Suresh"), so a quantity before the name is not part of it.
    const cueTail = /\s+(?:ra|ri|re|ke|ka|ki|रा|री|रे|के|का|की)\s+(?:khata|khate|khaate|account|naam|खाता|खाते)\s*(?:mein|me|m|par|pe|में)?\s*$/iu;
    for (const width of [/(\S+\s+\S+)/, /(\S+)/]) {
      const tailMatch = working.match(new RegExp(`${width.source}${cueTail.source}`, 'iu'));
      if (!tailMatch) continue;
      const candidate = tailMatch[1].trim();
      if (/\d/.test(candidate) || looksLikeCatalogItem(candidate, items, parties)) continue;
      // The cue ("ke khate mein") is unambiguous, so it always leaves the item text. The name goes
      // to the party resolver, which sets it only when it is a strong match and otherwise suggests it.
      partyText = candidate;
      working = working.slice(0, tailMatch.index).trim();
      break;
    }
  }

  // Pattern 2: Explicit "Party: <name>" / "Customer <name>" / "Grahak <name>" / "Supplier <name>"
  if (!partyText) {
    const labelMatch = working.match(
      /(?:^|[,\n;])\s*(?:customer\s+name|party\s+name|naam|party|customer|grahak|ग्राहक|supplier|buyer|name)\s*(?:[:\-]\s*|\s+)([^,\n;]+)/iu,
    );
    if (
      labelMatch &&
      isPlausiblePartyPhrase(labelMatch[1], parties, items, { allowGenericCash: true })
    ) {
      partyText = labelMatch[1].trim();
      working = working.replace(labelMatch[0], ' ').trim();
    }
  }

  // Pattern 2b: Segment "for <name>", "ke liye <name>", "ke naam <name>" or "<name> ke liye/ke naam"
  if (!partyText) {
    const forPrefixMatch = working.match(
      /(?:^|[,\n;]|\baur\b|\band\b)\s*(?:for|ke\s+liye|ke\s+naam(?:\s+se)?|के\s+लिए|के\s+नाम(?:\s+से)?)\s+([^,\n;]+)/iu,
    );
    if (forPrefixMatch && isPlausiblePartyPhrase(forPrefixMatch[1], parties, items)) {
      partyText = forPrefixMatch[1].trim();
      working = working.replace(forPrefixMatch[0], ' ').trim();
    }
  }

  if (!partyText) {
    const forSuffixMatch = working.match(
      /(?:^|[,\n;]|\baur\b|\band\b)\s*([^,\n;]+?)\s+(?:ke\s+liye|ke\s+naam(?:\s+se)?|ka\s+naam|के\s+लिए|के\s+नाम(?:\s+से)?|का\s+नाम)(?=\s*(?:$|[,\n;]))/iu,
    );
    if (forSuffixMatch && isPlausiblePartyPhrase(forSuffixMatch[1], parties, items)) {
      partyText = forSuffixMatch[1].trim();
      working = working.replace(forSuffixMatch[0], ' ').trim();
    }
  }

  // Pattern 2c: "<Name> customer name" / "<Name> party name" / "<Name> naam se" ending a clause
  if (!partyText) {
    const cueSuffixMatch = working.match(
      /(?:^|[,\n;])\s*([^,\n;]+?)\s+(?:customer\s+name|party\s+name|naam\s+se)(?=\s*(?:$|[,\n;]))/iu,
    );
    if (cueSuffixMatch && isPlausiblePartyPhrase(cueSuffixMatch[1], parties, items)) {
      partyText = cueSuffixMatch[1].trim();
      working = working.replace(cueSuffixMatch[0], ' ').trim();
    }
  }

  // Pattern 3: Leading "<Name> ko <qty/item>" (e.g. "Ramesh bhaiya ko 2 kg atta")
  if (!partyText) {
    const koMatch = working.match(
      /^([a-zA-Z\u0900-\u097F.\s]{2,40}?)\s+(?:ko|ne|को)\s+(?=\d|₹|ek|do|teen|char|paanch|adha|pao|sawa|dedh|dhai|pachas|sau|एक|दो|तीन|चार|पांच|आधा|पाव)/i,
    );
    if (koMatch) {
      const candidate = koMatch[1].trim();
      const matched = matchParty(candidate, parties);
      if (
        !looksLikeCatalogItem(candidate, items, parties) &&
        (matched.decision !== 'UNKNOWN' || /\b(?:ji|bhaiya|bhai|seth|traders|store|mart)\b/i.test(candidate))
      ) {
        partyText = candidate;
        working = working.slice(koMatch[0].length).trim();
      }
    }
  }

  // Clean up standalone payment mode trailing words
  working = working
    .replace(/\b(?:udhaar|udhar|baaki|baki|credit|nakad|cash|upi|phonepe|gpay|paytm)\b/gi, ' ')
    .replace(/\b(?:likh\s*(?:do|lo|dena)|de\s+do|dedo|bill\s+banao|banao|chahiye)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { partyText, cleanedText: working };
}

/** Spoken cue words that say "this is a customer / khata" (Latin and Devanagari). */
export const PARTY_CUE_RE =
  /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|खाता|खाते|उधार|नाम|जी|ग्राहक)(?![\p{L}\p{M}])/iu;

/** "for Ramesh" at the start of a spoken clause is a customer cue ("for" alone is not). */
export const PARTY_CLAUSE_FOR_RE = /(?:^|[,;\n])\s*for\s+\p{L}/iu;

export const AUTO_PARTY_SCORE = 0.85;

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
export function resolvePartyDeterministically(
  partyText: string | null | undefined,
  parties: readonly Party[],
  options: {
    utterance?: string;
    lineItemTexts?: readonly string[];
    items?: readonly StockItem[];
    requireCue?: boolean;
  } = {},
): ParsedPartyResolution | null {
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
  const best = match.bestMatch && kept.some((c) => c.item === match.bestMatch) ? match.bestMatch : undefined;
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

/** True when the line text is a party name (score >= 0.85) and not an exact item name, alias or whole word. */
export function looksLikePartyNotItem(
  text: string,
  items: readonly StockItem[],
  parties: readonly Party[],
): boolean {
  if (!parties.length) return false;
  const clean = stripPartyLabels(text).name;
  if (!clean) return false;
  const partyTop = matchParty(clean, parties).candidates[0];
  if (!partyTop || partyTop.score < 0.85) return false;
  const itemTop = matchCatalogItem(text, items).candidates[0];
  const exactItem =
    itemTop !== undefined &&
    (itemTop.matchedOn === 'exact' || itemTop.matchedOn === 'alias' || itemTop.matchedOn === 'identifier');
  return !exactItem && !matchesItemByWords(text, items);
}
