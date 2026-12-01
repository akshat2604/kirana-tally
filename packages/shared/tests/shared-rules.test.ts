import { describe, expect, it } from 'vitest';
import {
  AUTO_PARTY_SCORE,
  PARTY_CUE_RE,
  type DraftGstSource,
  todayIsoDate,
  round3,
} from '../src/index.js';

describe('shared-rules: AUTO_PARTY_SCORE', () => {
  it('has value 0.85', () => {
    expect(AUTO_PARTY_SCORE).toBe(0.85);
  });
});

describe('shared-rules: PARTY_CUE_RE', () => {
  it('matches common Latin and Hinglish party cue words', () => {
    const matchingPhrases = [
      'Ramesh ji ke khate mein',
      'Suresh bhaiya',
      'udhaar likh lo',
      'udhar par do',
      'customer Ramesh',
      'party Suresh',
      'grahak Sharma ji',
      'naam se bill',
      'seth ji',
      'account mein',
      'ke liye',
      'ka bill banao',
    ];
    for (const phrase of matchingPhrases) {
      expect(PARTY_CUE_RE.test(phrase), `Expected to match: "${phrase}"`).toBe(true);
    }
  });

  it('matches Devanagari party cue words', () => {
    const devanagariPhrases = [
      'रमेश जी के खाते में',
      'सुरेश खाता',
      'उधार लिखो',
      'नाम से बिल',
      'ग्राहक सुरेश',
    ];
    for (const phrase of devanagariPhrases) {
      expect(PARTY_CUE_RE.test(phrase), `Expected to match: "${phrase}"`).toBe(true);
    }
  });

  it('respects word boundary lookarounds and does not match embedded letters', () => {
    expect(PARTY_CUE_RE.test('jalebi')).toBe(false);
    expect(PARTY_CUE_RE.test('namak')).toBe(false);
    expect(PARTY_CUE_RE.test('cheeni 2 kilo')).toBe(false);
  });
});

describe('shared-rules: DraftGstSource type', () => {
  it('accepts the 4 defined enum strings', () => {
    const sources: DraftGstSource[] = ['ITEM', 'KNOWLEDGE', 'SUGGESTED', 'UNKNOWN'];
    expect(sources).toHaveLength(4);
  });
});

describe('shared-rules: todayIsoDate', () => {
  it('returns a YYYY-MM-DD string', () => {
    expect(todayIsoDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('uses the Indian calendar day (IST), not UTC (owner decision 2026-12-01)', () => {
    // 00:30 IST on 2 Dec = 19:00 UTC on 1 Dec.
    expect(todayIsoDate(new Date('2026-12-01T19:00:00Z'))).toBe('2026-12-02');
    // 05:29 IST on 2 Dec = 23:59 UTC on 1 Dec.
    expect(todayIsoDate(new Date('2026-12-01T23:59:00Z'))).toBe('2026-12-02');
    // 23:59 IST on 1 Dec = 18:29 UTC on 1 Dec.
    expect(todayIsoDate(new Date('2026-12-01T18:29:00Z'))).toBe('2026-12-01');
    // Financial year turns at IST midnight on 1 April.
    expect(todayIsoDate(new Date('2027-03-31T18:30:00Z'))).toBe('2027-04-01');
  });
});

describe('shared-rules: round3', () => {
  it('rounds standard decimals to 3 decimal places', () => {
    expect(round3(1.2345)).toBe(1.235);
    expect(round3(1.2344)).toBe(1.234);
    expect(round3(2)).toBe(2);
    expect(round3(0.12)).toBe(0.12);
  });

  it('eliminates negative zero', () => {
    expect(Object.is(round3(0), 0)).toBe(true);
    expect(Object.is(round3(-0), 0)).toBe(true);
    expect(Object.is(round3(-0.00001), 0)).toBe(true);
  });

  it('stabilizes floating point representation issues with epsilon', () => {
    // 1.0005 * 1000 in IEEE-754 can be 1000.4999999999999 without epsilon
    expect(round3(1.0005)).toBe(1.001);
  });

  it('rounds negatives symmetrically, half away from zero (owner decision 2026-12-01)', () => {
    expect(round3(-1.0005)).toBe(-1.001);
    expect(round3(-2.5)).toBe(-2.5);
    expect(round3(-0.1234)).toBe(-0.123);
  });
});
