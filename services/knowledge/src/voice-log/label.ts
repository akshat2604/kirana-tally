import type {
  VoiceLineDiff,
  VoiceLogFinalLine,
  VoiceLogLabel,
  VoiceLogLineDiff,
  VoiceLogParsedLine,
  VoiceLogRecord,
} from './types.js';

export interface LabelMeta {
  invoiceId: string;
  invoiceNumber: string;
  /** Defaults to now. */
  labeledAt?: string;
}

const QTY_EPS = 0.0005;
const RATE_EPS = 0.005;

const norm = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

/**
 * Compares what the parser heard with the final bill the owner approved.
 *
 * Pairing, in order (each final line pairs at most once):
 *  1. same item id as the parsed line's `matchedItemId`;
 *  2. same name as the parsed line's `matchedItemName` (or `itemText`);
 *  3. leftover parsed line and leftover final line with the same qty and unit -> CHANGED_ITEM.
 * Unpaired parsed lines are REMOVED. Unpaired final lines are `addedByOwner`, except those whose
 * item was already on the cart before this recording (they came from an earlier voice order).
 *
 * For a paired line: qty differs -> EDITED_QTY; else parsed unitRate differs -> EDITED_RATE;
 * else KEPT. Lines without a parsed qty or rate are not compared on that field.
 */
export function labelFromFinalBill(
  record: VoiceLogRecord,
  finalLines: VoiceLogFinalLine[],
  meta: LabelMeta = { invoiceId: '', invoiceNumber: '' },
): VoiceLogLabel {
  const parsed = record.parsedLines;
  const finalUsed: boolean[] = finalLines.map(() => false);
  const pairOf: Array<number | undefined> = parsed.map(() => undefined);
  const changedOf: Array<number | undefined> = parsed.map(() => undefined);

  const pairBy = (matches: (p: VoiceLogParsedLine, f: VoiceLogFinalLine) => boolean): void => {
    parsed.forEach((p, pi) => {
      if (pairOf[pi] !== undefined) return;
      const fi = finalLines.findIndex((f, j) => !finalUsed[j] && matches(p, f));
      if (fi >= 0) {
        pairOf[pi] = fi;
        finalUsed[fi] = true;
      }
    });
  };

  pairBy((p, f) => Boolean(p.matchedItemId) && p.matchedItemId === f.itemId);
  pairBy((p, f) => {
    const name = norm(p.matchedItemName ?? p.itemText);
    return name.length > 0 && name === norm(f.itemName);
  });

  parsed.forEach((p, pi) => {
    if (pairOf[pi] !== undefined || p.qty == null) return;
    const fi = finalLines.findIndex(
      (f, j) =>
        !finalUsed[j] &&
        Math.abs(f.qty - (p.qty as number)) < QTY_EPS &&
        (!p.unit || norm(p.unit) === norm(f.unit)),
    );
    if (fi >= 0) {
      changedOf[pi] = fi;
      finalUsed[fi] = true;
    }
  });

  const diffs: VoiceLogLineDiff[] = parsed.map((p, pi) => {
    const paired = pairOf[pi];
    if (paired !== undefined) {
      const f = finalLines[paired]!;
      return { parsedIndex: pi, diff: diffForPaired(p, f), finalIndex: paired };
    }
    const changed = changedOf[pi];
    if (changed !== undefined) {
      return { parsedIndex: pi, diff: 'CHANGED_ITEM' as VoiceLineDiff, finalIndex: changed };
    }
    return { parsedIndex: pi, diff: 'REMOVED' as VoiceLineDiff };
  });

  const fromCart = new Set((record.currentCartContext ?? []).map((c) => c.itemId));
  const addedByOwner: number[] = [];
  finalLines.forEach((f, j) => {
    if (!finalUsed[j] && !fromCart.has(f.itemId)) addedByOwner.push(j);
  });

  return {
    labeledAt: meta.labeledAt ?? new Date().toISOString(),
    source: 'FINAL_BILL',
    invoiceId: meta.invoiceId,
    invoiceNumber: meta.invoiceNumber,
    finalLines: finalLines.map((f) => ({ ...f })),
    diffs,
    addedByOwner,
  };
}

function diffForPaired(p: VoiceLogParsedLine, f: VoiceLogFinalLine): VoiceLineDiff {
  if (p.qty != null && Math.abs(f.qty - p.qty) >= QTY_EPS) return 'EDITED_QTY';
  if (p.unitRate != null && Math.abs(f.rate - p.unitRate) >= RATE_EPS) return 'EDITED_RATE';
  return 'KEPT';
}
