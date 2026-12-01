import { describe, expect, it } from 'vitest';
import { draftRef } from '../src/store/actions/draftRef';

describe('draft debug reference', () => {
  it('is the last four letters or digits of the draft id, in capitals', () => {
    expect(draftRef('draft_kacha_mx4jlv22_vnhkp0')).toBe('#HKP0');
    expect(draftRef('3f2b9c1e-7a44-4d11-9a0e-12ab34cd56ef')).toBe('#56EF');
  });

  it('copes with a short id', () => {
    expect(draftRef('d1')).toBe('#D1');
  });
});
