import { describe, expect, it } from 'vitest';
import { parseQuickOrderText } from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

// Characterization tests for the stages of the offline quick-order parser (one case per stage branch).
// They pin what parseQuickOrderText does today, so the stage split can be checked against them.
// Expectations were taken from the pre-split code; a failure means the split changed behaviour.

type Parsed = ReturnType<typeof parseQuickOrderText>;

function summarize(res: Parsed) {
  return {
    lines: res.lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      overrideLineTotal: l.overrideLineTotal,
      isNewItem: l.isNewItem,
      needsCheck: l.needsCheck,
      note: l.note,
      spokenText: l.spokenText,
      baseQty: l.baseQty,
      conversionFactor: l.conversionFactor,
    })),
    matchedParty: res.matchedParty?.name,
    partySuggestions: res.partySuggestions.map((p) => p.name),
    unknownPartyName: res.unknownPartyName,
    paymentMode: res.paymentMode,
    clarifications: res.clarifications,
    unmatchedClauses: res.unmatchedClauses,
  };
}

function parse(text: string, withParties = true) {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  return summarize(parseQuickOrderText(text, snap.items, withParties ? snap.parties : []));
}

const MAGGI_2 = {
  itemId: 'item_maggi',
  itemName: 'Maggi Masala 70g',
  qty: 2,
  unit: 'Pkt',
  rate: 14,
  spokenText: 'maggi',
  baseQty: 2,
  conversionFactor: 1,
};

describe('quick order stage: payment-only clauses set the payment mode and add no line', () => {
  it('"udhaar" alone is CREDIT with no lines', () => {
    expect(parse('udhaar')).toEqual({
      lines: [],
      matchedParty: undefined,
      partySuggestions: [],
      unknownPartyName: undefined,
      paymentMode: 'CREDIT',
      clarifications: [],
      unmatchedClauses: [],
    });
  });

  it('"upi" after an item sets UPI and keeps the item line', () => {
    const res = parse('2 maggi, upi');
    expect(res.paymentMode).toBe('UPI');
    expect(res.lines).toEqual([MAGGI_2]);
  });
});

describe('quick order stage: customer clauses', () => {
  it('a cue-word clause with a strong match sets the customer automatically', () => {
    const res = parse('2 maggi, Ramesh ji ke khate mein');
    expect(res.matchedParty).toBe('Ramesh Sharma');
    expect(res.partySuggestions).toEqual([]);
    expect(res.paymentMode).toBe('CREDIT');
    expect(res.lines).toEqual([MAGGI_2]);
  });

  it('an exact alias with a khata cue after an item sets the customer', () => {
    const res = parse('2 atta, Suresh Kirana khata');
    expect(res.matchedParty).toBe('Suresh Kirana');
    expect(res.paymentMode).toBe('CREDIT');
  });

  it('a weak name with "for" is only a suggestion (two candidates)', () => {
    const res = parse('2 maggi, for Suresh');
    expect(res.matchedParty).toBeUndefined();
    expect(res.partySuggestions).toEqual(['Suresh Sharma', 'Suresh Kirana']);
    expect(res.lines).toEqual([MAGGI_2]);
  });

  it('a bare name with no cue is a suggestion and not an item', () => {
    const res = parse('2 maggi, ramesh');
    expect(res.partySuggestions).toEqual(['Ramesh Sharma']);
    expect(res.lines).toEqual([MAGGI_2]);
  });

  it('an unknown explicit customer becomes unknownPartyName, not an item', () => {
    const res = parse('2 maggi, customer Zzyx Qwerty');
    expect(res.unknownPartyName).toBe('Zzyx Qwerty');
    expect(res.matchedParty).toBeUndefined();
    expect(res.lines).toEqual([MAGGI_2]);
  });

  it('with no parties known, the cue name is offered as unknownPartyName', () => {
    const res = parse('2 maggi, Ramesh ji ke khate mein', false);
    expect(res.unknownPartyName).toBe('Ramesh');
    expect(res.matchedParty).toBeUndefined();
    expect(res.lines.length).toBe(1);
    expect(res.paymentMode).toBe('CREDIT');
  });
});

describe('quick order stage: amount and rate lines', () => {
  it('a rupee amount on a loose item bills the item by money (₹50 ki cheeni)', () => {
    expect(parse('₹50 ki cheeni').lines).toEqual([
      {
        itemId: 'item_cheeni',
        itemName: 'Loose Sugar (Cheeni)',
        qty: 1.136,
        unit: 'Kg',
        rate: 44,
        overrideLineTotal: 50,
        note: '₹50 (1.136 Kg)',
        spokenText: 'cheeni',
        baseQty: 1.136,
        conversionFactor: 1,
      },
    ]);
  });

  it('a rupee amount on a packet item is inferred as a quantity', () => {
    expect(parse('maggi 220 rs').lines).toEqual([
      {
        itemId: 'item_maggi',
        itemName: 'Maggi Masala 70g',
        qty: 16,
        unit: 'Pkt',
        rate: 13.75,
        spokenText: 'maggi',
        baseQty: 16,
        conversionFactor: 1,
      },
    ]);
  });

  it('a rate-only clause prices the clause before it', () => {
    expect(parse('chawal 3 kilo, 60 rupees per kg').lines).toEqual([
      {
        itemId: 'new_chawal',
        itemName: 'Chawal',
        qty: 3,
        unit: 'Kg',
        rate: 60,
        isNewItem: true,
        spokenText: 'chawal',
        baseQty: 3,
        conversionFactor: 1,
      },
    ]);
  });

  it('a rate with a unit and no quantity is one unit at that rate ("rs 1000 kg kaju")', () => {
    expect(parse('rs 1000 kg kaju').lines).toEqual([
      {
        itemId: 'new_kaju',
        itemName: 'Kaju',
        qty: 1,
        unit: 'Kg',
        rate: 1000,
        isNewItem: true,
        spokenText: 'kaju',
        baseQty: 1,
        conversionFactor: 1,
      },
    ]);
  });

  it('a bare trailing amount on an unknown item is a rupee total ("kaju 200")', () => {
    expect(parse('kaju 200').lines).toEqual([
      {
        itemId: 'new_kaju',
        itemName: 'Kaju',
        qty: 1,
        unit: 'Pcs',
        rate: 200,
        isNewItem: true,
        spokenText: 'kaju',
        baseQty: 1,
        conversionFactor: 1,
      },
    ]);
  });
});

describe('quick order stage: sizes, counts and units', () => {
  it('a size keeps its number in the name and is flagged to check', () => {
    expect(parse('16 mm area').lines).toEqual([
      {
        itemId: 'new_16_mm_area',
        itemName: '16 Mm Area',
        qty: 1,
        unit: 'Pcs',
        rate: 0,
        isNewItem: true,
        needsCheck: true,
        spokenText: '16 mm area',
        baseQty: 1,
        conversionFactor: 1,
      },
    ]);
  });

  it('a count after a pack word moves to the front ("ek fortune tel 2 peti")', () => {
    expect(parse('ek fortune tel 2 peti').lines).toEqual([
      {
        itemId: 'item_fortune_oil',
        itemName: 'Fortune Soyabean Oil 1L',
        qty: 2,
        unit: 'Box',
        rate: 1400,
        note: '2 Box = 20 Pkt',
        spokenText: 'fortune tel',
        baseQty: 20,
        conversionFactor: 10,
      },
    ]);
  });

  it('a loose weight keeps its quantity in kilograms ("500 gm cheeni")', () => {
    expect(parse('500 gm cheeni').lines).toEqual([
      {
        itemId: 'item_cheeni',
        itemName: 'Loose Sugar (Cheeni)',
        qty: 0.5,
        unit: 'Kg',
        rate: 44,
        spokenText: 'cheeni',
        baseQty: 0.5,
        conversionFactor: 1,
      },
    ]);
  });

  it('a bare number with no item is an unmatched clause', () => {
    expect(parse('500')).toEqual({
      lines: [],
      matchedParty: undefined,
      partySuggestions: [],
      unknownPartyName: undefined,
      paymentMode: undefined,
      clarifications: [],
      unmatchedClauses: ['500'],
    });
  });
});

describe('quick order stage: item matching', () => {
  it('clauses split on "aur" give one line per clause, in order', () => {
    const res = parse('2 maggi aur 1 lux');
    expect(res.lines.map((l) => [l.itemId, l.qty, l.unit])).toEqual([
      ['item_maggi', 2, 'Pkt'],
      ['item_lux_soap', 1, 'Pcs'],
    ]);
  });

  it('a generic word with only weak look-alikes is billed as a new item (owner decision 2026-12-01)', () => {
    // The demo shop sells no tea; "tea" looks like Fortune Oil's alias "tel" (score ~0.59).
    const res = parse('2 tea');
    expect(res.clarifications).toEqual([]);
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]).toMatchObject({ itemId: 'new_tea', qty: 2, rate: 0, isNewItem: true });
  });

  it('a generic word with a strong match still auto-matches or asks as before', () => {
    expect(parse('2 maggi').lines.map((l) => l.itemId)).toEqual(['item_maggi']);
  });

  it('an unknown item is billed as a new item, never dropped', () => {
    const res = parse('xyzzy gadget 2');
    expect(res.lines).toEqual([
      {
        itemId: 'new_xyzzy_gadget',
        itemName: 'Xyzzy Gadget',
        qty: 2,
        unit: 'Pcs',
        rate: 0,
        isNewItem: true,
        spokenText: 'xyzzy gadget',
        baseQty: 2,
        conversionFactor: 1,
      },
    ]);
  });

  it('a clause with a customer and a payment word keeps the customer and mode', () => {
    const res = parse('Ramesh ji ke khate mein, 2 maggi, ramesh bhai');
    expect(res.matchedParty).toBe('Ramesh Sharma');
    expect(res.paymentMode).toBe('CREDIT');
    expect(res.lines).toEqual([MAGGI_2]);
  });
});
