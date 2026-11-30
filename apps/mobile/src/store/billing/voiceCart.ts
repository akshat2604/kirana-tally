// Voice results applied to the cart (new items, guesses, spoken corrections).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { defaultOnPakkaBill } from '@kirana/shared';
import type { StockItem } from '@kirana/shared';
import type { CartLine, UnreadNote } from '../../types';
import type { ParseAiResponse, VoiceCartContextLine, VoiceLineResult } from '../../services/api';
import { makeClientId } from './ids';
import { upsertCartLine, invoiceLineToCartLine } from './cartLines';

export function cartToVoiceContext(cart: readonly CartLine[]): VoiceCartContextLine[] {
  return cart.map((l) => ({ itemId: l.itemId, itemName: l.itemName, qty: l.qty, unit: l.unit }));
}

export function normName(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/** Finds the cart lines a spoken correction refers to (by item id, else by name). */
function cartLinesForTarget(cart: readonly CartLine[], v: VoiceLineResult): CartLine[] {
  const id = v.targetItemId ?? v.line?.itemId;
  const byId = id ? cart.filter((l) => l.itemId === id) : [];
  if (byId.length > 0 || !v.itemText) return byId;
  const spoken = normName(v.itemText);
  if (!spoken) return [];
  return cart.filter((l) => {
    const name = normName(l.itemName);
    return name.includes(spoken) || spoken.includes(name);
  });
}

export interface VoiceCartChange {
  cart: CartLine[];
  added: number;
  updated: number;
  removed: number;
  newItems: number;
}

/**
 * Applies one recording's lines to the counter cart, in order:
 * ADD appends (merging qty like a tap would), SET replaces the item's existing line(s) with the
 * corrected one, REMOVE deletes the item's line(s).
 */
export function applyVoiceLinesToCart(
  cart: readonly CartLine[],
  voiceLines: readonly VoiceLineResult[],
  items: readonly StockItem[] = [],
): VoiceCartChange {
  let next = [...cart];
  let added = 0;
  let updated = 0;
  let removed = 0;
  let newItems = 0;

  for (const v of voiceLines) {
    if (v.action === 'REMOVE') {
      const targets = cartLinesForTarget(next, v);
      if (targets.length > 0) {
        next = next.filter((l) => !targets.includes(l));
        removed += 1;
      }
      continue;
    }
    if (!v.line) continue;
    const catalogItem = items.find((i) => i.id === v.line?.itemId);
    const cartLine = invoiceLineToCartLine(v.line, {
      isNewItem: v.isNewItem,
      needsCheck: v.guessed,
      spokenText: v.itemText,
      heardText: v.rawText,
      ...(v.guessed && v.reason ? { checkReason: v.reason } : {}),
      ...(catalogItem ? { onPakkaBill: defaultOnPakkaBill(catalogItem) } : {}),
      ...(v.suggestedRate !== undefined && v.suggestedRate > 0
        ? { suggestedRate: v.suggestedRate }
        : {}),
      ...(v.recommendationSource ? { recommendationSource: v.recommendationSource } : {}),
      ...(v.recommendationReason ? { recommendationReason: v.recommendationReason } : {}),
    });
    if (cartLine.isNewItem) newItems += 1;

    if (v.action === 'SET') {
      const targets = cartLinesForTarget(next, v);
      if (targets.length > 0) {
        const at = next.indexOf(targets[0]!);
        const keepFlags = targets[0]!;
        const replacement: CartLine = {
          ...cartLine,
          // A corrected qty without a new price keeps the price already agreed for this line.
          ...(cartLine.rate === 0 && keepFlags.rate > 0 ? { rate: keepFlags.rate } : {}),
        };
        next = next.filter((l) => !targets.includes(l));
        next.splice(at, 0, replacement);
        updated += 1;
        continue;
      }
    }
    next = upsertCartLine(next, cartLine);
    added += 1;
  }
  return { cart: next, added, updated, removed, newItems };
}

/**
 * A queued recording that was replayed after its bill had moved on can still join the open bill.
 * Added lines arrive as checks (`needsCheck`). Corrections (SET / REMOVE) and unused words are not
 * applied; they become "Not understood" notes so the shopkeeper decides.
 */
export function applyLateVoiceResult(
  cart: readonly CartLine[],
  notes: readonly UnreadNote[],
  result: ParseAiResponse,
  items: readonly StockItem[] = [],
): { cart: CartLine[]; notes: UnreadNote[] } {
  const voiceLines = result.voiceLines ?? [];
  const adds = voiceLines.filter((v) => v.action === 'ADD');
  const applied = applyVoiceLinesToCart(cart, adds, items).cart;
  const nextCart = applied.map((line) => {
    const prev = cart.find((c) => c.lineId === line.lineId);
    return prev === line ? line : { ...line, needsCheck: true };
  });

  const correctionTexts = voiceLines
    .filter((v) => v.action !== 'ADD')
    .map((v) => v.rawText ?? v.itemText)
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '');
  const unusedTexts = (result.unreadText ?? []).filter((text) => text.trim() !== '');
  const newNotes: UnreadNote[] = [...correctionTexts, ...unusedTexts].map((text) => ({
    id: makeClientId('unread'),
    text,
  }));
  return { cart: nextCart, notes: [...notes, ...newNotes] };
}
