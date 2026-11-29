import { phoneticSkeleton, transliterateDevanagari } from '@kirana/shared';

/**
 * Words a shopkeeper says that are not a bill line: greetings, joiners, customer
 * and payment cue words. A run made only of these is never reported as "not understood".
 * Payment cues mirror CREDIT_HINT_RE / UPI_HINT_RE in gemini.ts (Latin and Devanagari).
 */
export const FILLER_WORDS: readonly string[] = [
  'ram ram sa',
  'ram ram',
  'namaste',
  'aur',
  'and',
  'ji',
  'bhi',
  'add',
  'items',
  'item',
  'price',
  'per',
  'is',
  'customer',
  'name',
  'naam',
  'khata',
  'khate',
  'udhaar',
  'udhar',
  'baaki',
  'baki',
  'credit',
  'account',
  'mein',
  'likh',
  'upi',
  'phonepe',
  'gpay',
  'paytm',
  'online',
  'qr',
  'scan',
  'राम',
  'सा',
  'नमस्ते',
  'और',
  'जी',
  'भी',
  'आइटम',
  'कस्टमर',
  'नाम',
  'खाता',
  'खाते',
  'उधार',
  'बाकी',
  'यूपीआई',
];

const DEVANAGARI_DIGIT_BASE = 0x966;

/**
 * Lower-cases, maps Devanagari digits to 0-9, transliterates Devanagari letters and
 * strips punctuation. Returns space-separated Latin words.
 */
function normaliseWord(word: string): string {
  const digits = word.replace(/[\u0966-\u096f]/g, (ch) =>
    String(ch.charCodeAt(0) - DEVANAGARI_DIGIT_BASE),
  );
  return transliterateDevanagari(digits)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensOf(text: string): string[] {
  return text
    .split(/\s+/)
    .map((w) => normaliseWord(w))
    .flatMap((n) => n.split(' '))
    .filter(Boolean);
}

/** Trims punctuation from the edges of a heard word, keeping its own script. */
function displayWord(word: string): string {
  return word.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
}

interface Unit {
  display: string;
  tokens: string[];
}

function unitsOf(text: string): Unit[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ({ display: displayWord(w), tokens: tokensOf(w) }))
    .filter((u) => u.tokens.length > 0 && u.display.length > 0);
}

const FILLER_PHRASES: string[][] = FILLER_WORDS.map((p) => tokensOf(p))
  .filter((t) => t.length > 0)
  .sort((a, b) => b.length - a.length);

function sameWord(a: string, b: string): boolean {
  return a === b || phoneticSkeleton(a) === phoneticSkeleton(b);
}

/** Number of heard words a filler phrase covers at `index`, or 0 when none starts there. */
function fillerLengthAt(units: readonly Unit[], index: number, extra: readonly string[][]): number {
  for (const phrase of [...extra, ...FILLER_PHRASES]) {
    if (index + phrase.length > units.length) continue;
    const matches = phrase.every(
      (word, k) => units[index + k]!.tokens.length === 1 && sameWord(units[index + k]!.tokens[0]!, word),
    );
    if (matches) return phrase.length;
  }
  return 0;
}

/**
 * Marks the heard words one used text accounts for. Each used phrase takes the start
 * that lets it cover the most still-unmarked heard words, in order, so a repeated word
 * ("kilo" in "2 kilo cheeni ... 5 kilo atta") is only used once per line.
 */
function consumeUsed(units: readonly Unit[], consumed: boolean[], tokens: readonly string[]): void {
  let best: number[] = [];
  for (let start = 0; start < units.length; start += 1) {
    if (consumed[start]) continue;
    const matches: number[] = [];
    let t = 0;
    for (let k = start; k < units.length && t < tokens.length; k += 1) {
      if (consumed[k]) continue;
      const token = tokens[t]!;
      if (units[k]!.tokens.some((u) => sameWord(u, token))) {
        matches.push(k);
        t += 1;
      }
    }
    if (matches.length > best.length) best = matches;
  }
  for (const k of best) consumed[k] = true;
}

/**
 * Finds the words of `transcript` that no bill line used. `used` holds every line's
 * rawText, the party text and the AI's unreadText. Returns runs of consecutive unused
 * words in transcript order; filler words break runs and are never reported.
 * Matching is by normalised word or its phonetic skeleton (sound-alike spellings count).
 */
export function findUnreadSpans(
  transcript: string,
  used: readonly string[],
  extraFiller: readonly string[] = [],
): string[] {
  const units = unitsOf(transcript);
  const consumed: boolean[] = units.map(() => false);
  for (const text of used) {
    consumeUsed(units, consumed, tokensOf(text));
  }
  const extra = extraFiller.map((p) => tokensOf(p)).filter((t) => t.length > 0);

  const spans: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 0) spans.push(run.join(' '));
    run = [];
  };

  let i = 0;
  while (i < units.length) {
    const fillerLength = fillerLengthAt(units, i, extra);
    if (fillerLength > 0) {
      flush();
      i += fillerLength;
      continue;
    }
    if (consumed[i]) {
      flush();
    } else {
      run.push(units[i]!.display);
    }
    i += 1;
  }
  flush();
  return spans;
}
