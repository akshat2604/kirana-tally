import { type DraftBillRecord } from '../../types.js';
import { type DraftLineWithGst, type DraftStoredLine } from './draftGst.js';
import { linesNeedingVerification } from '@kirana/shared';

/** Human-readable list of what still needs a person's check on a draft (empty = ready). */
export function draftVerificationChecks(
  draft: Pick<DraftBillRecord, 'lines' | 'clarificationMeta' | 'partyId'>,
): string[] {
  const checks: string[] = [];
  const meta = draft.clarificationMeta;
  const unclear = meta?.lineClarifications?.length ?? 0;
  if (unclear > 0) checks.push(`${unclear} unclear item${unclear === 1 ? '' : 's'} to pick`);
  if (meta?.rawPartyText && !draft.partyId) checks.push(`customer "${meta.rawPartyText}" to confirm`);
  for (const issue of linesNeedingVerification(draft.lines)) {
    checks.push(
      issue.reason === 'NEW_ITEM' ? `${issue.itemName} (new item)` : `${issue.itemName} (no price)`,
    );
  }
  for (const line of draft.lines as DraftStoredLine[]) {
    const gst = line as Partial<DraftLineWithGst>;
    if (gst.gstSource && gst.gstSource !== 'ITEM' && gst.gstApproved !== true) {
      checks.push(`GST not approved: ${line.itemName}`);
    }
  }
  return checks;
}
