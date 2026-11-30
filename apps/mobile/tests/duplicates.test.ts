import { describe, expect, it } from 'vitest';
import {
  duplicatePairKey,
  findDuplicateParties,
  normalizeDuplicateName,
} from '../src/store/duplicates';
import type { PartyWithLive } from '../src/types';

function party(id: string, name: string, extra: Partial<PartyWithLive> = {}): PartyWithLive {
  return {
    id,
    shopId: 'shop-1',
    name,
    tallyName: name,
    role: 'CUSTOMER',
    aliases: [],
    openingBalance: 0,
    liveBalance: 0,
    ...extra,
  };
}

describe('findDuplicateParties', () => {
  it('pairs "X..Anil Ji Kalawat" with "Anil Kalawat" and keeps the longer name when bills tie', () => {
    const pairs = findDuplicateParties([party('a', 'Anil Kalawat'), party('b', 'X..Anil Ji Kalawat')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('LOOK_ALIKE');
    expect(pairs[0]!.keep.id).toBe('b');
    expect(pairs[0]!.duplicate.id).toBe('a');
  });

  it('pairs Devanagari "जैन किराना" with "Jain Kirana Store"', () => {
    const pairs = findDuplicateParties([party('d', 'जैन किराना'), party('e', 'Jain Kirana Store')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('LOOK_ALIKE');
  });

  it('pairs two customers with the same phone number as SAME_PHONE', () => {
    const pairs = findDuplicateParties([
      party('p1', 'Mohan Lal', { phone: '+91 98290 12345' }),
      party('p2', 'Bhola', { phone: '9829012345' }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('SAME_PHONE');
  });

  it('keeps the party with more bills, then the Tally-imported one', () => {
    const billCounts = new Map([
      ['x', 2],
      ['y', 9],
    ]);
    const byBills = findDuplicateParties([party('x', 'Ravi Kirana Traders'), party('y', 'Ravi Kirana')], { billCounts });
    expect(byBills[0]!.keep.id).toBe('y');

    const byTally = findDuplicateParties([
      party('t1', 'Sohan Kirana'),
      party('t2', 'Sohan Kirana Store', { tallyGuid: 'guid-1' }),
    ]);
    expect(byTally[0]!.keep.id).toBe('t2');
  });

  it('never pairs a party with itself', () => {
    expect(findDuplicateParties([party('same', 'Anil Kalawat')])).toEqual([]);
  });

  it('excludes pairs marked "Not the same" (order of ids does not matter)', () => {
    const parties = [party('a', 'Anil Kalawat'), party('b', 'Anil Ji Kalawat')];
    expect(findDuplicateParties(parties)).toHaveLength(1);
    const dismissed = new Set([duplicatePairKey('b', 'a')]);
    expect(findDuplicateParties(parties, { dismissed })).toEqual([]);
  });

  it('does not pair Ramesh Sharma with Suresh Sharma', () => {
    expect(findDuplicateParties([party('r', 'Ramesh Sharma'), party('s', 'Suresh Sharma')])).toEqual([]);
  });

  it('normalizes accountant markers, honorifics and punctuation', () => {
    expect(normalizeDuplicateName('..Anil Ji Kalawat.')).toBe('anil kalawat');
    expect(normalizeDuplicateName('X..Anil Ji Kalawat')).toBe('anil kalawat');
  });

  it('handles 800 synthetic parties in under 500 ms', () => {
    const firsts = ['Anil', 'Ramesh', 'Suresh', 'Mohan', 'Jain', 'Ravi', 'Sohan', 'Bhola', 'Kailash', 'Gopal'];
    const lasts = ['Kalawat', 'Sharma', 'Kirana', 'Store', 'Traders', 'Lal', 'Mali', 'Jain', 'Soni', 'Gupta'];
    const synthetic: PartyWithLive[] = [];
    for (let i = 0; i < 800; i++) {
      const name = `${firsts[i % firsts.length]} ${lasts[Math.floor(i / 10) % lasts.length]} ${i}`;
      synthetic.push(party(`s${i}`, name, { phone: i % 7 === 0 ? `98${String(i % 50).padStart(8, '0')}` : undefined }));
    }
    const started = performance.now();
    findDuplicateParties(synthetic, { billCounts: new Map() });
    expect(performance.now() - started).toBeLessThan(500);
  });
});
