// Pure helpers for "Not understood" phrases. No React Native imports, so they run under vitest.
//
// When the FIRST thing said in a voice order is not understood (usually the customer's name, as in
// "Jain Marketing customer name, telephone beedi do box"), it becomes a new-item line instead of a
// blocking note. Any shopkeeper can then turn either a note or that line into the customer.
import { buildProvisionalInvoiceLine, matchParty } from '@kirana/shared';
import type { CartLine, PartyWithLive, UnreadNote } from '../types';
import { AUTO_PARTY_SCORE, invoiceLineToCartLine } from './billingLogic';

const MATCH_OPTIONS = { clarifyThreshold: 0.65 } as const;

function norm(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;
}

/**
 * The unread phrase that was said first: it appears in the transcript before the heard text of the
 * first bill line (or there are no bill lines). Returns undefined when no phrase qualifies, or when
 * the first bill line's heard text cannot be found in the transcript (then every phrase stays a note).
 */
export function firstUnreadPhrase(
  transcript: string,
  unread: readonly string[],
  lines: ReadonlyArray<{ heardText?: string }>,
): string | undefined {
  const t = norm(transcript);
  if (!t.trim()) return undefined;
  const firstLine = lines.find((l) => l.heardText?.trim());
  const lineAt = firstLine ? t.indexOf(norm(firstLine.heardText!)) : -1;
  if (firstLine && lineAt < 0) return undefined;

  let best: { phrase: string; at: number } | undefined;
  for (const phrase of unread) {
    const u = norm(phrase);
    if (u.trim() === '') continue;
    const at = t.indexOf(u);
    if (at < 0) continue;
    if (firstLine && at >= lineAt) continue;
    if (!best || at < best.at) best = { phrase, at };
  }
  return best?.phrase;
}

/** True when this unread phrase is the one said first (see firstUnreadPhrase). */
export function isFirstUnreadPhrase(
  transcript: string,
  unread: string,
  lines: ReadonlyArray<{ heardText?: string }>,
): boolean {
  return firstUnreadPhrase(transcript, [unread], lines) !== undefined;
}

/**
 * A provisional new-item cart line for the first unread phrase. Price is 0 and the line is a new
 * item, so it blocks "Make bill" until it is priced and its GST is picked.
 */
export function firstUnreadPhraseLine(phrase: string): CartLine {
  const built = buildProvisionalInvoiceLine({ spokenName: phrase });
  return {
    ...invoiceLineToCartLine(built, { isNewItem: true, heardText: phrase }),
    unreadPhrase: true,
  };
}

/**
 * "Use as customer": removes the note or the first-phrase line with this id and returns the phrase
 * it carried (the customer name as heard). Unknown ids change nothing.
 */
export function applyUseAsCustomer(
  cart: readonly CartLine[],
  notes: readonly UnreadNote[],
  id: string,
): { cart: CartLine[]; notes: UnreadNote[]; name?: string } {
  const note = notes.find((n) => n.id === id);
  if (note) {
    return { cart: [...cart], notes: notes.filter((n) => n.id !== id), name: note.text.trim() || undefined };
  }
  const line = cart.find((l) => l.lineId === id && l.unreadPhrase);
  if (line) {
    const name = (line.heardText ?? line.itemName).trim();
    return {
      cart: cart.filter((l) => l.lineId !== id),
      notes: [...notes],
      name: name || undefined,
    };
  }
  return { cart: [...cart], notes: [...notes] };
}

/** The party a name clearly matches (AUTO_MATCH and strong score), or undefined. */
export function strongPartyForName(
  name: string,
  parties: readonly PartyWithLive[],
): PartyWithLive | undefined {
  const match = matchParty(name, parties, MATCH_OPTIONS);
  if (match.decision !== 'AUTO_MATCH' || !match.bestMatch) return undefined;
  const best = match.bestMatch as PartyWithLive;
  const score = match.candidates.find((c) => c.item === best)?.score ?? 0;
  return score >= AUTO_PARTY_SCORE ? best : undefined;
}
