/**
 * Unit synonym table: spoken, typed and Devanagari spellings of one unit map to a single canonical
 * unit name. Used to recognise that a bill line's unit ("Bag") and the item's Tally unit ("Beg")
 * are the same unit even when spelled differently.
 */

const UNIT_SYNONYMS: ReadonlyArray<readonly [canonical: string, words: readonly string[]]> = [
  ['Bag', ['bag', 'bags', 'bori', 'bora', 'katta', 'beg', 'बोरी', 'बोरा', 'कट्टा', 'बैग']],
  ['Box', ['box', 'boxes', 'peti', 'dabba', 'पेटी', 'डब्बा', 'बॉक्स']],
  ['Dozen', ['dozen', 'doz', 'darjan', 'दर्जन']],
  ['Kg', ['kg', 'kgs', 'kilo', 'kilos', 'किलो']],
  ['g', ['g', 'gm', 'gram', 'ग्राम']],
  ['Ltr', ['litre', 'liter', 'ltr', 'l', 'लीटर']],
  ['ml', ['ml', 'मिली']],
  ['Pcs', ['piece', 'pieces', 'pcs', 'pc', 'pic', 'nag', 'नग']],
  ['Pkt', ['packet', 'pkt', 'पैकेट']],
  ['Carton', ['carton', 'crt', 'cartons']],
  ['Bottle', ['bottle', 'botal', 'बोतल']],
  ['Jar', ['jar']],
  ['Tin', ['tin']],
  ['Set', ['set']],
];

const SYNONYM_TO_CANONICAL = new Map<string, string>();
for (const [canonical, words] of UNIT_SYNONYMS) {
  for (const word of words) SYNONYM_TO_CANONICAL.set(word, canonical);
}

/** Display list for pickers, in display order. */
export const COMMON_UNITS: readonly string[] = ['Kg', 'Bag', 'Box', 'Dozen', 'Pcs', 'Pkt', 'Ltr'];

function normaliseUnitWord(word: string): string {
  return word.trim().replace(/\.$/, '').trim().toLowerCase();
}

/** Canonical unit name for a spelling, or undefined when the word is not in the table. */
export function canonicalUnit(word: string): string | undefined {
  return SYNONYM_TO_CANONICAL.get(normaliseUnitWord(word));
}

/**
 * True when both spellings name the same unit. Known synonyms compare by canonical unit; unknown
 * units compare case-insensitively by their text.
 */
export function sameUnit(a: string, b: string): boolean {
  const canonicalA = canonicalUnit(a) ?? normaliseUnitWord(a);
  const canonicalB = canonicalUnit(b) ?? normaliseUnitWord(b);
  return canonicalA.toLowerCase() === canonicalB.toLowerCase();
}
