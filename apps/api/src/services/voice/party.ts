import {
  type StockItem,
  type Party,
  matchCatalogItem,
  matchParty,
  AUTO_PARTY_SCORE,
  PARTY_CUE_RE,
  GENERIC_CASH_PARTY_RE,
  looksLikeCatalogItem,
  matchesItemByWords,
  partyMatchesStrongly,
  PARTY_LABEL_PREFIX_RE,
  PARTY_LABEL_SUFFIX_RE,
  stripPartyLabels,
  PARTY_CLAUSE_FOR_RE,
  MIN_PARTY_CANDIDATE_SCORE,
  resolvePartyDeterministically,
} from '@kirana/shared';
import { EXPLICIT_RUPEE_RE } from './text.js';
import { EXPLICIT_UNIT_TOKEN_RE } from './units.js';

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

export { PARTY_CUE_RE, AUTO_PARTY_SCORE };
export {
  GENERIC_CASH_PARTY_RE,
  looksLikeCatalogItem,
  matchesItemByWords,
  partyMatchesStrongly,
  PARTY_LABEL_PREFIX_RE,
  PARTY_LABEL_SUFFIX_RE,
  stripPartyLabels,
  PARTY_CLAUSE_FOR_RE,
  MIN_PARTY_CANDIDATE_SCORE,
  resolvePartyDeterministically,
};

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
