import { round2, type InvoiceLineInput } from '@kirana/shared';
import type { ParsedLineResolution } from '../gemini.js';

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mergeDraftLines(a: InvoiceLineInput, b: InvoiceLineInput): InvoiceLineInput {
  const merged: InvoiceLineInput = { ...a, qty: roundQty(a.qty + b.qty) };
  if (a.baseQty !== undefined || b.baseQty !== undefined) {
    merged.baseQty = roundQty(
      (a.baseQty ?? a.qty * (a.conversionFactor ?? 1)) +
        (b.baseQty ?? b.qty * (b.conversionFactor ?? 1)),
    );
  }
  if (a.overrideLineTotal !== undefined || b.overrideLineTotal !== undefined) {
    merged.overrideLineTotal = round2(
      (a.overrideLineTotal ?? a.qty * a.rate) + (b.overrideLineTotal ?? b.qty * b.rate),
    );
  }
  return merged;
}

/**
 * Applies the lines a swipe-reply produced to an existing draft, in order:
 * - ADD appends the line; it merges into an existing line only when itemId, unit and rate match.
 * - SET replaces the lines for that item (the new line takes the first old position; appended if none).
 * - REMOVE deletes the lines for that item.
 * Pure function: the caller saves the result.
 */
export function applyVoiceLinesToDraftLines(
  lines: readonly InvoiceLineInput[],
  voiceLines: readonly ParsedLineResolution[],
): InvoiceLineInput[] {
  let result: InvoiceLineInput[] = lines.map((l) => ({ ...l }));

  for (const voiceLine of voiceLines) {
    const incoming = voiceLine.draftLine;
    const targetItemId = voiceLine.targetItemId ?? incoming?.itemId;

    if (voiceLine.action === 'REMOVE') {
      if (!targetItemId) continue;
      result = result.filter((l) => l.itemId !== targetItemId);
      continue;
    }

    if (!incoming) continue;

    if (voiceLine.action === 'SET') {
      const key = targetItemId ?? incoming.itemId;
      const firstIdx = result.findIndex((l) => l.itemId === key);
      if (firstIdx < 0) {
        result.push({ ...incoming });
      } else {
        result = result
          .map((l, idx) => (idx === firstIdx ? { ...incoming } : l))
          .filter((l, idx) => idx === firstIdx || l.itemId !== key);
      }
      continue;
    }

    // ADD
    const mergeIdx = result.findIndex(
      (l) =>
        l.itemId === incoming.itemId && l.unit === incoming.unit && l.rate === incoming.rate,
    );
    if (mergeIdx >= 0) {
      result[mergeIdx] = mergeDraftLines(result[mergeIdx], incoming);
    } else {
      result.push({ ...incoming });
    }
  }

  return result;
}
