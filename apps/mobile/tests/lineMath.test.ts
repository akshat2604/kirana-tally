import { describe, expect, it } from 'vitest';
import {
  applyVoiceLinesToCart,
  formatInrAmount,
  lineMathText,
  setCartLineQty,
  setCartLineTotal,
} from '../src/store/billingLogic';
import { normalizeVoiceLines, voicePartySpokenName } from '../src/services/api';
import type { VoiceLineResult } from '../src/services/api';
import type { CartLine } from '../src/types';

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    lineId: 'l1',
    itemId: 'item-1',
    itemName: 'Test item',
    tallyItemName: 'Test item',
    qty: 1,
    unit: 'pcs',
    baseUnit: 'pcs',
    conversionFactor: 1,
    baseQty: 1,
    rate: 10,
    isTaxInclusive: false,
    gstSlab: 5 as CartLine['gstSlab'],
    onPakkaBill: true,
    ...overrides,
  };
}

describe('formatInrAmount (Indian digit grouping)', () => {
  it('groups thousands, lakhs and crores the Indian way', () => {
    expect(formatInrAmount(0)).toBe('₹0');
    expect(formatInrAmount(999)).toBe('₹999');
    expect(formatInrAmount(1000)).toBe('₹1,000');
    expect(formatInrAmount(5000)).toBe('₹5,000');
    expect(formatInrAmount(10000)).toBe('₹10,000');
    expect(formatInrAmount(100000)).toBe('₹1,00,000');
    expect(formatInrAmount(1234567)).toBe('₹12,34,567');
    expect(formatInrAmount(12345678)).toBe('₹1,23,45,678');
  });

  it('shows paise only when there are some', () => {
    expect(formatInrAmount(49.5)).toBe('₹49.50');
    expect(formatInrAmount(33.33)).toBe('₹33.33');
    expect(formatInrAmount(2000.05)).toBe('₹2,000.05');
  });
});

describe('lineMathText', () => {
  it('shows qty x rate = amount in one line (English)', () => {
    const l = line({ qty: 2, unit: 'kg', baseUnit: 'kg', rate: 5000, baseQty: 2 });
    expect(lineMathText(l, 'en')).toBe('2 kg × ₹5,000/kg = ₹10,000');
  });

  it('uses Hindi unit words for Hindi', () => {
    const l = line({ qty: 2, unit: 'kg', baseUnit: 'kg', rate: 5000, baseQty: 2 });
    expect(lineMathText(l, 'hi')).toBe('2 किलो × ₹5,000/किलो = ₹10,000');
  });

  it('maps common units to kg / L / pcs / pkt', () => {
    expect(lineMathText(line({ qty: 1.5, unit: 'Ltr', rate: 120 }), 'en')).toBe(
      '1.5 L × ₹120/L = ₹180',
    );
    expect(lineMathText(line({ qty: 3, unit: 'Nos', rate: 10 }), 'en')).toBe(
      '3 pcs × ₹10/pcs = ₹30',
    );
    expect(lineMathText(line({ qty: 2, unit: 'Packet', rate: 25 }), 'en')).toBe(
      '2 pkt × ₹25/pkt = ₹50',
    );
    expect(lineMathText(line({ qty: 2, unit: 'Box', rate: 220 }), 'en')).toBe(
      '2 Box × ₹220/Box = ₹440',
    );
  });

  it('uses the typed total for a fixed-rupee loose line', () => {
    const l = line({ qty: 0.5, unit: 'kg', rate: 60, overrideLineTotal: 30 });
    expect(lineMathText(l, 'en')).toBe('0.5 kg × ₹60/kg = ₹30');
  });
});

describe('setCartLineQty', () => {
  it('sets the quantity and the base quantity for a pack line', () => {
    const cart = [line({ lineId: 'a', unit: 'Box', conversionFactor: 12, baseUnit: 'pcs', qty: 1, baseQty: 12 })];
    const next = setCartLineQty(cart, 'a', 3);
    expect(next[0]!.qty).toBe(3);
    expect(next[0]!.baseQty).toBe(36);
    expect(next[0]!.note).toBe('3 Box = 36 pcs');
  });

  it('clears a fixed-rupee total so the amount follows qty x rate', () => {
    const cart = [line({ lineId: 'a', qty: 0.5, rate: 60, overrideLineTotal: 30 })];
    const next = setCartLineQty(cart, 'a', 2);
    expect(next[0]!.overrideLineTotal).toBeUndefined();
    expect(next[0]!.qty).toBe(2);
  });

  it('ignores zero, negative and non-numbers', () => {
    const cart = [line({ lineId: 'a', qty: 2 })];
    expect(setCartLineQty(cart, 'a', 0)[0]!.qty).toBe(2);
    expect(setCartLineQty(cart, 'a', -1)[0]!.qty).toBe(2);
    expect(setCartLineQty(cart, 'a', Number.NaN)[0]!.qty).toBe(2);
  });

  it('leaves other lines alone', () => {
    const cart = [line({ lineId: 'a', qty: 2 }), line({ lineId: 'b', qty: 5 })];
    const next = setCartLineQty(cart, 'a', 4);
    expect(next[1]).toBe(cart[1]);
  });
});

describe('setCartLineTotal', () => {
  it('keeps the qty and sets the rate to total / qty', () => {
    const cart = [line({ lineId: 'a', qty: 2, rate: 5000 })];
    const next = setCartLineTotal(cart, 'a', 9000);
    expect(next[0]!.qty).toBe(2);
    expect(next[0]!.rate).toBe(4500);
    expect(next[0]!.verified).toBe(true);
  });

  it('rounds the rate to paise', () => {
    const cart = [line({ lineId: 'a', qty: 3, rate: 10 })];
    expect(setCartLineTotal(cart, 'a', 100)[0]!.rate).toBe(33.33);
  });

  it('ignores a zero or missing total', () => {
    const cart = [line({ lineId: 'a', qty: 2, rate: 5 })];
    expect(setCartLineTotal(cart, 'a', 0)[0]!.rate).toBe(5);
    expect(setCartLineTotal(cart, 'a', Number.NaN)[0]!.rate).toBe(5);
  });
});

describe('voice lines keep what was heard and why a line is flagged', () => {
  const baseLine = {
    itemId: 'item-x',
    itemName: 'Cheeni',
    qty: 2,
    unit: 'kg',
    baseUnit: 'kg',
    conversionFactor: 1,
    baseQty: 2,
    rate: 50,
    isTaxInclusive: false,
    gstSlab: 0 as CartLine['gstSlab'],
  };

  it('sets heardText from rawText and checkReason for a flagged line', () => {
    const voiceLines: VoiceLineResult[] = [
      {
        action: 'ADD',
        isNewItem: false,
        guessed: true,
        rawText: 'do kilo cheeni',
        reason: 'Closest match for "cheeni"',
        line: baseLine,
      },
    ];
    const { cart } = applyVoiceLinesToCart([], voiceLines, []);
    expect(cart[0]!.heardText).toBe('do kilo cheeni');
    expect(cart[0]!.needsCheck).toBe(true);
    expect(cart[0]!.checkReason).toBe('Closest match for "cheeni"');
  });

  it('does not set checkReason on an unflagged line, but still keeps heardText', () => {
    const voiceLines: VoiceLineResult[] = [
      { action: 'ADD', isNewItem: false, guessed: false, rawText: '2 kilo', reason: 'ignored', line: baseLine },
    ];
    const { cart } = applyVoiceLinesToCart([], voiceLines, []);
    expect(cart[0]!.heardText).toBe('2 kilo');
    expect(cart[0]!.checkReason).toBeUndefined();
  });

  it('leaves heardText unset when the server sent no rawText', () => {
    const voiceLines: VoiceLineResult[] = [{ action: 'ADD', isNewItem: false, guessed: false, line: baseLine }];
    const { cart } = applyVoiceLinesToCart([], voiceLines, []);
    expect(cart[0]!.heardText).toBeUndefined();
  });
});

describe('server mapping for the spoken customer name and line reasons', () => {
  it('reads party.spokenName, trimmed', () => {
    expect(
      voicePartySpokenName({ parsed: { party: { spokenName: '  Mahendra ji Jain ', decision: 'NONE' } } }),
    ).toBe('Mahendra ji Jain');
  });

  it('is undefined when absent, empty or no party object', () => {
    expect(voicePartySpokenName({ parsed: { party: { decision: 'NONE' } } })).toBeUndefined();
    expect(voicePartySpokenName({ parsed: { party: { spokenName: '   ' } } })).toBeUndefined();
    expect(voicePartySpokenName({ parsed: { party: null } })).toBeUndefined();
    expect(voicePartySpokenName({})).toBeUndefined();
  });

  it('maps line reason and rawText from parse-voice lines', () => {
    const lines = normalizeVoiceLines({
      parsed: {
        lines: [
          {
            action: 'ADD',
            status: 'CLARIFY',
            rawText: 'tea 2 pack',
            reason: 'Which tea?',
            itemText: 'tea',
            draftLine: { itemId: 'i', itemName: 'Tea', qty: 2, unit: 'pkt', baseUnit: 'pkt', conversionFactor: 1, baseQty: 2, rate: 10, isTaxInclusive: false, gstSlab: 5 },
          },
          { action: 'ADD', status: 'OK', draftLine: undefined, reason: '   ' },
        ],
      },
    });
    expect(lines?.[0]).toMatchObject({ rawText: 'tea 2 pack', reason: 'Which tea?', guessed: true });
    expect(lines?.[1]?.reason).toBeUndefined();
  });
});
