/**
 * Display name for a Tally master name. Accountants often prefix ledgers with markers such as
 * "X..", "." or ". x " (sorting / old-account marks) and write abbreviations with dots
 * ("AG.MEDIUM", "200GM."). Kiran shows the cleaned name; the exact Tally name is kept separately
 * (`tallyName`) so exports still match Tally.
 */
export function cleanTallyDisplayName(raw: string): string {
  const cleaned = raw
    // Leading dots/spaces, an optional x/X/xx/XX marker followed by dots or spaces, more dots.
    .replace(/^[\s.]*(?:[xX]{1,2}(?=[\s.]))?[\s.]*/, '')
    // A dot between a letter and a letter/digit is a separator ("AG.MEDIUM", "K.Kesrimal").
    .replace(/(?<=[A-Za-z])\.(?=[A-Za-z0-9])/g, ' ')
    // Dots after a word, before a space or the end ("TB. 104", "200GM.", "5/-.").
    .replace(/(?<=\S)\.+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw;
}
