import type { DraftClarificationMeta, DraftLineClarificationMeta } from '../../types.js';
import type { AiParseResult } from '../gemini.js';

export function buildClarificationMetaFromParseResult(
  parsed: AiParseResult,
): DraftClarificationMeta | undefined {
  const rawPartyText =
    parsed.party && parsed.party.decision !== 'AUTO_MATCH'
      ? parsed.party.rawText
      : undefined;
  const partyCandidateIds =
    parsed.party && parsed.party.decision !== 'AUTO_MATCH'
      ? parsed.party.candidates.map((c) => c.partyId)
      : undefined;

  const lineClarifications: DraftLineClarificationMeta[] = [];

  if (parsed.kachaBillResult) {
    for (const kl of parsed.kachaBillResult.lines) {
      if (kl.status === 'AUTO_RESOLVED') continue;
      const candidateItemIds =
        kl.candidateItemIds.length > 0
          ? kl.candidateItemIds
          : Array.from(new Set(kl.priceHints.map((h) => h.itemId)));
      lineClarifications.push({
        lineIndex: kl.lineIndex,
        ...(kl.rawText ? { rawText: kl.rawText } : {}),
        ...(kl.itemText ? { itemText: kl.itemText } : {}),
        spokenAmount: kl.amount,
        candidateItemIds,
        status:
          kl.status === 'PRICE_ONLY'
            ? 'PRICE_ONLY'
            : kl.status === 'NEEDS_CLARIFICATION'
              ? 'CLARIFY'
              : 'UNKNOWN',
        reason: kl.reason,
      });
    }
  } else {
    for (const line of parsed.lines) {
      if (line.status === 'AUTO_MATCH') continue;
      lineClarifications.push({
        lineIndex: line.lineIndex,
        rawText: line.rawText,
        ...(line.itemText ? { itemText: line.itemText } : {}),
        ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
        ...(line.parsedQty !== undefined ? { qty: line.parsedQty } : {}),
        ...(line.parsedUnit ? { unit: line.parsedUnit } : {}),
        candidateItemIds: line.itemCandidates.map((c) => c.itemId),
        status: line.status,
        reason: line.reason,
      });
    }
  }

  if (!rawPartyText && lineClarifications.length === 0) {
    return undefined;
  }

  return {
    ...(rawPartyText ? { rawPartyText } : {}),
    ...(partyCandidateIds ? { partyCandidateIds } : {}),
    ...(lineClarifications.length > 0 ? { lineClarifications } : {}),
  };
}
