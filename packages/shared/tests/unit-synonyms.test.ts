import { describe, expect, it } from 'vitest';
import { COMMON_UNITS, canonicalUnit, sameUnit } from '../src/unit-synonyms.js';

describe('canonicalUnit', () => {
  it('maps English, Hinglish and Devanagari spellings to one canonical unit', () => {
    expect(canonicalUnit('bori')).toBe('Bag');
    expect(canonicalUnit('beg')).toBe('Bag');
    expect(canonicalUnit('बोरी')).toBe('Bag');
    expect(canonicalUnit('darjan')).toBe('Dozen');
    expect(canonicalUnit('pic')).toBe('Pcs');
    expect(canonicalUnit('नग')).toBe('Pcs');
    expect(canonicalUnit('peti')).toBe('Box');
    expect(canonicalUnit('kilo')).toBe('Kg');
    expect(canonicalUnit('ग्राम')).toBe('g');
    expect(canonicalUnit('lIter')).toBe('Ltr');
    expect(canonicalUnit('botal')).toBe('Bottle');
    expect(canonicalUnit('crt')).toBe('Carton');
  });

  it('is case-insensitive, trims whitespace and strips a trailing dot', () => {
    expect(canonicalUnit('  BAGS ')).toBe('Bag');
    expect(canonicalUnit('Kgs.')).toBe('Kg');
    expect(canonicalUnit('Pkt.')).toBe('Pkt');
  });

  it('returns undefined for unknown units', () => {
    expect(canonicalUnit('quintal')).toBeUndefined();
    expect(canonicalUnit('')).toBeUndefined();
  });
});

describe('sameUnit', () => {
  it('treats synonyms of one unit as the same', () => {
    expect(sameUnit('Bag', 'Beg')).toBe(true);
    expect(sameUnit('bori', 'BAG')).toBe(true);
    expect(sameUnit('Pcs', 'pic')).toBe(true);
  });

  it('treats different units as different', () => {
    expect(sameUnit('Kg', 'Bag')).toBe(false);
    expect(sameUnit('Pcs', 'Pkt')).toBe(false);
  });

  it('compares unknown units case-insensitively by text', () => {
    expect(sameUnit('Foo', 'foo')).toBe(true);
    expect(sameUnit('Foo', 'Bar')).toBe(false);
  });
});

describe('COMMON_UNITS', () => {
  it('lists the display units in order', () => {
    expect(COMMON_UNITS).toEqual(['Kg', 'Bag', 'Box', 'Dozen', 'Pcs', 'Pkt', 'Ltr']);
  });
});
