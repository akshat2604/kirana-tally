import { phoneticSkeleton, transliterateDevanagari } from '@kirana/shared';
import { type ParsedLineResolution, type RawExtractedLine } from './types.js';

/**
 * Checks on the lines Gemini read from a photo, before they reach matching. Voice lines do not
 * pass through here. Three rules, from a review of real shop photos:
 * - a handwritten payment note ("300/- Paid") is not a bill line, so it is dropped (the transcript
 *   keeps it);
 * - an HSN code is kept only when it has 4, 6 or 8 digits (a "08" came from another column);
 * - an item name that shares no word with the line's own text is a name the photo does not show,
 *   so the line needs a check and is matched by the words on the line instead.
 */

export interface PhotoLineCleanup {
  lines: RawExtractedLine[];
  /** Index in `lines` -> why the line needs a check. */
  nameChecks: Map<number, string>;
}

const PAYMENT_NOTE_WORDS = new Set([
  'paid', 'jama', 'received', 'advance', 'baki', 'balance', 'total',
  'नकद', 'जमा', 'भुगतान', 'बाकी', 'कुल',
]);
const CURRENCY_WORDS = new Set(['rs', 'rupees', 'rupaye', 'रु', 'रुपये', 'रुपए', '₹']);
const UNIT_WORDS = new Set([
  'pcs', 'pc', 'pkt', 'pkts', 'packet', 'kg', 'kgs', 'gm', 'gram', 'ltr', 'ml', 'box', 'nos',
  'bag', 'bori', 'peti', 'dozen', 'nag', 'pieces', 'piece', 'unit', 'units',
]);
const WORD_RE = /[\p{L}\p{M}]{3,}/gu;

function wordsOf(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

/** True for a line with no item and no quantity whose text is only an amount and a payment word. */
export function isPaymentNoteLine(line: RawExtractedLine): boolean {
  if (line.itemText?.trim() || (line.qty !== undefined && line.qty !== null)) return false;
  const tokens = (line.rawText ?? '')
    .toLowerCase()
    .replace(/[0-9.,/\-–₹:=()]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.some((t) => PAYMENT_NOTE_WORDS.has(t))) return false;
  return tokens.every((t) => PAYMENT_NOTE_WORDS.has(t) || CURRENCY_WORDS.has(t));
}

/** 4, 6 or 8 digits (spaces and dots ignored); anything else is not an HSN code. */
export function sanitizePhotoHsn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[\s.]/g, '');
  return /^(\d{4}|\d{6}|\d{8})$/.test(digits) ? digits : null;
}

/**
 * The item name shares no 3-letter word with the line's own text. Returns the words of the line
 * without units (the name to match on), or undefined when the name is supported by the line.
 */
function unsupportedName(line: RawExtractedLine): { derived: string } | undefined {
  const itemText = line.itemText?.trim();
  const rawText = line.rawText?.trim();
  if (!itemText || !rawText) return undefined;
  const itemWords = wordsOf(itemText.toLowerCase());
  if (itemWords.length === 0) return undefined;
  // Same word in another script or spelling ("चीनी" / "chini" / "cheeni") supports the name.
  const rawWords = [...wordsOf(rawText.toLowerCase()), ...wordsOf(transliterateDevanagari(rawText).toLowerCase())];
  const rawLower = new Set(rawWords);
  const rawSounds = new Set(rawWords.map(phoneticSkeleton).filter((k) => k.length >= 2));
  const sounds = (w: string) => {
    const k = phoneticSkeleton(transliterateDevanagari(w));
    return k.length >= 2 && rawSounds.has(k);
  };
  if (itemWords.some((w) => rawLower.has(w) || sounds(w))) return undefined;
  const derived = (wordsOf(rawText) ?? []).filter((w) => !UNIT_WORDS.has(w.toLowerCase())).join(' ');
  return { derived };
}

export function cleanPhotoLines(raw: readonly RawExtractedLine[]): PhotoLineCleanup {
  const lines: RawExtractedLine[] = [];
  const nameChecks = new Map<number, string>();
  for (const line of raw) {
    if (isPaymentNoteLine(line)) continue;
    const cleaned: RawExtractedLine = { ...line, hsnCode: sanitizePhotoHsn(line.hsnCode) };
    const unsupported = unsupportedName(line);
    if (unsupported) {
      nameChecks.set(lines.length, `Photo name "${line.itemText}" is not on the line "${line.rawText}"`);
      if (unsupported.derived) cleaned.itemText = unsupported.derived;
    }
    lines.push(cleaned);
  }
  return { lines, nameChecks };
}

/** Lines with a name check are never a match: they need a check and the reason is shown first. */
export function applyNameChecks(
  resolutions: ParsedLineResolution[],
  checks: ReadonlyMap<number, string>,
): void {
  for (const r of resolutions) {
    const reason = checks.get(r.lineIndex);
    if (reason === undefined) continue;
    r.status = 'CLARIFY';
    r.clarificationType = 'ITEM_AMBIGUOUS';
    r.reason = r.reason ? `${reason}. ${r.reason}` : reason;
  }
}
