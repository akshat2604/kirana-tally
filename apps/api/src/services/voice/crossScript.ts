import { type ParsedLineResolution } from './types.js';
import { phoneticSkeleton, transliterateDevanagari } from '@kirana/shared';

export const DEVANAGARI_RE = /[ऀ-ॿ]/;

/**
 * Safety net for Gemini listing one spoken item twice. Two ADD lines are the same item when:
 * - CROSS-SCRIPT: one is Devanagari and the other Latin ("चीनी 2 kg" + "cheeni 2 kg"), and they
 *   resolve to the same catalog item (or a provisional new item sounds like the other line); or
 * - SYNONYM: both resolve to the same target item under different names ("cheeni 2 kg" +
 *   "sugar 2 kg"), with a different spelling of the name.
 * In both cases the qty, unit and rupee amount must be equal. Identical texts ("maggi, maggi")
 * and different amounts ("cheeni 500 ki" + "cheeni ki bori 5000") stay two lines.
 * Keeps the line that matched a catalog item; otherwise keeps the first.
 */
export function dropCrossScriptDuplicates(lines: readonly ParsedLineResolution[]): ParsedLineResolution[] {
  const dropped = new Set<ParsedLineResolution>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      if (dropped.has(a) || dropped.has(b)) continue;
      if (a.action !== 'ADD' || b.action !== 'ADD' || !a.itemText || !b.itemText) continue;
      if (a.parsedQty !== b.parsedQty || a.parsedUnit !== b.parsedUnit || a.spokenAmount !== b.spokenAmount) {
        continue;
      }
      const crossScript =
        DEVANAGARI_RE.test(a.itemText) !== DEVANAGARI_RE.test(b.itemText) && isSameSpokenItem(a, b);
      const synonym =
        a.targetItemId !== undefined &&
        a.targetItemId === b.targetItemId &&
        normalizeSpokenItemText(a.itemText) !== normalizeSpokenItemText(b.itemText);
      if (!crossScript && !synonym) continue;
      const keepFirst = !(b.matchedItem && !a.matchedItem);
      dropped.add(keepFirst ? b : a);
    }
  }
  return lines.filter((l) => !dropped.has(l));
}

export function normalizeSpokenItemText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isSameSpokenItem(a: ParsedLineResolution, b: ParsedLineResolution): boolean {
  if (a.targetItemId && a.targetItemId === b.targetItemId) return true;
  return soundsLikeProvisional(a, b) || soundsLikeProvisional(b, a);
}

/** A provisional (new) item whose transliterated name sounds like the other line's name. */
export function soundsLikeProvisional(provisional: ParsedLineResolution, other: ParsedLineResolution): boolean {
  if (!provisional.isNewItem || !provisional.itemText) return false;
  const skel = phoneticSkeleton(transliterateDevanagari(provisional.itemText));
  if (!skel) return false;
  return [other.itemText, other.matchedItem?.name]
    .filter((n): n is string => Boolean(n))
    .some((n) => phoneticSkeleton(n) === skel);
}
