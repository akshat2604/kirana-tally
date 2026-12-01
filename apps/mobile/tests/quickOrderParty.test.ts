import { describe, expect, it } from 'vitest';
import {
  parseQuickOrderText,
  partyNameFromClause,
  resolveQuickOrderParty,
  isItemLikeText,
} from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  return { items: snap.items, parties: snap.parties };
}

describe('offline quick order: the customer is set only with a cue word or an exact name', () => {
  it('auto-sets the customer for "Ramesh ji ke khate mein" (cue word + strong match)', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('2 maggi, Ramesh ji ke khate mein', items, parties);
    expect(res.matchedParty?.name).toBe('Ramesh Sharma');
    expect(res.partySuggestions).toEqual([]);
    expect(res.lines.length).toBe(1);
  });

  it('auto-sets the customer when the clause is exactly the party alias ("ramesh ji")', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('2 maggi, ramesh ji', items, parties);
    expect(res.matchedParty?.name).toBe('Ramesh Sharma');
  });

  it('"for Ramesh" is a customer cue, as on the server: a strong match is set (drift item 3)', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('2 maggi, for Ramesh', items, parties);
    expect(res.matchedParty?.name).toBe('Ramesh Sharma');
    expect(res.clarifications.filter((c) => c.kind === 'PARTY')).toEqual([]);
  });

  it('an ambiguous "Sharma" with no cue suggests both Sharmas, max 2 chips', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('Sharma ke naam likho, 2 maggi', items, parties);
    expect(res.matchedParty).toBeUndefined();
    expect(res.partySuggestions.map((p) => p.name)).toEqual(
      expect.arrayContaining(['Ramesh Sharma', 'Suresh Sharma']),
    );
    expect(res.partySuggestions.length).toBeLessThanOrEqual(2);
  });

  it('a name that is also a catalog item stays an item', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('maggi ji 2', items, parties);
    expect(res.matchedParty).toBeUndefined();
    expect(res.partySuggestions).toEqual([]);
    // Heard as an item (an item question), not as a customer.
    expect(res.clarifications.some((c) => c.kind === 'ITEM')).toBe(true);
  });
});

describe('partyNameFromClause', () => {
  const { items } = demo();

  it('reads the name from a cue clause without digits', () => {
    expect(partyNameFromClause('Ramesh ji ke khate mein', items)).toBe('Ramesh');
    expect(partyNameFromClause('Sharma ji ka bill', items)).toBe('Sharma');
  });

  it('reads the name after "for" / "party" / "customer"', () => {
    expect(partyNameFromClause('for Ramesh', items)).toBe('Ramesh');
    expect(partyNameFromClause('customer Suresh Kirana', items)).toBe('Suresh Kirana');
  });

  it('ignores plain item clauses and clauses with quantities', () => {
    expect(partyNameFromClause('2 maggi', items)).toBeUndefined();
    expect(partyNameFromClause('2 ramesh ji ke khate', items)).toBeUndefined();
    expect(partyNameFromClause('maggi', items)).toBeUndefined();
  });
});

describe('resolveQuickOrderParty', () => {
  const { parties } = demo();

  it('needs a cue or an exact name for AUTO', () => {
    expect(resolveQuickOrderParty('ramesh ji', 'ramesh ji', parties).kind).toBe('AUTO');
    expect(resolveQuickOrderParty('Ramesh', 'Ramesh', parties).kind).toBe('SUGGEST');
  });

  it('returns NONE when no party is close', () => {
    expect(resolveQuickOrderParty('Zxqv ji', 'Zxqv', parties).kind).toBe('NONE');
  });
});

describe('server customer rules on the phone (drift items 2 and 3, owner decision 2026-12-01)', () => {
  // Synthetic shop data: real phone/server differences found by scoring (not the report's examples).
  const base = createDemoSnapshot('PRIMARY_COUNTER');
  const item = (name: string) => ({ ...base.items[0]!, id: `i_${name}`, name, tallyName: name, aliases: [] as string[] });
  const party = (name: string) => ({ ...base.parties[0]!, id: `p_${name}`, name, tallyName: name, aliases: [] as string[] });
  const sures = item('Sures Masala');
  const suresh = party('Suresh Sharma');

  it('a strong customer name is not taken as a look-alike item ("Suresh" vs Sures Masala)', () => {
    expect(isItemLikeText('Suresh', [sures], [suresh])).toBe(false);
    expect(partyNameFromClause('for Suresh', [sures], [suresh])).toBe('Suresh');
  });

  it('an exact item name still wins over a customer', () => {
    expect(isItemLikeText('Sures Masala', [sures], [suresh])).toBe(true);
  });

  it('"cash", "counter" and "customer" are never a customer, even when a name looks alike', () => {
    expect(resolveQuickOrderParty('cash', 'cash', [party('Kash Traders')]).kind).toBe('NONE');
    expect(resolveQuickOrderParty('counter', 'counter', [party('Counter Sales')]).kind).toBe('NONE');
    expect(resolveQuickOrderParty('customer', 'customer', [party('Customer Ram')]).kind).toBe('NONE');
  });

  it('a name that is an exact catalog item is never a customer', () => {
    expect(resolveQuickOrderParty('Sures Masala ji', 'Sures Masala', [party('Sures Masala Wala')], [sures]).kind).toBe(
      'NONE',
    );
  });
});
