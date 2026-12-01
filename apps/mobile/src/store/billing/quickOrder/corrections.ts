// The server's spoken-order text rules for the phone's offline parser (drift item 4, owner
// decision 2026-12-01): Mewari words, spoken corrections (ADD / SET / REMOVE) and the
// Hindi/English duplicate check. Mirrors apps/api/src/services/voice/{fallbackParser,
// corrections,crossScript}.ts; the text rules themselves come from @kirana/shared.
import {
  detectSpokenCorrection,
  normalizeMewariQuantityText,
  parseIndianQuantity,
  phoneticSkeleton,
  transliterateDevanagari,
  type VoiceLineAction,
} from '@kirana/shared';
import type { CartLine } from '../../../types';
import { upsertCartLine } from '../cartLines';

/** Carried from clause to clause: "nahi nahi," alone means the next clause corrects the last line. */
export interface CorrectionState {
  pending: boolean;
}

/**
 * Reads one clause the way the server's text parser reads a segment: Mewari linkers and filler
 * words normalized, correction words stripped and turned into an action. Returns null when the
 * clause was only correction words. A correction that names no item ("nahi, 3 kilo") gets the
 * previous line's item words.
 */
export function prepareClause(
  rawClause: string,
  state: CorrectionState,
  previousItemText: string | undefined,
): { text: string; action: VoiceLineAction } | null {
  // Correction words first, then Mewari words, in the server's order ("kar do" is both).
  const correction = detectSpokenCorrection(rawClause);
  if (correction.onlyCorrectionWords) {
    state.pending = true;
    return null;
  }
  const action: VoiceLineAction = correction.action ?? (state.pending ? 'SET' : 'ADD');
  state.pending = false;
  let text = normalizeMewariQuantityText(correction.text);
  if (!text) return null;
  if (action !== 'ADD' && previousItemText) {
    const qty = parseIndianQuantity(text);
    const namesNoItem = (qty && !qty.remainingText.trim()) || /^\d+(?:\.\d+)?$/.test(text);
    if (namesNoItem) text = `${previousItemText} ${text}`;
  }
  return { text, action };
}

/** One parsed clause outcome, in spoken order. */
export type QuickOrderEntry =
  | { kind: 'line'; line: CartLine; action: VoiceLineAction }
  | { kind: 'remove'; itemId: string };

const DEVANAGARI_RE = /[ऀ-ॿ]/;
const norm = (t: string | undefined) => (t ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function soundsLikeNewItem(newLine: CartLine, other: CartLine): boolean {
  if (!newLine.isNewItem || !newLine.spokenText) return false;
  const skel = phoneticSkeleton(transliterateDevanagari(newLine.spokenText));
  if (!skel) return false;
  return [other.spokenText, other.itemName]
    .filter((n): n is string => Boolean(n))
    .some((n) => phoneticSkeleton(n) === skel);
}

/**
 * Drops a line that repeats another in the other script ("मैगी 2" + "maggi 2") or under another
 * name for the same item, with the same qty, unit and amount (server `dropCrossScriptDuplicates`).
 * The same words twice stay two lines. Keeps the catalog line, else the first.
 */
export function dropCrossScriptDuplicateLines(lines: readonly CartLine[]): CartLine[] {
  const dropped = new Set<CartLine>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      if (dropped.has(a) || dropped.has(b) || !a.spokenText || !b.spokenText) continue;
      if (a.qty !== b.qty || a.unit !== b.unit || a.overrideLineTotal !== b.overrideLineTotal) continue;
      const sameTarget = a.itemId === b.itemId;
      const crossScript =
        DEVANAGARI_RE.test(a.spokenText) !== DEVANAGARI_RE.test(b.spokenText) &&
        (sameTarget || soundsLikeNewItem(a, b) || soundsLikeNewItem(b, a));
      const synonym = sameTarget && norm(a.spokenText) !== norm(b.spokenText);
      if (!crossScript && !synonym) continue;
      const keepFirst = !(a.isNewItem && !b.isNewItem);
      dropped.add(keepFirst ? b : a);
    }
  }
  return lines.filter((l) => !dropped.has(l));
}

/**
 * Applies corrections inside one order (server `consolidateLineActions`): SET replaces the earlier
 * line for the item, REMOVE drops it. A SET/REMOVE with nothing earlier in this order refers to
 * the cart and is returned for `applyQuickOrderToCart`.
 */
export function consolidateQuickOrder(entries: readonly QuickOrderEntry[]): {
  lines: CartLine[];
  cartSets: CartLine[];
  cartRemovals: string[];
} {
  const kept: Array<{ line: CartLine; action: VoiceLineAction }> = [];
  const cartRemovals: string[] = [];
  for (const e of entries) {
    const itemId = e.kind === 'remove' ? e.itemId : e.line.itemId;
    if (e.kind === 'line' && e.action === 'ADD') {
      kept.push({ line: e.line, action: 'ADD' });
      continue;
    }
    const earlier = kept.filter((k) => k.line.itemId === itemId);
    for (const k of earlier) kept.splice(kept.indexOf(k), 1);
    if (e.kind === 'remove') {
      if (earlier.length === 0 && !cartRemovals.includes(itemId)) cartRemovals.push(itemId);
      continue;
    }
    kept.push({ line: e.line, action: earlier.length > 0 ? 'ADD' : 'SET' });
  }
  const lines = dropCrossScriptDuplicateLines(kept.filter((k) => k.action === 'ADD').map((k) => k.line));
  const cartSets = kept.filter((k) => k.action === 'SET').map((k) => k.line);
  return { lines, cartSets, cartRemovals };
}

/**
 * Puts a parsed order into the cart: removals first, then corrections (the corrected line takes
 * the old line's place and keeps its price when no new price was said), then new lines.
 */
export function applyQuickOrderToCart(
  cart: readonly CartLine[],
  parsed: { lines: readonly CartLine[]; cartSets?: readonly CartLine[]; cartRemovals?: readonly string[] },
): CartLine[] {
  const removals = new Set(parsed.cartRemovals ?? []);
  let next = cart.filter((l) => !removals.has(l.itemId));
  for (const set of parsed.cartSets ?? []) {
    const at = next.findIndex((l) => l.itemId === set.itemId);
    if (at === -1) {
      next = upsertCartLine(next, set);
      continue;
    }
    const old = next[at]!;
    const replacement: CartLine = {
      ...set,
      lineId: old.lineId,
      ...(set.rate === 0 && old.rate > 0 ? { rate: old.rate } : {}),
    };
    next = next.filter((l) => l.itemId !== set.itemId);
    next.splice(at, 0, replacement);
  }
  return parsed.lines.reduce((acc, l) => upsertCartLine(acc, l), next);
}
