/**
 * Spoken phrases like "one sugar ₹500" or "ek cheeni ki bori 5000": "one/ek" is usually just an
 * article, and bag/bori/katta/peti name a pack, not part of the item name.
 */

const PACK_WORDS: Array<[RegExp, string]> = [
  [/(?<![\p{L}\p{M}])(?:bag|bags|bori|bora|katta|katte|बोरी|बोरा|कट्टा|बैग)(?![\p{L}\p{M}])/iu, 'Bag'],
  [/(?<![\p{L}\p{M}])(?:box|boxes|peti|dabba|carton|पेटी|डब्बा|बॉक्स)(?![\p{L}\p{M}])/iu, 'Box'],
];

const MEASURE_RE =
  /(?<![\p{L}\p{M}])(?:kg|kgs|kilo|kilos|kilogram|g|gm|gms|gram|grams|pao|pav|paav|chhatak|l|ltr|litre|liter|ml|dozen|darjan|किलो|ग्राम|पाव|छटांक|लीटर|मिली|दर्जन)(?![\p{L}\p{M}])/iu;

export interface SpokenPackInfo {
  /** Canonical pack unit ("Bag" / "Box") when one was spoken. */
  packUnit?: string;
  /** A weight/volume/dozen measure was spoken ("1 kilo", "ek pao"). */
  hasMeasure: boolean;
  /** The phrase without the pack word, a leading "one/ek/1", or a dangling "ki". */
  withoutPack: string;
}

export function analyzeSpokenPack(phrase: string): SpokenPackInfo {
  let text = phrase;
  let packUnit: string | undefined;
  for (const [re, unit] of PACK_WORDS) {
    if (re.test(text)) {
      packUnit = unit;
      text = text.replace(re, ' ');
      break;
    }
  }
  const withoutPack = text
    .replace(/^\s*(?:one|ek|एक|1)\s+/iu, '')
    .replace(/\s+(?:ki|ka|ke|की|का|के|of)\s*$/iu, '')
    .replace(/^\s*(?:ki|of|की)\s+/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { ...(packUnit ? { packUnit } : {}), hasMeasure: MEASURE_RE.test(phrase), withoutPack };
}
