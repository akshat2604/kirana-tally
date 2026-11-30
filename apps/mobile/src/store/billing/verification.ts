// Verify, alias teaching and draft verification/GST checks.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { isProvisionalItemId, linesNeedingVerification } from '@kirana/shared';
import type { StockItem } from '@kirana/shared';
import type { CartLine, MobileDraft, UnreadNote } from '../../types';
import { normName } from './voiceCart';

/** Shopkeeper looked at a New / Check line and accepts it as it is. */
export function verifyCartLine(cart: readonly CartLine[], lineId: string): CartLine[] {
  return cart.map((l) => (l.lineId === lineId ? { ...l, needsCheck: false, verified: true } : l));
}

/**
 * The word the shopkeeper spoke, to save as an alias of the catalog item a best guess was
 * verified as, so the next "tea" matches directly. Undefined when nothing should be taught:
 * no spoken name, a provisional (new) item, a different item, more than 3 words, a pure number,
 * or a word the item already answers to.
 */
export function aliasToTeach(line: CartLine, item: StockItem | undefined): string | undefined {
  if (!line.spokenText || !item) return undefined;
  if (line.itemId !== item.id || isProvisionalItemId(item.id)) return undefined;
  const spoken = normName(line.spokenText);
  const words = spoken.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > 3) return undefined;
  if (!/\p{L}/u.test(spoken)) return undefined;
  if (words.every((w) => /^\d+$/.test(w))) return undefined;
  const known = [item.name, item.tallyName ?? '', ...item.aliases].map(normName);
  if (known.includes(spoken)) return undefined;
  return spoken;
}

/**
 * Lines that block "Make bill": new items and AI guesses nobody has verified yet, and any line
 * that would print as ₹0 (verified or not).
 */
export function cartLinesNeedingVerification(cart: readonly CartLine[]): CartLine[] {
  return cart.filter(
    (l) =>
      (l.overrideLineTotal ?? l.qty * l.rate) <= 0 ||
      ((l.isNewItem || l.needsCheck) && !l.verified) ||
      Boolean(l.gstNeedsPick),
  );
}

/**
 * "Make bill" is allowed only when no line needs a check and no "Not understood" note is open.
 */
export function canMakeBill(cart: readonly CartLine[], notes: readonly UnreadNote[]): boolean {
  return cartLinesNeedingVerification(cart).length === 0 && notes.length === 0;
}

export type DraftCheck =
  | { kind: 'KACHA_UNTAGGED'; count: number }
  | { kind: 'UNCLEAR_ITEMS'; count: number }
  | { kind: 'CUSTOMER' }
  | { kind: 'NEW_ITEM'; name: string }
  | { kind: 'NO_PRICE'; name: string }
  | { kind: 'GST_NOT_APPROVED'; name: string };

/** Where a draft line's GST rate came from (set by the server on the drafts routes). */
export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';

/** GST fields the drafts routes add to each line (absent on offline cart-built drafts). */
export interface DraftLineGstFields {
  gstSource?: DraftGstSource;
  gstApproved?: boolean;
}

/** Translation key for the small source word shown next to a draft line's GST rate. */
export function draftGstSourceKey(
  source: DraftGstSource | undefined,
): 'draftGstSourceTally' | 'draftGstSourceKnowledge' | 'draftGstSourceSuggested' | 'draftGstSourceUnknown' {
  switch (source) {
    case 'KNOWLEDGE':
      return 'draftGstSourceKnowledge';
    case 'SUGGESTED':
      return 'draftGstSourceSuggested';
    case 'UNKNOWN':
      return 'draftGstSourceUnknown';
    default:
      return 'draftGstSourceTally';
  }
}

/**
 * Local mirror of the server's approve-GST action: the line takes the chosen slab and is approved.
 * Other lines and the rest of the draft are unchanged.
 */
export function approveDraftLineGstLocally(
  draft: MobileDraft,
  lineIndex: number,
  gstSlab: number,
): MobileDraft {
  return {
    ...draft,
    lines: draft.lines.map((l, i) =>
      i === lineIndex
        ? ({ ...l, gstSlab, gstApproved: true } as MobileDraft['lines'][number])
        : l,
    ),
  };
}

/**
 * What still needs a person's check before a draft can become a bill (same rule as the server's
 * `draftVerificationChecks`). New items in a draft are verified by "Edit in Cart". A line whose GST
 * came from knowledge or a suggestion must be approved by the owner first.
 */
export function draftVerificationChecks(draft: MobileDraft): DraftCheck[] {
  const checks: DraftCheck[] = [];
  const kacha = draft.kachaBillResult;
  if (kacha && !kacha.isGstReady) {
    const count = kacha.lines.filter((l) => l.status !== 'AUTO_RESOLVED').length;
    checks.push({ kind: 'KACHA_UNTAGGED', count });
  } else if (!kacha && draft.lineClarifications?.length) {
    checks.push({ kind: 'UNCLEAR_ITEMS', count: draft.lineClarifications.length });
  }
  if (draft.partyCandidateIds?.length) checks.push({ kind: 'CUSTOMER' });
  for (const issue of linesNeedingVerification(draft.lines)) {
    checks.push(
      issue.reason === 'NEW_ITEM'
        ? { kind: 'NEW_ITEM', name: issue.itemName }
        : { kind: 'NO_PRICE', name: issue.itemName },
    );
  }
  for (const line of draft.lines as Array<MobileDraft['lines'][number] & DraftLineGstFields>) {
    // DEFAULT/HINT/GIVEN are the shared provisional-item GST sources (counter ask), not draft sources.
    const provisionalSource = (['DEFAULT', 'HINT', 'GIVEN'] as string[]).includes(String(line.gstSource));
    if (line.gstSource && !provisionalSource && line.gstSource !== 'ITEM' && line.gstApproved !== true) {
      checks.push({ kind: 'GST_NOT_APPROVED', name: line.itemName });
    }
  }
  return checks;
}
