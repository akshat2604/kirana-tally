import type { AiParseResult } from '../../src/services/gemini.js';

/** One line the owner expects from a logged recording. `total: null` = price not spoken, not checked. */
export interface ReplayExpectedLine {
  item: string;
  qty: number;
  unit: string;
  rate?: number;
  total: number | null;
  action: 'ADD' | 'SET' | 'REMOVE';
}

/** A replay case file in `cases/<id>.json`. */
export interface ReplayCase {
  id: string;
  recordId: string;
  /** `draft` cases are reported and never fail the run; `confirmed` cases must score 1.0. */
  status: 'draft' | 'confirmed' | 'skipped';
  /** "live": only a fresh AI reply can pass it (see voice-replay.test.ts). */
  replay?: 'live';
  transcript: string;
  /** The model's JSON reply as logged (real names replaced by CUSTOMER_n). */
  modelOutput: unknown;
  expected: {
    party?: string | null;
    paymentMode?: string;
    lines: ReplayExpectedLine[];
    unread: string[];
  };
}

export interface ReplayScore {
  /** Matched lines / max(expected lines, produced lines). 1 when both are empty. */
  lineScore: number;
  failures: string[];
}

type ReplayResult = Pick<AiParseResult, 'party' | 'paymentMode' | 'lines' | 'unreadText'>;

const TOTAL_TOLERANCE_RUPEES = 0.01;

function norm(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function sameItem(expected: string, got: string): boolean {
  const a = norm(expected);
  const b = norm(got);
  return a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a));
}

/** Scores the lines, then the party, payment mode and unread words. Units and actions are not scored. */
export function scoreCase(c: ReplayCase, result: ReplayResult): ReplayScore {
  const failures: string[] = [];
  const got = result.lines
    .map((line) => line.draftLine)
    .filter((draft): draft is NonNullable<typeof draft> => Boolean(draft))
    .map((draft) => ({
      name: draft.itemName,
      qty: draft.qty,
      total: draft.overrideLineTotal ?? draft.qty * draft.rate,
    }));
  const used = new Set<number>();
  let matched = 0;

  for (const exp of c.expected.lines) {
    const index = got.findIndex(
      (g, i) =>
        !used.has(i) &&
        sameItem(exp.item, g.name) &&
        Math.abs(g.qty - exp.qty) < 1e-6 &&
        (exp.total === null || Math.abs(g.total - exp.total) < TOTAL_TOLERANCE_RUPEES),
    );
    if (index >= 0) {
      used.add(index);
      matched += 1;
    } else {
      failures.push(`missing line: ${exp.item} ${exp.qty} ${exp.unit}, total ${exp.total ?? 'not spoken'}`);
    }
  }
  got.forEach((g, i) => {
    if (!used.has(i)) failures.push(`unexpected line: ${g.name} ${g.qty} (total ${g.total})`);
  });

  const denominator = Math.max(c.expected.lines.length, got.length);
  const lineScore = denominator === 0 ? 1 : matched / denominator;

  if (c.expected.party !== undefined) {
    const gotParty = result.party?.party?.name ?? result.party?.spokenName ?? null;
    if (norm(gotParty) !== norm(c.expected.party)) {
      failures.push(`party: expected ${c.expected.party ?? 'none'}, got ${gotParty ?? 'none'}`);
    }
  }
  if (c.expected.paymentMode !== undefined && result.paymentMode !== c.expected.paymentMode) {
    failures.push(`paymentMode: expected ${c.expected.paymentMode}, got ${result.paymentMode}`);
  }
  for (const word of c.expected.unread) {
    const found = result.unreadText.some((u) => u.toLowerCase().includes(word.toLowerCase()));
    if (!found) failures.push(`unread: expected "${word}" to be left unused`);
  }

  return { lineScore, failures };
}
