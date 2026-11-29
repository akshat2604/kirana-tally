import { parseIndianQuantity } from './units.js';

/**
 * Per-unit price phrases spoken with an item: "kaju 250 gram 1000 rupaye kilo", "chawal 3 kilo,
 * 60 rupees per kg", "cheeni 44 ke bhav se", "badam 800 wala". The number is a RATE, not an amount,
 * and the words are not part of the item name.
 */

export type SpokenRateUnit = 'Kg' | 'Ltr' | 'Pcs';

export interface SpokenRate {
  /** Price per unit (rupees). */
  rate: number;
  /** Unit the rate is quoted for; undefined for bare "bhav" / "wala" (use the line's unit). */
  perUnit?: SpokenRateUnit;
  /** Text with the rate phrase (number + words) removed. */
  remainingText: string;
  /** The exact spoken rate phrase that was removed. */
  matchedText: string;
}

const NOT_WORD_CHAR_BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}])`;
const NOT_WORD_CHAR_AFTER = String.raw`(?![\p{L}\p{M}\p{N}])`;

const KILO_WORDS = String.raw`kilograms?|kilos?|kgs?|किलो|केजी`;
const LITRE_WORDS = String.raw`litres?|liters?|ltrs?|litr|लीटर`;
const PIECE_WORDS = String.raw`pieces?|pcs?|nag|नग`;
const UNIT_ALT = `(?:${KILO_WORDS}|${LITRE_WORDS}|${PIECE_WORDS})`;

const CURRENCY_ALT = String.raw`rupaye|rupay|rupya|rupiya|rupiye|rupees|rupee|rupaiya|rs\.?|inr|रुपये|रुपए|रुपया|रु|₹`;
const PER_ALT = String.raw`per|prati|प्रति`;
const LINK_ALT = String.raw`ka|ki|ke|का|की|के`;
const WALA_ALT = String.raw`wala|wali|wale|vala|vali|vale|वाला|वाली|वाले`;
const BHAV_ALT = String.raw`bhav|bhaav|भाव|hisaab|hisab|हिसाब`;
const SE_ALT = String.raw`se|से`;

/** A weight/volume word; a bare "wala" rate needs one of these elsewhere in the line. */
const WEIGHT_SAID_RE = new RegExp(
  String.raw`${NOT_WORD_CHAR_BEFORE}(?:kg|kgs|kilo|kilos|kilogram|gram|grams|gm|gms|g|ltr|litre|liter|ml|pao|pav|paav|adha|aadha|adhi|sawa|dedh|dhai|adhai|chhatak|half|किलो|ग्राम|लीटर|पाव|आधा|आधी|सवा|डेढ़|ढाई|छटांक)${NOT_WORD_CHAR_AFTER}`,
  'iu',
);

/**
 * "rs 1000 kg", "रु १००० किलो", "₹60 per kg": currency, amount, then the unit. Group 2 is the
 * "per" / "/" word when one was said. A prefix amount is a per-unit rate only with "per" or when it
 * is 10 or more (see `extractSpokenRate`); "rs 2 kg atta" is 2 kg of atta.
 */
const PREFIX_RATE_RE = new RegExp(
  String.raw`${NOT_WORD_CHAR_BEFORE}(?:${CURRENCY_ALT})\s*(\d+(?:,\d{3})*(?:\.\d+)?|[०-९]+)\s*(?:(${PER_ALT}|\/)\s*)?(${UNIT_ALT})${NOT_WORD_CHAR_AFTER}`,
  'iu',
);

function perUnitOf(word: string): SpokenRateUnit | undefined {
  const w = word.trim();
  if (new RegExp(`^(?:${KILO_WORDS})$`, 'iu').test(w)) return 'Kg';
  if (new RegExp(`^(?:${LITRE_WORDS})$`, 'iu').test(w)) return 'Ltr';
  if (new RegExp(`^(?:${PIECE_WORDS})$`, 'iu').test(w)) return 'Pcs';
  return undefined;
}

interface Candidate {
  /** Index where the rate phrase (trigger words) starts. */
  start: number;
  /** Index just after the rate phrase. */
  end: number;
  perUnit?: SpokenRateUnit;
  needsWeight: boolean;
}

function triggerCandidates(text: string): Candidate[] {
  const out: Candidate[] = [];
  const add = (re: RegExp, needsWeight: boolean, unitGroup?: number): void => {
    for (const m of text.matchAll(re)) {
      const index = m.index ?? 0;
      const unitWord = unitGroup !== undefined ? m[unitGroup] : undefined;
      const perUnit = unitWord ? perUnitOf(unitWord) : undefined;
      out.push({
        start: index,
        end: index + m[0].length,
        ...(perUnit ? { perUnit } : {}),
        needsWeight,
      });
    }
  };
  const flags = 'giu';
  // "1000 rupaye kilo", "60 rupees per kg", "1000 rs/kg", "1000 रुपये किलो", "1000 rupaye ka kilo"
  add(
    new RegExp(
      String.raw`(?:${CURRENCY_ALT})\s*(?:(?:${PER_ALT}|\/|${LINK_ALT})\s*)?(${UNIT_ALT})${NOT_WORD_CHAR_AFTER}`,
      flags,
    ),
    false,
    1,
  );
  // "1000 per kg", "1000/kg"
  add(new RegExp(String.raw`(?:${PER_ALT}|\/)\s*(${UNIT_ALT})${NOT_WORD_CHAR_AFTER}`, flags), false, 1);
  // "1000 ka kilo", "1000 के किलो"
  add(new RegExp(String.raw`(?:${LINK_ALT})\s*(${UNIT_ALT})${NOT_WORD_CHAR_AFTER}`, flags), false, 1);
  // "800 kilo wala"
  add(new RegExp(String.raw`(${UNIT_ALT})\s*(?:${WALA_ALT})${NOT_WORD_CHAR_AFTER}`, flags), false, 1);
  // "44 ke bhav (se)", "44 ka bhav", "44 ke hisaab se", "44 के भाव"
  add(
    new RegExp(
      String.raw`(?:(?:${LINK_ALT})\s*)?(?:${BHAV_ALT})(?:\s*(?:${SE_ALT}))?${NOT_WORD_CHAR_AFTER}`,
      flags,
    ),
    false,
  );
  // "1000 wala": only when a weight was said earlier in the line
  add(new RegExp(String.raw`(?:${WALA_ALT})${NOT_WORD_CHAR_AFTER}`, flags), true);

  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Reads the plain rupee number right before `start` (1-4 words). */
function numberBefore(
  text: string,
  start: number,
): { value: number; numStart: number } | undefined {
  const prefix = text.slice(0, start);
  const m = prefix.match(/(\S+(?:\s+\S+){0,3})\s*$/u);
  if (!m || m.index === undefined) return undefined;
  const words = [...m[1].matchAll(/\S+/gu)];
  for (let k = words.length; k >= 1; k--) {
    const chosen = words.slice(words.length - k);
    const candidate = chosen
      .map((w) => w[0])
      .join(' ')
      .replace(/₹/g, ' ');
    if (!/[\d०-९]/u.test(candidate)) continue;
    const pq = parseIndianQuantity(`${candidate} rupaye`);
    if (pq && pq.rupeeAmount !== undefined && pq.rupeeAmount > 0 && pq.remainingText.trim() === '') {
      return { value: round2(pq.rupeeAmount), numStart: m.index + (chosen[0].index ?? 0) };
    }
  }
  return undefined;
}

/**
 * Finds a per-unit rate phrase in a spoken item line. Returns undefined when there is none, so
 * "50 rupaye ki cheeni" (a total amount) and "kaju 200" (a plain amount) are left alone.
 */
export function extractSpokenRate(text: string): SpokenRate | undefined {
  if (!text || !text.trim()) return undefined;
  // Currency word first, then the amount, then the unit: "rs 1000 kg kaju", "₹ 60 per kg chawal".
  const prefix = PREFIX_RATE_RE.exec(text);
  if (prefix && prefix.index !== undefined) {
    const amount = Number(
      prefix[1]!.replace(/,/g, '').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)),
    );
    const saidPer = prefix[2] !== undefined;
    const unitWord = prefix[3]!;
    const perUnit = perUnitOf(unitWord);
    // "rs 2 kg atta" is 2 kg of atta, not a rate; "rs 1000 kg kaju" and "₹5 per kg" are rates.
    const isRate = saidPer || amount >= 10;
    if (Number.isFinite(amount) && amount > 0 && perUnit && isRate) {
      const before = text.slice(0, prefix.index);
      const after = text.slice(prefix.index + prefix[0].length);
      return {
        rate: round2(amount),
        perUnit,
        remainingText: `${before} ${after}`.replace(/\s+/g, ' ').trim(),
        matchedText: prefix[0].trim(),
      };
    }
  }
  for (const cand of triggerCandidates(text)) {
    const num = numberBefore(text, cand.start);
    if (!num) continue;
    const before = text.slice(0, num.numStart);
    const after = text.slice(cand.end);
    const remainingText = `${before} ${after}`.replace(/\s+/g, ' ').trim();
    if (cand.needsWeight && !WEIGHT_SAID_RE.test(remainingText)) continue;
    return {
      rate: num.value,
      ...(cand.perUnit ? { perUnit: cand.perUnit } : {}),
      remainingText,
      matchedText: text.slice(num.numStart, cand.end).trim(),
    };
  }
  return undefined;
}

const STRIP_WORDS_RE = new RegExp(
  String.raw`${NOT_WORD_CHAR_BEFORE}(?:${KILO_WORDS}|${LITRE_WORDS}|${PIECE_WORDS}|grams?|gms?|gm|ग्राम|ml|मिली|pao|pav|paav|पाव|packets?|pkts?|पैकेट|dozen|darjan|दर्जन|rupaye|rupay|rupya|rupiya|rupiye|rupees?|rupaiya|rs\.?|inr|रुपये|रुपए|रुपया|रु|per|prati|प्रति|bhav|bhaav|भाव|hisaab|hisab|हिसाब|${WALA_ALT}|${SE_ALT})${NOT_WORD_CHAR_AFTER}`,
  'giu',
);

const TRAILING_LINK_RE = new RegExp(String.raw`\s+(?:${LINK_ALT})$`, 'iu');

/**
 * Turns a spoken item phrase into a product name: drops numbers, units, rupee and rate words.
 * "kaju 250 gram kilo" -> "kaju", "badam 800 wala" -> "badam", "lal mirch" stays "lal mirch".
 * Never returns an empty string: falls back to the first word of the input.
 */
export function cleanSpokenItemName(text: string): string {
  const original = (text ?? '').trim();
  let s = original
    .replace(/₹/g, ' ')
    // a bare "g" is a unit only right after a number ("250 g"); "Parle G" keeps its G
    .replace(/([\d०-९])\s*g(?![\p{L}\p{M}])/giu, '$1 ')
    // numbers and attached units: "250", "1kg", "500gm"
    .replace(/\S*[\d०-९]\S*/gu, ' ')
    .replace(STRIP_WORDS_RE, ' ');
  let previous: string;
  do {
    previous = s;
    s = s
      .replace(/[,;:.\-–]+\s*$/u, '')
      .replace(/\s+/g, ' ')
      .trim();
    s = s.replace(TRAILING_LINK_RE, '').trim();
  } while (s !== previous);
  if (s) return s;
  return original.split(/\s+/u)[0] ?? original;
}
