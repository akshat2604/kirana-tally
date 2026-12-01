import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  coverage,
  overallScore,
  scorePhotoCase,
  type PhotoObservation,
  type PhotoObservedLine,
  type PhotoReplayCase,
} from './photo-replay/score.js';

const CASES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'photo-replay', 'cases');

function line(overrides: Partial<PhotoObservedLine> = {}): PhotoObservedLine {
  return {
    rawText: 'SUIT RM 1 PCS 36990',
    itemText: 'SUIT RM / 0012655981 -- 620419',
    qty: 1,
    unit: 'PCS',
    rate: 36990,
    total: 36990,
    hsnCode: '620419',
    matchedName: null,
    ...overrides,
  };
}

const CASE: PhotoReplayCase = {
  id: 'test-case',
  recordId: 'rec-1',
  status: 'draft',
  printedText: 'MORNI SAREES SUIT RM 0012655981 620419 1 PCS 36990.00 Cash 36990.00 Paid 300',
  expected: {
    invoiceDate: '2026-11-17',
    paymentMode: 'CASH',
    lines: [{ item: 'SUIT RM / 0012655981 -- 620419', qty: 1, unit: 'PCS', rate: 36990, total: 36990, hsn: '620419' }],
    notLines: ['Paid'],
  },
};

function observed(overrides: Partial<PhotoObservation> = {}): PhotoObservation {
  return { invoiceDate: '2026-11-17', paymentMode: 'CASH', lines: [line()], ...overrides };
}

describe('photo replay scorer', () => {
  it('coverage counts the share of expected words found, ignoring case and punctuation', () => {
    expect(coverage('SUIT RM / 0012655981', 'suit rm 0012655981 extra')).toBe(1);
    expect(coverage('SUIT RM / 0012655981', 'SUIT')).toBeCloseTo(1 / 3);
    expect(coverage('', 'anything')).toBe(0);
  });

  it('gives 1 for a perfect read', () => {
    const s = scorePhotoCase(CASE, observed());
    expect(s.score).toBe(1);
    expect(s.failures).toEqual([]);
    expect(s.foundLines).toBe(1);
    expect(s.extraLines).toBe(0);
    expect(s.junkLines).toBe(0);
  });

  it('counts a missing line against recall', () => {
    const s = scorePhotoCase(CASE, observed({ lines: [] }));
    expect(s.foundLines).toBe(0);
    expect(s.failures.some((f) => f.startsWith('line 1 missing'))).toBe(true);
    expect(s.score).toBeCloseTo(0.1 + 0.2, 4); // header (0.1) + clean (0.2); no recall, no field checks
  });

  it('reports qty, rate and total errors separately', () => {
    const s = scorePhotoCase(CASE, observed({ lines: [line({ qty: null, rate: 1, total: 2 })] }));
    expect(s.foundLines).toBe(1);
    expect(s.fieldChecks).toBe(5);
    expect(s.fieldErrors).toBe(3);
    expect(s.failures.join('|')).toMatch(/qty/);
    expect(s.failures.join('|')).toMatch(/rate/);
    expect(s.failures.join('|')).toMatch(/total/);
  });

  it('flags an HSN where the bill prints none', () => {
    const groom: PhotoReplayCase = {
      ...CASE,
      expected: { lines: [{ item: 'HA299698 HALLMARK KOTHI 40', hsn: null }] },
    };
    const wrong = scorePhotoCase(groom, { invoiceDate: null, paymentMode: null, lines: [line({ itemText: 'HA299698 HALLMARK KOTHI 40', rawText: 'HA299698', hsnCode: '08' })] });
    expect(wrong.fieldErrors).toBe(1);
    const right = scorePhotoCase(groom, { invoiceDate: null, paymentMode: null, lines: [line({ itemText: 'HA299698 HALLMARK KOTHI 40', rawText: 'HA299698', hsnCode: null })] });
    expect(right.fieldErrors).toBe(0);
  });

  it('counts a payment note read as a line as junk and as an extra line', () => {
    const s = scorePhotoCase(CASE, observed({ lines: [line(), line({ itemText: '300/- Paid', rawText: '300/- Paid', qty: null, unit: null, rate: null, total: 300, hsnCode: null })] }));
    expect(s.junkLines).toBe(1);
    expect(s.extraLines).toBe(1);
    expect(s.score).toBeLessThan(1);
  });

  it('flags a matched catalog name that the photo does not print', () => {
    const s = scorePhotoCase(CASE, observed({ lines: [line({ matchedName: 'SAREE 540752 UID' })] }));
    expect(s.nameUnsupported).toBe(1);
    const ok = scorePhotoCase(CASE, observed({ lines: [line({ matchedName: 'Suit Rm Set' })] }));
    expect(ok.nameUnsupported).toBe(0);
  });

  it('checks the date and accepts any of several payment modes', () => {
    const wrongDate = scorePhotoCase(CASE, observed({ invoiceDate: null }));
    expect(wrongDate.headerErrors).toBe(1);
    const multi: PhotoReplayCase = { ...CASE, expected: { ...CASE.expected, paymentMode: ['CASH', 'UPI'] } };
    expect(scorePhotoCase(multi, observed({ paymentMode: 'UPI' })).headerErrors).toBe(0);
    expect(scorePhotoCase(CASE, observed({ paymentMode: 'UPI' })).headerErrors).toBe(1);
  });

  it('does not check a field that the case leaves out', () => {
    const bare: PhotoReplayCase = { ...CASE, expected: { lines: [{ item: 'SUIT RM', qty: 1 }] } };
    const s = scorePhotoCase(bare, observed({ invoiceDate: null, paymentMode: null, lines: [line({ rate: 1, total: 2, hsnCode: '9999' })] }));
    expect(s.headerChecks).toBe(0);
    expect(s.fieldChecks).toBe(1);
    expect(s.score).toBe(1);
  });

  it('overall score is the mean of the case scores', () => {
    expect(overallScore([])).toBe(1);
    expect(overallScore([{ ...scorePhotoCase(CASE, observed()), score: 1 }, { ...scorePhotoCase(CASE, observed()), score: 0.5 }])).toBe(0.75);
  });

  it('the case files are well formed', () => {
    const files = readdirSync(CASES_DIR).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const c = JSON.parse(readFileSync(path.join(CASES_DIR, file), 'utf8')) as PhotoReplayCase;
      expect(c.id, file).toBe(file.replace(/\.json$/, ''));
      expect(c.recordId, file).toMatch(/^[0-9a-f-]{36}$/);
      expect(['draft', 'confirmed']).toContain(c.status);
      expect(c.printedText.length, file).toBeGreaterThan(20);
      expect(c.expected.lines.length, file).toBeGreaterThan(0);
      for (const want of c.expected.lines) expect(want.item.length, file).toBeGreaterThan(0);
    }
  });
});
