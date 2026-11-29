/**
 * Bare category words a shopkeeper says without a brand or size ("tea", "tel", "atta").
 * A catalog item with extra words ("Tata Tea Premium 250g") is only a guess for these; the
 * owner must confirm it unless the shop has taught the exact word as an alias.
 */
const GENERIC_ITEM_WORDS: ReadonlySet<string> = new Set([
  // tea
  'tea', 'chai', 'chaay', 'चाय',
  // oil
  'oil', 'tel', 'तेल',
  // flour
  'atta', 'aata', 'आटा',
  // pulses
  'dal', 'daal', 'दाल',
  // rice
  'rice', 'chawal', 'चावल',
  // sugar (loose sugar is excluded by the matcher when the shop has a loose sugar item)
  'sugar', 'cheeni', 'चीनी',
  // soap
  'soap', 'sabun', 'साबुन',
  // salt
  'salt', 'namak', 'नमक',
  // misc
  'biscuit', 'biscuits', 'ghee', 'घी', 'masala', 'namkeen', 'shampoo', 'detergent', 'surf',
  'toothpaste', 'maida', 'besan', 'poha', 'sooji', 'rava',
]);

/**
 * Short generic phrases ("chai patti" = loose tea leaves, "khane ka tel" = cooking oil). Kept
 * small and conservative: a phrase that names a brand or a size is never generic.
 */
const GENERIC_ITEM_PHRASES: ReadonlySet<string> = new Set([
  'chai patti', 'chai ki patti', 'chaipatti', 'tea leaf', 'tea leaves',
  'khane ka tel', 'refined', 'refined oil',
  'sabun ki tikki', 'washing powder', 'kapde dhone ka powder',
]);

/** Sugar words: generic only when the shop has no loose sugar item to bill them against. */
const LOOSE_SUGAR_WORDS: ReadonlySet<string> = new Set(['sugar', 'cheeni', 'चीनी']);

/** Normalizes a spoken item name for the generic-word check (case, punctuation, spacing). */
function normalizeWord(text: string): string {
  return text
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when the whole spoken item is one bare generic word ("tea", "तेल", "Atta") or one of
 * the short generic phrases ("chai patti", "khane ka tel").
 */
export function isGenericItemWord(text: string): boolean {
  const norm = normalizeWord(text);
  if (norm.length === 0) return false;
  return GENERIC_ITEM_PHRASES.has(norm) || (!norm.includes(' ') && GENERIC_ITEM_WORDS.has(norm));
}

/** True for sugar words, which are generic only when no loose sugar item exists. */
export function isLooseSugarWord(text: string): boolean {
  return LOOSE_SUGAR_WORDS.has(normalizeWord(text));
}
