import { toPaise } from '@kirana/shared';
import { looksLikePartyNotItem } from '../party.js';
import { type LineContext, type LineWithItem, type PostProcessState, pushResolution } from './context.js';

export function requireItemText(line: LineContext, state: PostProcessState): void {
    pushResolution(state, line, {
      lineIndex: line.idx,
      rawText: line.rawText,
      status: 'UNKNOWN',
      clarificationType: 'UNKNOWN_ITEM',
      reason: line.spokenAmount
        ? `Price-only entry (₹${line.spokenAmount}) with no item name`
        : 'No item name detected',
      itemCandidates: [],
      ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
    });
    if (line.spokenAmount !== undefined) state.totalPaise += toPaise(line.spokenAmount);
}

export function dropCustomerNameLine(line: LineWithItem, state: PostProcessState): 'done' | void {
  // Gemini sometimes returns a customer's name as an item line. A strong party match that is not an
  // exact item name (name, alias or whole word) becomes a customer suggestion, never an item.
  if (looksLikePartyNotItem(line.itemText, state.ctx.items, state.ctx.parties)) {
    if (!state.options.partyText && !state.detectedPartyText) {
      state.detectedPartyText = line.itemText;
    }
    return 'done';
  }
}
