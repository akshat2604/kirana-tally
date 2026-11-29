import { round2 } from './gst.js';
import type { MergeRecord, Party, StockItem } from './schemas.js';
import { isGenericItemWord, isLooseSugarWord } from './generic-words.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MatchDecision = 'AUTO_MATCH' | 'CLARIFY' | 'UNKNOWN';

export interface MatchCandidate<T> {
  item: T;
  score: number;
  matchedOn: 'exact' | 'alias' | 'phonetic' | 'fuzzy' | 'identifier';
  matchedText: string;
}

export interface MatchResult<T> {
  decision: MatchDecision;
  bestMatch?: T;
  candidates: MatchCandidate<T>[];
}

export interface MatchOptions {
  /** Minimum score for automatic match without clarification (default: 0.72). */
  autoMatchThreshold?: number;
  /** Minimum score gap between #1 and #2 candidate for auto-match (default: 0.12). */
  ambiguityMargin?: number;
  /** Minimum score to include in clarification candidates (default: 0.45). */
  clarifyThreshold?: number;
  /** Maximum number of candidates returned (default: 5). */
  maxCandidates?: number;
}

export interface MergeOptions {
  mergeId?: string;
  reason?: string;
  now?: string;
}

// ---------------------------------------------------------------------------
// Devanagari Transliteration & Kirana Synonym Registry
// ---------------------------------------------------------------------------

const DEVANAGARI_CONSONANTS: Readonly<Record<string, string>> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  क़: 'k',
  ख़: 'kh',
  ग़: 'g',
  ज़: 'z',
  ड़: 'r',
  ढ़: 'rh',
  फ़: 'f',
};

const DEVANAGARI_NUKTA_BASE: Readonly<Record<string, string>> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  ज: 'z',
  ड: 'r',
  ढ: 'rh',
  फ: 'f',
};

const DEVANAGARI_VOWELS: Readonly<Record<string, string>> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ऋ: 'ri',
  ऍ: 'e',
  ऎ: 'e',
  ए: 'e',
  ऐ: 'ai',
  ऑ: 'o',
  ऒ: 'o',
  ओ: 'o',
  औ: 'au',
  ॲ: 'a',
};

const DEVANAGARI_MATRAS: Readonly<Record<string, string>> = {
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'u',
  'ृ': 'ri',
  'ॅ': 'e',
  'े': 'e',
  'ॆ': 'e',
  'ै': 'ai',
  'ॉ': 'o',
  'ो': 'o',
  'ॊ': 'o',
  'ौ': 'au',
  'ं': 'n',
  'ँ': 'n',
  'ः': 'h',
  '्': '',
  '़': '',
};

/**
 * Lightweight Devanagari-to-Latin transliterator so Hindi/Mewari script queries
 * (e.g. "चीनी", "फॉर्च्यून तेल", "शर्मा जी") match English/Hinglish catalog items.
 */
export function transliterateDevanagari(input: string): string {
  if (!/[\u0900-\u097F]/.test(input)) return input;
  let out = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch in DEVANAGARI_VOWELS) {
      out += DEVANAGARI_VOWELS[ch];
    } else if (ch in DEVANAGARI_CONSONANTS) {
      // Check decomposed Nukta combination (e.g. फ + ़ -> f, ज + ़ -> z)
      const next = chars[i + 1];
      if (next === '़' && ch in DEVANAGARI_NUKTA_BASE) {
        out += DEVANAGARI_NUKTA_BASE[ch];
        i += 1;
      } else {
        out += DEVANAGARI_CONSONANTS[ch];
      }
      const after = chars[i + 1];
      // Add inherent 'a' unless followed by matra/halant or end of word
      if (
        after &&
        !(after in DEVANAGARI_MATRAS) &&
        /[\u0900-\u097F]/.test(after)
      ) {
        out += 'a';
      }
    } else if (ch in DEVANAGARI_MATRAS) {
      out += DEVANAGARI_MATRAS[ch];
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Common Hinglish / Mewari <-> English kirana grocery synonyms mapped to a shared
 * canonical phonetic token.
 */
const KIRANA_SYNONYMS: Readonly<Record<string, string>> = {
  // Oil
  tel: 'oil',
  tail: 'oil',
  oil: 'oil',
  // Sugar
  cheeni: 'sugar',
  chini: 'sugar',
  sugar: 'sugar',
  shakkar: 'sugar',
  shakar: 'sugar',
  // Flour
  aata: 'atta',
  atta: 'atta',
  ata: 'atta',
  flour: 'atta',
  // Salt
  namak: 'namak',
  namk: 'namak',
  salt: 'namak',
  // Rice
  chawal: 'chawal',
  chaval: 'chawal',
  rice: 'chawal',
  // Lentils / Pulses
  dal: 'dal',
  daal: 'dal',
  lentil: 'dal',
  lentils: 'dal',
  // Soap
  sabun: 'sabun',
  saabun: 'sabun',
  soap: 'sabun',
  // Tea
  chai: 'chai',
  chay: 'chai',
  tea: 'chai',
  // Milk
  doodh: 'doodh',
  dudh: 'doodh',
  milk: 'doodh',
  // Spices & staples
  haldi: 'haldi',
  turmeric: 'haldi',
  mirch: 'mirch',
  mirchi: 'mirch',
  chilli: 'mirch',
  chili: 'mirch',
  jeera: 'jeera',
  jira: 'jeera',
  zeera: 'jeera',
  cumin: 'jeera',
  dhaniya: 'dhaniya',
  dhania: 'dhaniya',
  coriander: 'dhaniya',
  ghee: 'ghee',
  ghi: 'ghee',
  dahi: 'dahi',
  curd: 'dahi',
  makkhan: 'makkhan',
  makhan: 'makkhan',
  butter: 'makkhan',
  gud: 'gud',
  gur: 'gud',
  jaggery: 'gud',
  biskut: 'biscuit',
  biskit: 'biscuit',
  biscuit: 'biscuit',
  biscuits: 'biscuit',
  // Detergent pronunciation variants
  saraf: 'surf',
  sarf: 'surf',
  surf: 'surf',
};

const PARTY_HONORIFICS = new Set([
  'ji',
  'jee',
  'bhai',
  'bhaiya',
  'bhayya',
  'sahab',
  'saab',
  'sa',
  'seth',
  'shri',
  'sri',
  'mr',
  'mrs',
  'ms',
  'dr',
  'uncle',
  'aunty',
  'kaka',
  'lala',
]);

// ---------------------------------------------------------------------------
// Phonetic Skeleton Engine
// ---------------------------------------------------------------------------

function normalizeText(input: string): string {
  return transliterateDevanagari(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function skeletonizeToken(rawToken: string): string {
  const token = KIRANA_SYNONYMS[rawToken] ?? rawToken;

  // Keep pure numeric tokens untouched (e.g. "500", "1")
  if (/^\d+$/.test(token)) return token;

  let s = token;

  // Preserve soft 'ch' sound as uppercase 'C' before hard 'c' -> 'k'
  s = s.replace(/ture/g, 'Cr');
  s = s.replace(/tun/g, 'Cn');
  s = s.replace(/(?:t|s)ion/g, 'sn');
  s = s.replace(/x/g, 'ks');
  s = s.replace(/c(?=[eiy])/g, 's');
  s = s.replace(/chh/g, 'C');
  s = s.replace(/ch/g, 'C');
  s = s.replace(/ck/g, 'k');
  s = s.replace(/q/g, 'k');
  s = s.replace(/c/g, 'k');

  // Indian / Rajasthani / Mewari phonetic equivalences
  s = s.replace(/ph/g, 'f');
  s = s.replace(/sh/g, 's');
  s = s.replace(/bh/g, 'b');
  s = s.replace(/kh/g, 'k');
  s = s.replace(/th/g, 't');
  s = s.replace(/dh/g, 'd');
  s = s.replace(/gh/g, 'g');
  s = s.replace(/jh/g, 'j');
  s = s.replace(/mh/g, 'm');
  s = s.replace(/nh/g, 'n');
  s = s.replace(/rh/g, 'r');
  s = s.replace(/lh/g, 'l');
  s = s.replace(/w/g, 'v');
  s = s.replace(/z/g, 'j');

  // Collapse repeated adjacent letters BEFORE stripping interior vowels
  // so doubled consonants ("atta" -> "ata", "maggi" -> "magi") unify while
  // vowel-separated identical consonants ("doodh" -> "dod" -> "dd", "tata" -> "tt") stay distinct.
  s = s.replace(/([a-zC])\1+/g, '$1');

  // Keep a leading vowel (if the token starts with one), strip interior/trailing vowels & silent 'y'
  const first = s[0] ?? '';
  const rest = s.slice(1).replace(/[aeiouy]/g, '');
  s = (first + rest).toLowerCase();

  return s || first.toLowerCase();
}

/**
 * Generates an Indian/Mewari/Hinglish phonetic skeleton for a string.
 * Collapses aspiration (`bh/b`, `kh/k`, `ph/f`, `th/t`, `dh/d`, `gh/g`, `chh/ch`, `sh/s`),
 * `v/w`, `z/j`, vowel reductions, repeated letters, and common Hinglish-English kirana synonyms
 * (`tel/oil`, `cheeni/chini/sugar`, `aata/atta/flour`, `namak/salt`, `chawal/rice`,
 * `dal/daal`, `sabun/soap`, `chai/tea`, `doodh/milk`).
 */
export function phoneticSkeleton(str: string): string {
  const norm = normalizeText(str);
  if (!norm) return '';
  return norm
    .split(' ')
    .filter(Boolean)
    .map((tok) => skeletonizeToken(tok))
    .filter(Boolean)
    .join(' ');
}

function stripPartyHonorifics(norm: string): string {
  const tokens = norm.split(' ').filter(Boolean);
  const filtered = tokens.filter((t) => !PARTY_HONORIFICS.has(t));
  return filtered.length > 0 ? filtered.join(' ') : norm;
}

// ---------------------------------------------------------------------------
// Fuzzy Similarity & Scoring
// ---------------------------------------------------------------------------

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[b.length];
}

function stringSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
}

interface TextScore {
  score: number;
  kind: 'exact' | 'phonetic' | 'fuzzy';
}

/**
 * Minimum raw (unskeletonized) similarity for a skeleton-only match when the spoken item is ONE
 * word. "forchun"/"fortune" (about 0.57) passes; "suresh"/"saras" (0.5) does not, so a lone
 * word cannot match the first word of "Saras Desi Ghee" by sound alone. Multi-word spoken items
 * are not gated: their words corroborate each other, and Devanagari spellings ("फॉर्च्यून ऑयल")
 * can be far from the Latin spelling.
 */
const LONE_WORD_RAW_MIN_SIMILARITY = 0.55;

/**
 * A skeleton-only match ("suresh" vs "saras", both "srs") is weak evidence: the spellings differ
 * too much. It counts as phonetic only when some raw query word and raw target word with that
 * skeleton are similar enough or are the same kirana synonym ("chai"/"tea").
 */
function hasPhoneticEvidence(
  qt: string,
  tt: string,
  qRaw: readonly string[],
  tRaw: readonly string[],
  minSimilarity: number,
): boolean {
  for (const rq of qRaw) {
    if (skeletonizeToken(rq) !== qt) continue;
    for (const rt of tRaw) {
      if (skeletonizeToken(rt) !== tt) continue;
      const sameSynonym = (KIRANA_SYNONYMS[rq] ?? rq) === (KIRANA_SYNONYMS[rt] ?? rt);
      if (sameSynonym || stringSimilarity(rq, rt) >= minSimilarity) return true;
    }
  }
  return false;
}

function scorePair(
  queryNorm: string,
  targetNorm: string,
  isParty: boolean,
): TextScore {
  const qClean = isParty ? stripPartyHonorifics(queryNorm) : queryNorm;
  const tClean = isParty ? stripPartyHonorifics(targetNorm) : targetNorm;

  if (!qClean || !tClean) return { score: 0, kind: 'fuzzy' };
  if (qClean === tClean) return { score: 1.0, kind: 'exact' };

  const qSkel = phoneticSkeleton(qClean);
  const tSkel = phoneticSkeleton(tClean);

  const qTokens = qSkel.split(' ').filter(Boolean);
  const tTokens = tSkel.split(' ').filter(Boolean);

  if (qTokens.length === 0 || tTokens.length === 0) {
    return { score: 0, kind: 'fuzzy' };
  }

  const qRaw = qClean.split(' ').filter(Boolean);
  const tRaw = tClean.split(' ').filter(Boolean);
  // Whole-string phonetic equality only counts when every word pair is backed by raw evidence.
  const minSimilarity = qTokens.length > 1 ? 0 : LONE_WORD_RAW_MIN_SIMILARITY;
  const wholeSkeletonBacked =
    qTokens.length === tTokens.length &&
    qTokens.every((qt, i) => hasPhoneticEvidence(qt, tTokens[i]!, qRaw, tRaw, minSimilarity));

  if (qSkel && qSkel === tSkel && wholeSkeletonBacked) {
    return { score: 0.95, kind: 'phonetic' };
  }

  let qSum = 0;
  const matchedTargetIndices = new Set<number>();

  for (const qt of qTokens) {
    let bestTokScore = 0;
    let bestIdx = -1;
    for (let j = 0; j < tTokens.length; j++) {
      const tt = tTokens[j];
      let sim: number;
      if (qt === tt) {
        // Skeleton-only equality needs raw evidence; identical raw words always pass.
        sim = hasPhoneticEvidence(qt, tt, qRaw, tRaw, minSimilarity) ? 1.0 : 0.45;
      } else if (
        Math.min(qt.length, tt.length) >= 3 &&
        (tt.startsWith(qt) || qt.startsWith(tt))
      ) {
        sim = 0.86;
      } else {
        const rawSim = stringSimilarity(qt, tt);
        sim = rawSim >= 0.6 ? rawSim * 0.9 : rawSim * 0.45;
      }
      if (sim > bestTokScore) {
        bestTokScore = sim;
        bestIdx = j;
      }
    }
    qSum += bestTokScore;
    if (bestIdx >= 0 && bestTokScore >= 0.7) {
      matchedTargetIndices.add(bestIdx);
    }
  }

  const queryCoverage = qSum / qTokens.length;
  const targetCoverage = matchedTargetIndices.size / tTokens.length;
  const tokenScore = queryCoverage * (0.78 + 0.22 * targetCoverage);

  // Joined skeleton comparison handles compound spacing differences ("parleg" vs "parle g")
  // Gate fuzzy joined matching to >= 0.78 so unrelated multi-word strings don't false-match
  const qJoined = qSkel.replace(/\s+/g, '');
  const tJoined = tSkel.replace(/\s+/g, '');
  const rawJoinedSim = stringSimilarity(qJoined, tJoined);
  const joinedSim =
    qJoined === tJoined
      ? wholeSkeletonBacked
        ? 0.94
        : 0
      : rawJoinedSim >= 0.78
        ? rawJoinedSim * 0.9
        : 0;

  // Raw normalized string similarity catches subtle cases where vowels disambiguate
  const rawSim = stringSimilarity(qClean, tClean) * 0.88;

  const bestScore = Math.max(tokenScore, joinedSim, rawSim);
  const kind: 'phonetic' | 'fuzzy' =
    queryCoverage >= 0.9 || qJoined === tJoined ? 'phonetic' : 'fuzzy';

  return { score: Math.min(0.99, Number(bestScore.toFixed(4))), kind };
}

function finalizeMatchResult<T>(
  scored: MatchCandidate<T>[],
  options: MatchOptions = {},
): MatchResult<T> {
  const autoMatchThreshold = options.autoMatchThreshold ?? 0.72;
  const ambiguityMargin = options.ambiguityMargin ?? 0.12;
  const clarifyThreshold = options.clarifyThreshold ?? 0.45;
  const maxCandidates = options.maxCandidates ?? 5;

  const sorted = scored
    .filter((c) => c.score >= clarifyThreshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCandidates);

  if (sorted.length === 0) {
    return { decision: 'UNKNOWN', candidates: [] };
  }

  const top = sorted[0];
  const second = sorted[1];

  // Auto-match if exact/identifier match is strictly higher than #2, OR top passes threshold with clear margin.
  const hasClearMargin =
    !second || top.score - second.score >= ambiguityMargin;

  if (top.score >= autoMatchThreshold && hasClearMargin) {
    return {
      decision: 'AUTO_MATCH',
      bestMatch: top.item,
      candidates: sorted,
    };
  }

  return {
    decision: 'CLARIFY',
    bestMatch: top.item,
    candidates: sorted,
  };
}

// ---------------------------------------------------------------------------
// Catalog Item & Party Matchers
// ---------------------------------------------------------------------------

/**
 * Matches a Hindi/Mewari/Hinglish/English query against catalog `StockItem[]`,
 * scoring across canonical name, Tally name, aliases (with alias boost), SKU, and barcode.
 */
export function matchCatalogItem(
  query: string,
  items: readonly StockItem[],
  options: MatchOptions = {},
): MatchResult<StockItem> {
  const trimmed = query.trim();
  const qNorm = normalizeText(trimmed);
  if (!trimmed || !qNorm || items.length === 0) {
    return { decision: 'UNKNOWN', candidates: [] };
  }

  const qLower = trimmed.toLowerCase();
  const candidates: MatchCandidate<StockItem>[] = [];

  for (const item of items) {
    // 1. Exact barcode (base or alternate pack/box) / SKU match
    const matchedAltBarcode = item.alternateUnits?.find(
      (alt) => alt.barcode && alt.barcode.trim().toLowerCase() === qLower,
    )?.barcode;
    const matchedIdentifier =
      item.barcode && item.barcode.trim().toLowerCase() === qLower
        ? item.barcode
        : item.sku && item.sku.trim().toLowerCase() === qLower
          ? item.sku
          : matchedAltBarcode;
    if (matchedIdentifier !== undefined) {
      candidates.push({
        item,
        score: 1.0,
        matchedOn: 'identifier',
        matchedText: matchedIdentifier,
      });
      continue;
    }

    let bestScore = 0;
    let bestKind: MatchCandidate<StockItem>['matchedOn'] = 'fuzzy';
    let bestText = item.name;

    // 2. Score canonical name and Tally name
    for (const label of [item.name, item.tallyName]) {
      const res = scorePair(qNorm, normalizeText(label), false);
      if (res.score > bestScore) {
        bestScore = res.score;
        bestKind = res.kind;
        bestText = label;
      }
    }

    // 3. Score aliases with slight alias boost for curated shop terminology
    for (const alias of item.aliases) {
      const res = scorePair(qNorm, normalizeText(alias), false);
      const boosted =
        res.kind === 'exact'
          ? 0.99
          : res.score >= 0.7
            ? Math.min(0.99, Number((res.score + 0.04).toFixed(4)))
            : res.score;
      if (boosted > bestScore) {
        bestScore = boosted;
        bestKind = res.kind === 'exact' || res.score >= 0.7 ? 'alias' : res.kind;
        bestText = alias;
      }
    }

    candidates.push({
      item,
      score: bestScore,
      matchedOn: bestKind,
      matchedText: bestText,
    });
  }

  return guardGenericItemWord(trimmed, items, candidates, finalizeMatchResult(candidates, options), options);
}

/**
 * A bare generic word ("tea") must not auto-match a branded item with extra words ("Tata Tea
 * Premium 250g"). Unless the shop taught that exact word as an alias (or the item is named
 * exactly), the match becomes CLARIFY with every catalog item containing the word, ranked.
 */
function guardGenericItemWord<T extends StockItem>(
  query: string,
  items: readonly T[],
  scored: MatchCandidate<T>[],
  result: MatchResult<T>,
  options: MatchOptions,
): MatchResult<T> {
  if (!isGenericItemWord(query)) return result;
  const queryNorm = normalizeText(query);
  // A word the shop taught (alias) or an item named exactly that wins outright: the shop's habit.
  const taught = scored.filter(
    (c) =>
      normalizeText(c.item.name) === queryNorm ||
      (c.item.tallyName !== undefined && normalizeText(c.item.tallyName) === queryNorm) ||
      c.item.aliases.some((alias) => normalizeText(alias) === queryNorm),
  );
  if (taught.length === 1) {
    const only = taught[0]!;
    return {
      decision: 'AUTO_MATCH',
      bestMatch: only.item,
      candidates: [only, ...result.candidates.filter((c) => c.item.id !== only.item.id)],
    };
  }
  if (result.decision !== 'AUTO_MATCH' || !result.bestMatch) return result;
  // Loose sugar is a real item in its own right when the shop stocks it ("Sugar (Loose Cheeni)").
  if (isLooseSugarWord(query) && items.some((i) => i.isLooseItem && itemHasWord(i, query))) {
    return result;
  }

  const top = result.bestMatch;

  const containing = scored
    .filter((c) => itemHasWord(c.item, query))
    .sort((a, b) => b.score - a.score);
  const ranked = (containing.length > 0 ? containing : result.candidates).slice(
    0,
    options.maxCandidates ?? 5,
  );
  return { decision: 'CLARIFY', bestMatch: top, candidates: ranked };
}

/** True when the item's name, Tally name or an alias contains the word (sound-alike tokens count). */
function itemHasWord(item: StockItem, word: string): boolean {
  const skels = phoneticSkeleton(word).split(' ').filter(Boolean);
  if (skels.length === 0) return false;
  return [item.name, item.tallyName, ...item.aliases].some((label) => {
    if (label === undefined) return false;
    const labelSkels = phoneticSkeleton(label).split(' ');
    // Every word of a multi-word phrase ("chai patti") must appear in the label.
    return skels.every((skel) => labelSkels.includes(skel));
  });
}

function normalizePhoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Matches a spoken or typed party reference (e.g. `"shrma ji"`, `"Ramesh bhaiya"`,
 * phone number, or alias) against `Party[]`, returning `AUTO_MATCH`, `CLARIFY`
 * (e.g. when multiple Sharmas exist), or `UNKNOWN`.
 */
export function matchParty(
  query: string,
  parties: readonly Party[],
  options: MatchOptions = {},
): MatchResult<Party> {
  const trimmed = query.trim();
  const qNorm = normalizeText(trimmed);
  if (!trimmed || !qNorm || parties.length === 0) {
    return { decision: 'UNKNOWN', candidates: [] };
  }

  const qDigits = normalizePhoneDigits(trimmed);
  const isPhoneQuery = /^\+?[\d\s-]{10,}$/.test(trimmed) && qDigits.length === 10;
  const candidates: MatchCandidate<Party>[] = [];

  for (const party of parties) {
    // 1. Exact 10-digit Indian phone match
    if (isPhoneQuery && party.phone && normalizePhoneDigits(party.phone) === qDigits) {
      candidates.push({
        item: party,
        score: 1.0,
        matchedOn: 'identifier',
        matchedText: party.phone,
      });
      continue;
    }

    let bestScore = 0;
    let bestKind: MatchCandidate<Party>['matchedOn'] = 'fuzzy';
    let bestText = party.name;

    for (const label of [party.name, party.tallyName]) {
      const res = scorePair(qNorm, normalizeText(label), true);
      if (res.score > bestScore) {
        bestScore = res.score;
        bestKind = res.kind;
        bestText = label;
      }
    }

    for (const alias of party.aliases) {
      const res = scorePair(qNorm, normalizeText(alias), true);
      const boosted =
        res.kind === 'exact'
          ? 0.99
          : res.score >= 0.7
            ? Math.min(0.99, Number((res.score + 0.04).toFixed(4)))
            : res.score;
      if (boosted > bestScore) {
        bestScore = boosted;
        bestKind = res.kind === 'exact' || res.score >= 0.7 ? 'alias' : res.kind;
        bestText = alias;
      }
    }

    candidates.push({
      item: party,
      score: bestScore,
      matchedOn: bestKind,
      matchedText: bestText,
    });
  }

  return finalizeMatchResult(candidates, options);
}

// ---------------------------------------------------------------------------
// Deduplication & Safe Merge Helpers
// ---------------------------------------------------------------------------

function mergeUniqueAliases(
  primaryNames: string[],
  existingAliases: string[],
  incomingAliases: string[],
): { allAliases: string[]; newlyAdded: string[] } {
  const seen = new Set<string>(
    primaryNames.map((n) => n.trim().toLowerCase()).filter(Boolean),
  );
  const allAliases: string[] = [];
  const newlyAdded: string[] = [];

  for (const a of existingAliases) {
    const clean = a.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      allAliases.push(clean);
    }
  }

  for (const a of incomingAliases) {
    const clean = a.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      allAliases.push(clean);
      newlyAdded.push(clean);
    }
  }

  return { allAliases, newlyAdded };
}

/**
 * Safely merges a duplicate `Party` into a canonical `primary` party, folding aliases,
 * filling missing metadata, combining signed opening balances, and returning an auditable `MergeRecord`.
 */
export function mergeParties(
  primary: Party,
  duplicate: Party,
  options: MergeOptions = {},
): { merged: Party; mergeRecord: MergeRecord } {
  if (primary.id === duplicate.id) {
    throw new Error(`Cannot merge party ${primary.id} with itself`);
  }
  if (primary.shopId !== duplicate.shopId) {
    throw new Error(
      `Cannot merge parties across different shops (${primary.shopId} vs ${duplicate.shopId})`,
    );
  }

  const { allAliases, newlyAdded } = mergeUniqueAliases(
    [primary.name, primary.tallyName],
    primary.aliases,
    [duplicate.name, duplicate.tallyName, ...duplicate.aliases],
  );

  const mergedRole: Party['role'] =
    primary.role === duplicate.role ? primary.role : 'BOTH';

  const merged: Party = {
    ...primary,
    tallyGuid: primary.tallyGuid ?? duplicate.tallyGuid,
    role: mergedRole,
    phone: primary.phone ?? duplicate.phone,
    gstin: primary.gstin ?? duplicate.gstin,
    stateCode: primary.stateCode ?? duplicate.stateCode,
    stateName: primary.stateName ?? duplicate.stateName,
    aliases: allAliases,
    openingBalance: round2(primary.openingBalance + duplicate.openingBalance),
  };

  const createdAt = options.now ?? new Date().toISOString();
  const mergeRecord: MergeRecord = {
    id: options.mergeId ?? `merge_party_${primary.id}_${duplicate.id}`,
    shopId: primary.shopId,
    entityType: 'PARTY',
    primaryId: primary.id,
    duplicateId: duplicate.id,
    mergedAliases: newlyAdded,
    duplicateTallyName: duplicate.tallyName,
    ...(duplicate.tallyGuid ? { duplicateTallyGuid: duplicate.tallyGuid } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    createdAt,
  };

  return { merged, mergeRecord };
}

/**
 * Safely merges a duplicate `StockItem` into a canonical `primary` item, folding aliases,
 * preserving primary pricing/GST configuration, filling missing metadata (SKU, barcode, HSN),
 * summing opening stock, and returning an auditable `MergeRecord`.
 */
export function mergeStockItems(
  primary: StockItem,
  duplicate: StockItem,
  options: MergeOptions = {},
): { merged: StockItem; mergeRecord: MergeRecord } {
  if (primary.id === duplicate.id) {
    throw new Error(`Cannot merge stock item ${primary.id} with itself`);
  }
  if (primary.shopId !== duplicate.shopId) {
    throw new Error(
      `Cannot merge stock items across different shops (${primary.shopId} vs ${duplicate.shopId})`,
    );
  }

  const { allAliases, newlyAdded } = mergeUniqueAliases(
    [primary.name, primary.tallyName],
    primary.aliases,
    [duplicate.name, duplicate.tallyName, ...duplicate.aliases],
  );

  const combinedOpeningStock =
    Math.round((primary.openingStock + duplicate.openingStock) * 1000) / 1000;

  const mergedAlternateUnits = (() => {
    const base = primary.alternateUnits ?? [];
    const extra = duplicate.alternateUnits ?? [];
    if (base.length === 0 && extra.length === 0) return undefined;
    const seenUnits = new Set(base.map((u) => u.unit.trim().toLowerCase()));
    const combined = [...base];
    for (const u of extra) {
      const key = u.unit.trim().toLowerCase();
      if (!seenUnits.has(key)) {
        seenUnits.add(key);
        combined.push(u);
      }
    }
    return combined;
  })();

  const merged: StockItem = {
    ...primary,
    tallyGuid: primary.tallyGuid ?? duplicate.tallyGuid,
    sku: primary.sku ?? duplicate.sku,
    barcode: primary.barcode ?? duplicate.barcode,
    hsnCode: primary.hsnCode ?? duplicate.hsnCode,
    mrp: primary.mrp ?? duplicate.mrp,
    openingRate: primary.openingRate ?? duplicate.openingRate,
    isQuickItem: primary.isQuickItem || duplicate.isQuickItem,
    ...(primary.isLooseItem !== undefined || duplicate.isLooseItem !== undefined
      ? { isLooseItem: primary.isLooseItem ?? duplicate.isLooseItem }
      : {}),
    ...(mergedAlternateUnits ? { alternateUnits: mergedAlternateUnits } : {}),
    ...(primary.priceStats || duplicate.priceStats
      ? { priceStats: primary.priceStats ?? duplicate.priceStats }
      : {}),
    aliases: allAliases,
    openingStock: combinedOpeningStock,
  };

  const createdAt = options.now ?? new Date().toISOString();
  const mergeRecord: MergeRecord = {
    id: options.mergeId ?? `merge_item_${primary.id}_${duplicate.id}`,
    shopId: primary.shopId,
    entityType: 'STOCK_ITEM',
    primaryId: primary.id,
    duplicateId: duplicate.id,
    mergedAliases: newlyAdded,
    duplicateTallyName: duplicate.tallyName,
    ...(duplicate.tallyGuid ? { duplicateTallyGuid: duplicate.tallyGuid } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    createdAt,
  };

  return { merged, mergeRecord };
}
