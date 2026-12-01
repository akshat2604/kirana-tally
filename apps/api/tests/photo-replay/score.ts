/**
 * Photo replay scorer (pure, no I/O). Compares what Gemini read from one bill photo with the
 * expected answers in `cases/<id>.json`. See README.md in this folder.
 */

export interface PhotoExpectedLine {
  /** Item text as printed on the photo (matched loosely: most of its words must appear). */
  item: string;
  qty?: number;
  unit?: string;
  rate?: number;
  total?: number;
  /** `null` = no HSN printed on the bill, so any value is wrong. A string = must match. Omit = not checked. */
  hsn?: string | null;
}

export interface PhotoReplayCase {
  id: string;
  recordId: string;
  /** `draft` until the owner confirms the expected answers. Scored the same either way. */
  status: 'draft' | 'confirmed';
  /** The printed item-column and totals text of the photo, as read by a reviewer. Used to check names. */
  printedText: string;
  expected: {
    /** ISO date, or null when the bill shows none. Omit = not checked. */
    invoiceDate?: string | null;
    /** One value or the accepted values (a conflicting photo accepts both). Omit = not checked. */
    paymentMode?: string | string[];
    lines: PhotoExpectedLine[];
    /** Words that must not form a bill line (any line containing all words of one entry is junk). */
    notLines?: string[];
  };
  note?: string;
}

/** What the app read from one photo, one entry per line the app kept. */
export interface PhotoObservedLine {
  rawText: string;
  itemText: string;
  qty: number | null;
  unit: string | null;
  rate: number | null;
  total: number | null;
  hsnCode: string | null;
  /** Catalog item the line was matched to, if any. */
  matchedName: string | null;
}

export interface PhotoObservation {
  invoiceDate: string | null;
  paymentMode: string | null;
  lines: PhotoObservedLine[];
}

export interface PhotoCaseScore {
  caseId: string;
  /** 0..1, weighted: line recall 0.4, field accuracy 0.3, header 0.1, clean lines 0.2. */
  score: number;
  expectedLines: number;
  foundLines: number;
  extraLines: number;
  junkLines: number;
  nameUnsupported: number;
  fieldChecks: number;
  fieldErrors: number;
  headerChecks: number;
  headerErrors: number;
  failures: string[];
}

const MATCH_THRESHOLD = 0.5;
const RATE_TOLERANCE = 0.01;

/** Upper-case words of 2+ characters (digits included), for loose comparison. */
export function wordsOf(text: string): string[] {
  return text
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length >= 2);
}

/** Share of the expected words that appear in the observed text (0..1). */
export function coverage(expectedItem: string, observedText: string): number {
  const expected = wordsOf(expectedItem);
  if (expected.length === 0) return 0;
  const observed = new Set(wordsOf(observedText));
  const hits = expected.filter((w) => observed.has(w)).length;
  return hits / expected.length;
}

/** A junk entry matches a line when the line contains every word of it (case-insensitive). */
function isJunk(line: PhotoObservedLine, notLine: string): boolean {
  const text = `${line.itemText} ${line.rawText}`.toLowerCase();
  const words = notLine.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => text.includes(w));
}

/** A matched catalog name is supported when one of its 3+ letter words appears on the printed photo. */
function nameSupported(matchedName: string, printedText: string): boolean {
  const printed = new Set(wordsOf(printedText));
  const nameWords = matchedName
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length >= 3);
  if (nameWords.length === 0) return true;
  return nameWords.some((w) => printed.has(w));
}

function sameText(a: string | null, b: string | null | undefined): boolean {
  return (a ?? '').trim().toUpperCase() === (b ?? '').trim().toUpperCase();
}

function close(a: number | null, b: number | undefined, tolerance: number): boolean {
  return a !== null && b !== undefined && Math.abs(a - b) <= tolerance;
}

/** Scores one photo. Lines are paired greedily by item-text coverage (>= 50%). */
export function scorePhotoCase(c: PhotoReplayCase, obs: PhotoObservation): PhotoCaseScore {
  const failures: string[] = [];
  const claimed = new Set<number>();
  const exp = c.expected;
  let foundLines = 0;
  let fieldChecks = 0;
  let fieldErrors = 0;

  exp.lines.forEach((want, i) => {
    let best = -1;
    let bestCover = 0;
    obs.lines.forEach((line, j) => {
      if (claimed.has(j)) return;
      const cover = coverage(want.item, `${line.itemText} ${line.rawText}`);
      if (cover > bestCover) {
        bestCover = cover;
        best = j;
      }
    });
    if (best < 0 || bestCover < MATCH_THRESHOLD) {
      failures.push(`line ${i + 1} missing: ${want.item}`);
      return;
    }
    claimed.add(best);
    foundLines += 1;
    const got = obs.lines[best]!;
    const check = (label: string, ok: boolean, detail: string) => {
      fieldChecks += 1;
      if (!ok) {
        fieldErrors += 1;
        failures.push(`${want.item}: ${label} ${detail}`);
      }
    };
    if (want.qty !== undefined) {
      check('qty', got.qty !== null && Math.abs(got.qty - want.qty) < 0.005, `want ${want.qty} got ${got.qty}`);
    }
    if (want.unit !== undefined) {
      check('unit', sameText(got.unit, want.unit), `want ${want.unit} got ${got.unit}`);
    }
    if (want.rate !== undefined) {
      check('rate', close(got.rate, want.rate, RATE_TOLERANCE), `want ${want.rate} got ${got.rate}`);
    }
    if (want.total !== undefined) {
      check('total', close(got.total, want.total, RATE_TOLERANCE), `want ${want.total} got ${got.total}`);
    }
    if (want.hsn !== undefined) {
      const ok = want.hsn === null ? !got.hsnCode : sameText(got.hsnCode, want.hsn);
      check('hsn', ok, `want ${want.hsn ?? 'none'} got ${got.hsnCode ?? 'none'}`);
    }
  });

  const extraLines = obs.lines.length - claimed.size;
  let junkLines = 0;
  for (const line of obs.lines) {
    if ((exp.notLines ?? []).some((n) => isJunk(line, n))) {
      junkLines += 1;
      failures.push(`not a bill line: ${line.rawText}`);
    }
  }
  let nameUnsupported = 0;
  for (const line of obs.lines) {
    if (line.matchedName && !nameSupported(line.matchedName, c.printedText)) {
      nameUnsupported += 1;
      failures.push(`matched "${line.matchedName}" but the photo shows "${line.itemText}"`);
    }
  }

  let headerChecks = 0;
  let headerErrors = 0;
  if (exp.invoiceDate !== undefined) {
    headerChecks += 1;
    if (obs.invoiceDate !== exp.invoiceDate) {
      headerErrors += 1;
      failures.push(`date: want ${exp.invoiceDate} got ${obs.invoiceDate}`);
    }
  }
  if (exp.paymentMode !== undefined) {
    headerChecks += 1;
    const accepted = Array.isArray(exp.paymentMode) ? exp.paymentMode : [exp.paymentMode];
    if (!accepted.includes(obs.paymentMode ?? '')) {
      headerErrors += 1;
      failures.push(`payment: want ${accepted.join(' or ')} got ${obs.paymentMode}`);
    }
  }

  const expectedLines = exp.lines.length;
  const lineRecall = expectedLines === 0 ? 1 : foundLines / expectedLines;
  const fieldAcc = fieldChecks === 0 ? 0 : (fieldChecks - fieldErrors) / fieldChecks;
  const headerAcc = headerChecks === 0 ? 1 : (headerChecks - headerErrors) / headerChecks;
  const badLines = extraLines + nameUnsupported + junkLines;
  const clean = Math.max(0, 1 - badLines / Math.max(1, expectedLines));
  const score = 0.4 * lineRecall + 0.3 * fieldAcc + 0.1 * headerAcc + 0.2 * clean;

  return {
    caseId: c.id,
    score: Math.round(score * 10000) / 10000,
    expectedLines,
    foundLines,
    extraLines,
    junkLines,
    nameUnsupported,
    fieldChecks,
    fieldErrors,
    headerChecks,
    headerErrors,
    failures,
  };
}

/** Mean of the case scores (1 when there are none). */
export function overallScore(scores: readonly PhotoCaseScore[]): number {
  if (scores.length === 0) return 1;
  return scores.reduce((sum, s) => sum + s.score, 0) / scores.length;
}
