import { type ParsedPartyResolution, type ParsedLineResolution } from './types.js';
import { type KachaBillResult, type DraftBillStatus } from '@kirana/shared';

export function deriveDraftStatus(
  party: ParsedPartyResolution | null,
  lines: readonly ParsedLineResolution[],
  kachaBillResult?: KachaBillResult,
): { draftStatus: DraftBillStatus; needsClarification: boolean } {
  const partyNeedsClarify = party !== null && party.decision !== 'AUTO_MATCH';
  const linesNeedClarify = lines.some((l) => l.status !== 'AUTO_MATCH');
  const kachaNeedsClarify = kachaBillResult ? !kachaBillResult.isGstReady : false;
  const needsClarification = partyNeedsClarify || linesNeedClarify || kachaNeedsClarify;

  if (needsClarification) {
    return { draftStatus: 'PENDING_CLARIFICATION', needsClarification: true };
  }
  if (lines.length === 0 && (!kachaBillResult || kachaBillResult.lineCount === 0)) {
    return { draftStatus: 'DRAFT', needsClarification: false };
  }
  return { draftStatus: 'READY', needsClarification: false };
}
