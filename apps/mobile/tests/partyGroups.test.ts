import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice } from '@kirana/shared';
import type { PartyWithLive } from '../src/types';
import {
  daysSince,
  groupPartiesByVillage,
  initialsOf,
  lastBillDateByParty,
  collapsedExcept,
  layoutPartySections,
  toggleOpenGroup,
  limitSections,
  partyMatchesQuery,
  receivableSummary,
  recentCustomers,
  villageFromGroup,
} from '../src/store/partyGroups';

function party(over: Partial<PartyWithLive> & { id: string; name: string }): PartyWithLive {
  return {
    shopId: 's1',
    tallyName: over.name,
    role: 'CUSTOMER',
    aliases: [],
    openingBalance: 0,
    liveBalance: 0,
    ...over,
  } as PartyWithLive;
}

function bill(partyId: string, invoiceDate: string): FinalizedInvoice {
  return { partyId, invoiceDate } as unknown as FinalizedInvoice;
}

describe('villageFromGroup', () => {
  it('strips the Sundry Debtors prefix', () => {
    expect(villageFromGroup('Sundry Debtors Dhariawad')).toBe('Dhariawad');
    expect(villageFromGroup('sundry creditors Udaipur')).toBe('Udaipur');
  });
  it('returns Other for no group or a bare Sundry Debtors group', () => {
    expect(villageFromGroup(undefined)).toBe('Other');
    expect(villageFromGroup('')).toBe('Other');
    expect(villageFromGroup('Sundry Debtors')).toBe('Other');
  });
  it('keeps a group that is not a sundry group as-is', () => {
    expect(villageFromGroup('Bank Accounts')).toBe('Bank Accounts');
  });
});

describe('groupPartiesByVillage', () => {
  it('groups by village, sorts villages with Other last, names A-Z', () => {
    const sections = groupPartiesByVillage([
      party({ id: '1', name: 'Zed', group: 'Sundry Debtors Dhariawad' }),
      party({ id: '2', name: 'Abe' }),
      party({ id: '3', name: 'Ramesh', group: 'Sundry Debtors Dhariawad' }),
      party({ id: '4', name: 'Kailash', group: 'Sundry Debtors Badgaon' }),
    ]);
    expect(sections.map((s) => s.title)).toEqual(['Badgaon', 'Dhariawad', 'Other']);
    expect(sections[1]!.data.map((p) => p.name)).toEqual(['Ramesh', 'Zed']);
  });
  it('returns no sections for no parties', () => {
    expect(groupPartiesByVillage([])).toEqual([]);
  });
});

describe('limitSections', () => {
  it('keeps the first N rows across sections and drops empty sections', () => {
    const sections = groupPartiesByVillage(
      Array.from({ length: 50 }, (_, i) =>
        party({ id: `a${i}`, name: `A${String(i).padStart(2, '0')}`, group: 'Sundry Debtors X' }),
      ),
    );
    const limited = limitSections(sections, 30);
    expect(limited).toHaveLength(1);
    expect(limited[0]!.data).toHaveLength(30);
    expect(limitSections(sections, 0)).toEqual([]);
  });
  it('spans sections when the limit crosses a boundary', () => {
    const sections = [
      { title: 'A', data: [party({ id: '1', name: 'a' }), party({ id: '2', name: 'b' })] },
      { title: 'B', data: [party({ id: '3', name: 'c' }), party({ id: '4', name: 'd' })] },
    ];
    const limited = limitSections(sections, 3);
    expect(limited.map((s) => s.data.length)).toEqual([2, 1]);
  });
});

describe('receivableSummary', () => {
  it('sums positive balances only and counts those customers', () => {
    const summary = receivableSummary([
      party({ id: '1', name: 'a', liveBalance: 1200 }),
      party({ id: '2', name: 'b', liveBalance: -500 }),
      party({ id: '3', name: 'c', liveBalance: 0 }),
      party({ id: '4', name: 'd', liveBalance: 6450.5 }),
    ]);
    expect(summary).toEqual({ total: 7650.5, count: 2 });
  });
});

describe('recentCustomers', () => {
  it('returns the latest distinct customers, newest first, skipping suppliers', () => {
    const parties = [
      party({ id: 'p1', name: 'One' }),
      party({ id: 'p2', name: 'Two' }),
      party({ id: 'p3', name: 'Three', role: 'SUPPLIER' }),
      party({ id: 'p4', name: 'Four' }),
    ];
    const invoices = [
      bill('p1', '2026-11-20'),
      bill('p2', '2026-11-25'),
      bill('p3', '2026-11-27'),
      bill('p1', '2026-11-28'),
      bill('p4', '2026-11-01'),
    ];
    expect(recentCustomers(parties, invoices, 4).map((p) => p.id)).toEqual(['p1', 'p2', 'p4']);
    expect(recentCustomers(parties, invoices, 1).map((p) => p.id)).toEqual(['p1']);
  });
});

describe('lastBillDateByParty and daysSince', () => {
  it('keeps the latest bill per party', () => {
    const map = lastBillDateByParty([bill('p1', '2026-11-20'), bill('p1', '2026-11-28'), bill('p2', '2026-10-01')]);
    expect(map.get('p1')).toBe('2026-11-28');
    expect(map.get('p2')).toBe('2026-10-01');
  });
  it('counts calendar days, 0 for today, null when unknown', () => {
    const now = new Date(2026, 10, 30, 15, 0, 0); // local 30 Nov 2026
    expect(daysSince('2026-11-30', now)).toBe(0);
    expect(daysSince('2026-11-28', now)).toBe(2);
    expect(daysSince(undefined, now)).toBeNull();
    expect(daysSince('not a date', now)).toBeNull();
  });
});

describe('partyMatchesQuery', () => {
  const p = party({
    id: '1',
    name: 'Ramesh Sharma',
    phone: '9829012345',
    gstin: '08ABCDE1234F1Z5',
    aliases: ['Ramu'],
    group: 'Sundry Debtors Dhariawad',
  });
  it('matches name, alias, phone, GSTIN and village', () => {
    expect(partyMatchesQuery(p, 'sharma')).toBe(true);
    expect(partyMatchesQuery(p, 'ramu')).toBe(true);
    expect(partyMatchesQuery(p, '9829')).toBe(true);
    expect(partyMatchesQuery(p, '08abc')).toBe(true);
    expect(partyMatchesQuery(p, 'dhariawad')).toBe(true);
    expect(partyMatchesQuery(p, 'udaipur')).toBe(false);
    expect(partyMatchesQuery(p, '  ')).toBe(true);
  });
});

describe('initialsOf', () => {
  it('uses the first letters of the first two words', () => {
    expect(initialsOf('Ramesh Sharma')).toBe('RS');
    expect(initialsOf('  jain kirana store ')).toBe('JK');
    expect(initialsOf('Mahaveer')).toBe('M');
    expect(initialsOf('')).toBe('?');
  });
});

describe('layoutPartySections (collapsible villages)', () => {
  const sections = [
    { title: 'A', data: [party({ id: '1', name: 'a' }), party({ id: '2', name: 'b' })] },
    { title: 'B', data: [party({ id: '3', name: 'c' }), party({ id: '4', name: 'd' }), party({ id: '5', name: 'e' })] },
  ];

  it('with nothing collapsed behaves like limitSections and counts every row', () => {
    const out = layoutPartySections(sections, { limit: 3, collapsed: new Set(), searching: false });
    expect(out.sections).toEqual(limitSections(sections, 3));
    expect(out.visibleRows).toBe(5);
  });

  it('keeps a collapsed header with no rows and leaves its rows out of the count', () => {
    const out = layoutPartySections(sections, { limit: 30, collapsed: new Set(['A']), searching: false });
    expect(out.sections.map((s) => [s.title, s.data.length])).toEqual([
      ['A', 0],
      ['B', 3],
    ]);
    expect(out.visibleRows).toBe(3);
  });

  it('pages over visible rows only, so collapsed rows never use up the limit', () => {
    const out = layoutPartySections(sections, { limit: 2, collapsed: new Set(['A']), searching: false });
    expect(out.sections.map((s) => [s.title, s.data.length])).toEqual([
      ['A', 0],
      ['B', 2],
    ]);
    expect(out.visibleRows).toBe(3);
  });

  it('shows every group expanded while a search is typed', () => {
    const out = layoutPartySections(sections, { limit: 30, collapsed: new Set(['A', 'B']), searching: true });
    expect(out.sections.map((s) => s.data.length)).toEqual([2, 3]);
    expect(out.visibleRows).toBe(5);
  });

  it('drops expanded sections that the limit has left empty, but keeps collapsed headers', () => {
    const out = layoutPartySections(sections, { limit: 2, collapsed: new Set(['B']), searching: false });
    expect(out.sections.map((s) => [s.title, s.data.length])).toEqual([
      ['A', 2],
      ['B', 0],
    ]);
    expect(out.visibleRows).toBe(2);
  });
});

describe('one village open at a time (owner, 2026-12-01)', () => {
  const sections = [
    { title: 'A', data: [party({ id: '1', name: 'a' })] },
    { title: 'B', data: [party({ id: '2', name: 'b' })] },
    { title: 'C', data: [party({ id: '3', name: 'c' })] },
  ];

  it('closes every village when none is open', () => {
    expect([...collapsedExcept(sections, null)]).toEqual(['A', 'B', 'C']);
  });

  it('closes every village except the open one', () => {
    expect([...collapsedExcept(sections, 'B')]).toEqual(['A', 'C']);
  });

  it('opening a village closes the one that was open; tapping the open one closes it', () => {
    expect(toggleOpenGroup(null, 'A')).toBe('A');
    expect(toggleOpenGroup('A', 'B')).toBe('B');
    expect(toggleOpenGroup('B', 'B')).toBeNull();
  });
});
