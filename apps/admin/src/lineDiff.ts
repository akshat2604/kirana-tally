// Pairs the lines the parser understood with the lines the owner approved, using the label diffs
// that the API stores on each recording (see services/knowledge/src/voice-log/types.ts).

/** One line as the parser understood it (mirrors VoiceLogParsedLine). */
export interface ParsedLine {
  itemText?: string | null;
  qty?: number | null;
  unit?: string | null;
  spokenAmount?: number | null;
  unitRate?: number | null;
  action?: 'ADD' | 'SET' | 'REMOVE' | null;
  status: string;
  matchedItemId?: string;
  matchedItemName?: string;
  isNewItem?: boolean;
}

/** One line on the approved bill (mirrors VoiceLogFinalLine). */
export interface FinalLine {
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
  rate: number;
  lineTotal: number;
}

/** A label diff (mirrors VoiceLogLineDiff). */
export interface LabelDiff {
  parsedIndex: number;
  diff: 'KEPT' | 'EDITED_QTY' | 'EDITED_RATE' | 'CHANGED_ITEM' | 'REMOVED';
  finalIndex?: number;
}

export type LinePairKind = LabelDiff['diff'] | 'ADDED';

export interface LinePair {
  left?: ParsedLine;
  right?: FinalLine;
  kind: LinePairKind;
}

/**
 * Understood lines first (in parser order), each paired with its approved line when it has one.
 * Approved lines that no diff points at were added by the owner and come last.
 */
export function lineDiff(understood: ParsedLine[], approved: FinalLine[], diffs: LabelDiff[]): LinePair[] {
  const rows: LinePair[] = [];
  const usedFinal = new Set<number>();
  const diffByParsed = new Map(diffs.map((d) => [d.parsedIndex, d]));

  understood.forEach((left, parsedIndex) => {
    const d = diffByParsed.get(parsedIndex);
    // A parsed line with no diff entry did not make it to the final bill.
    if (!d) {
      rows.push({ left, kind: 'REMOVED' });
      return;
    }
    const right = d.finalIndex !== undefined ? approved[d.finalIndex] : undefined;
    if (d.finalIndex !== undefined) usedFinal.add(d.finalIndex);
    rows.push({ left, right, kind: d.diff });
  });

  approved.forEach((line, index) => {
    if (!usedFinal.has(index)) rows.push({ right: line, kind: 'ADDED' });
  });

  return rows;
}
