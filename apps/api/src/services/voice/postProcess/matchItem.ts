import { toPaise } from '@kirana/shared';
import { type LineContext, type PostProcessState, pushResolution } from './context.js';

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
