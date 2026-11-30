import type { AiLineSnapshot } from '@kirana/shared';

/**
 * Compares the parser's first proposal for each draft line (`draft.aiLines`) with the lines the
 * owner confirmed. Pure: no I/O. Callers write the events through `recordCorrection`.
 *
 * Pairing (each side pairs at most once):
 *  1. same item id;
 *  2. leftover lines with the same qty and unit (the owner swapped the item).
 * Unpaired confirmed lines were added by the owner; unpaired proposals were removed. Neither is
 * a correction of a line, so neither produces an event.
 */

export interface ConfirmedDraftLine {
  itemId: string;
  qty: number;
  unit: string;
  rate: number;
  gstSlab: number;
  /** Effective value: true when the line goes on the GST (pakka) bill. */
  onPakkaBill: boolean;
}

export type CorrectedField = 'item' | 'qty' | 'unit' | 'rate' | 'gstSlab';

export interface LineCorrected {
  /** Index into the draft's lines (the confirmed order). */
  lineIndex: number;
  /** Only the changed fields, with the parser's value (`before`) and the owner's value (`after`). */
  before: Partial<Record<CorrectedField, string | number>>;
  after: Partial<Record<CorrectedField, string | number>>;
}

export interface PakkaToggled {
  lineIndex: number;
  before: boolean;
  after: boolean;
}

export interface LineCorrectionResult {
  corrected: LineCorrected[];
  pakkaToggled: PakkaToggled[];
}

const QTY_EPS = 0.0005;
const RATE_EPS = 0.005;
const norm = (s: string): string => s.trim().toLowerCase();

/** Pairs each confirmed line with its proposal; returns the proposal index per confirmed index. */
function pairProposals(
  proposals: readonly AiLineSnapshot[],
  confirmed: readonly ConfirmedDraftLine[],
): Array<number | undefined> {
  const pairOf: Array<number | undefined> = confirmed.map(() => undefined);
  const used: boolean[] = proposals.map(() => false);

  confirmed.forEach((line, ci) => {
    const pi = proposals.findIndex((p, j) => !used[j] && p.itemId === line.itemId);
    if (pi >= 0) {
      pairOf[ci] = pi;
      used[pi] = true;
    }
  });

  confirmed.forEach((line, ci) => {
    if (pairOf[ci] !== undefined) return;
    const pi = proposals.findIndex(
      (p, j) =>
        !used[j] && Math.abs(p.qty - line.qty) < QTY_EPS && norm(p.unit) === norm(line.unit),
    );
    if (pi >= 0) {
      pairOf[ci] = pi;
      used[pi] = true;
    }
  });

  return pairOf;
}

/** Compares proposals with confirmed lines. A draft without proposals yields no events. */
export function diffConfirmedLines(
  proposals: readonly AiLineSnapshot[] | undefined,
  confirmed: readonly ConfirmedDraftLine[],
): LineCorrectionResult {
  const result: LineCorrectionResult = { corrected: [], pakkaToggled: [] };
  if (!proposals || proposals.length === 0) return result;

  const pairOf = pairProposals(proposals, confirmed);
  confirmed.forEach((line, lineIndex) => {
    const pi = pairOf[lineIndex];
    if (pi === undefined) return;
    const proposal = proposals[pi]!;

    const before: LineCorrected['before'] = {};
    const after: LineCorrected['after'] = {};
    if (proposal.itemId !== line.itemId) {
      before.item = proposal.itemId;
      after.item = line.itemId;
    }
    if (Math.abs(proposal.qty - line.qty) >= QTY_EPS) {
      before.qty = proposal.qty;
      after.qty = line.qty;
    }
    if (norm(proposal.unit) !== norm(line.unit)) {
      before.unit = proposal.unit;
      after.unit = line.unit;
    }
    if (Math.abs(proposal.rate - line.rate) >= RATE_EPS) {
      before.rate = proposal.rate;
      after.rate = line.rate;
    }
    if (proposal.gstSlab !== line.gstSlab) {
      before.gstSlab = proposal.gstSlab;
      after.gstSlab = line.gstSlab;
    }
    if (Object.keys(after).length > 0) {
      result.corrected.push({ lineIndex, before, after });
    }

    if (proposal.onPakkaBill !== undefined && proposal.onPakkaBill !== line.onPakkaBill) {
      result.pakkaToggled.push({ lineIndex, before: proposal.onPakkaBill, after: line.onPakkaBill });
    }
  });
  return result;
}
