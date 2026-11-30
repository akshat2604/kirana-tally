import { type VoiceLineAction, type ParsedLineResolution } from './types.js';
import { toPaise, round2, provisionalItemIdFor, type InvoiceLineInput, fromPaise } from '@kirana/shared';
import { dropCrossScriptDuplicates } from './crossScript.js';

export const REMOVE_PHRASE_RE =
  /\s*(?:\b(?:hata\s*(?:do|de|dena|diya|dijiye)|hatao|nikal\s*(?:do|de|dena)|nikalo|cancel(?:\s*karo?)?|remove|rehne\s*do|rahne\s*do|mat\s*(?:do|dena|dalo|daalo))\b|हटा\s*(?:दो|दे|दीजिए)|निकाल\s*(?:दो|दे)|रहने\s*दो|मत\s*(?:दो|डालो)|नहीं\s*चाहिए)\s*/giu;

export const TRAILING_NO_RE = /\s+(?:nahi|nahin|nhi|नहीं)\s*$/iu;

export const SET_SUFFIX_RE = /\s+(?:(?:kar|kr)\s*(?:do|de|dena|dijiye|dijie)|karo|कर\s*(?:दो|दे|दीजिए))\s*$/iu;

export const CORRECTION_PREFIX_RE =
  /^(?:(?:nahi|nahin|nhi|na|galat|sorry|matlab|balki|nahi\s+nahi|नहीं|गलत|मतलब)[\s,.!।-]*)+/iu;

export const INSTEAD_OF_RE = /\b\d+(?:\.\d+)?\s*(?:[a-z]+\s+)?(?:ki|ke|की|के)\s+(?:jagah|jagha|जगह)\s+/iu;

/**
 * Spots spoken corrections in one comma/aur-separated segment and strips the correction words.
 * REMOVE: "maggi hata do", "tel cancel", "sabun nahi". SET: "cheeni 3 kilo kar do",
 * "atta 2 ki jagah 5", "nahi, 3 kilo".
 */
export function detectSpokenCorrection(segment: string): {
  text: string;
  action?: VoiceLineAction;
  onlyCorrectionWords: boolean;
} {
  let text = segment.trim();
  let action: VoiceLineAction | undefined;

  if (REMOVE_PHRASE_RE.test(text) || TRAILING_NO_RE.test(text)) {
    action = 'REMOVE';
    text = text.replace(REMOVE_PHRASE_RE, ' ').replace(TRAILING_NO_RE, ' ');
  }
  REMOVE_PHRASE_RE.lastIndex = 0;

  if (!action && CORRECTION_PREFIX_RE.test(text)) {
    action = 'SET';
    text = text.replace(CORRECTION_PREFIX_RE, '');
  }
  if (!action && INSTEAD_OF_RE.test(text)) {
    action = 'SET';
    text = text.replace(INSTEAD_OF_RE, ' ');
  }
  if (!action && SET_SUFFIX_RE.test(text)) {
    action = 'SET';
    text = text.replace(SET_SUFFIX_RE, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();
  return { text, ...(action ? { action } : {}), onlyCorrectionWords: Boolean(action) && !text };
}

export function lineAmountPaise(r: ParsedLineResolution): number {
  if (r.draftLine) {
    const l = r.draftLine;
    return toPaise(l.overrideLineTotal ?? round2(l.qty * l.rate));
  }
  return r.spokenAmount !== undefined ? toPaise(r.spokenAmount) : 0;
}

export function resolutionItemKey(r: ParsedLineResolution): string | undefined {
  return (
    r.draftLine?.itemId ??
    r.matchedItem?.id ??
    (r.itemText ? provisionalItemIdFor(r.itemText) : undefined)
  );
}

/**
 * Applies spoken corrections inside one recording, in order:
 * - SET replaces the earlier line for the same item ("2 kilo cheeni... nahi, 3 kilo");
 * - REMOVE drops earlier lines for the item ("maggi rehne do").
 * A SET/REMOVE with no earlier line in this recording is kept: it refers to the cart from an
 * earlier recording, and the counter app applies it there (a draft just treats SET as a line).
 */
export function consolidateLineActions(input: readonly ParsedLineResolution[]): {
  lines: ParsedLineResolution[];
  draftLines: InvoiceLineInput[];
  estimatedTotal: number;
} {
  const kept: ParsedLineResolution[] = [];
  for (const r of input) {
    const key = resolutionItemKey(r);
    const withTarget: ParsedLineResolution = key ? { ...r, targetItemId: key } : r;
    if (r.action === 'ADD' || !key) {
      kept.push(r.action === 'ADD' ? withTarget : { ...withTarget, action: 'ADD' });
      continue;
    }
    const earlier = kept.filter((k) => k.targetItemId === key);
    for (const e of earlier) kept.splice(kept.indexOf(e), 1);
    if (r.action === 'REMOVE') {
      if (earlier.length === 0) {
        // Refers to the cart; nothing to bill from this line.
        const { draftLine: _drop, ...rest } = withTarget;
        void _drop;
        kept.push({ ...rest, status: 'AUTO_MATCH' });
      }
      continue;
    }
    // SET: corrected line replaces what was said earlier in this recording.
    kept.push(earlier.length > 0 ? { ...withTarget, action: 'ADD' } : withTarget);
  }

  const lines = dropCrossScriptDuplicates(kept).map((r, i) => ({ ...r, lineIndex: r.lineIndex ?? i }));
  const draftLines = lines
    .filter((r) => r.action !== 'REMOVE' && r.draftLine)
    .map((r) => r.draftLine!);
  const totalPaise = lines
    .filter((r) => r.action !== 'REMOVE')
    .reduce((sum, r) => sum + lineAmountPaise(r), 0);
  return { lines, draftLines, estimatedTotal: fromPaise(totalPaise) };
}
