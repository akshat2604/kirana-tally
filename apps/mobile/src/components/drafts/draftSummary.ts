// Pure summary of a draft for the read-only Orders list (no React, testable on its own).
import { cartLinesNeedingVerification, draftVerificationChecks } from '../../store/billingLogic';
import { draftRef } from '../../store/actions/draftRef';
import type { DraftEdit, MobileDraft } from '../../types';

export { draftRef };

export const MAX_VISIBLE_LINES = 8;

export function draftLineTotal(l: { qty: number; rate: number; overrideLineTotal?: number | null }): number {
  return l.overrideLineTotal ?? l.qty * l.rate;
}

export interface DraftSummary {
  ref: string;
  /** False -> the title falls back to the walk-in text. */
  hasCustomer: boolean;
  total: number;
  lineCount: number;
  checkCount: number;
  /** ready = green dot, check = amber dot. */
  tone: 'ready' | 'check';
  visibleLines: MobileDraft['lines'];
  moreCount: number;
  /** Photo slip still waiting to be read (no items yet). */
  isPlaceholder: boolean;
  /** Changed on the Bill tab and not billed yet. */
  edited: boolean;
}

export function draftSummary(draft: MobileDraft, edit?: DraftEdit): DraftSummary {
  const checkCount = edit
    ? cartLinesNeedingVerification(edit.cart).length + edit.unreadNotes.length
    : draftVerificationChecks(draft).length;
  const lines: MobileDraft['lines'] = edit ? edit.cart : (draft.lines ?? []);
  const slipTotal = edit ? undefined : draft.kachaBillResult?.instantGrandTotal;
  return {
    ref: draftRef(draft.id),
    hasCustomer: Boolean(draft.partyName),
    total: slipTotal ?? lines.reduce((sum, l) => sum + draftLineTotal(l), 0),
    lineCount: lines.length,
    checkCount,
    tone: draft.status === 'READY' && checkCount === 0 ? 'ready' : 'check',
    visibleLines: lines.slice(0, MAX_VISIBLE_LINES),
    moreCount: Math.max(0, lines.length - MAX_VISIBLE_LINES),
    isPlaceholder: Boolean(draft.awaitingImageId),
    edited: Boolean(edit),
  };
}
