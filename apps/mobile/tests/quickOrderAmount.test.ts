import { describe, expect, it } from 'vitest';
import { aliasToTeach, parseQuickOrderText } from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';
import type { CartLine } from '../src/types';

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  return { items: snap.items, parties: snap.parties };
}

function lineTotal(line: CartLine): number {
  return line.overrideLineTotal ?? line.qty * line.rate;
}

describe('offline quick order: a bare trailing amount is a rupee total', () => {
  it('"kaju 200" with no catalog match is a new item at Rs 200 total, not 200 pieces', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('kaju 200', items, parties);
    expect(res.lines).toHaveLength(1);
    const [line] = res.lines;
    expect(line.isNewItem).toBe(true);
    expect(line.itemName).toMatch(/kaju/i);
    expect(line.qty).toBe(1);
    expect(lineTotal(line)).toBe(200);
  });

  it('"kaju 250 rupees" is priced the same way', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('kaju 250 rupees', items, parties).lines;
    expect(line.isNewItem).toBe(true);
    expect(lineTotal(line)).toBe(250);
  });

  it('"2 kilo cheeni 44 rupaye" still bills the catalog loose item at Rs 44', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('2 kilo cheeni 44 rupaye', items, parties).lines;
    expect(line.itemId).toBe('item_cheeni');
    expect(line.rate).toBe(44);
    expect(line.unit).toBe('Kg');
  });

  it('"chawal 3 kilo, 60 rupees per kg" still bills 3 kg at Rs 60 per kg', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('chawal 3 kilo, 60 rupees per kg', items, parties).lines;
    expect(line.qty).toBe(3);
    expect(line.unit).toBe('Kg');
    expect(line.rate).toBe(60);
  });
});

describe('offline quick order: a count after a pack word is the quantity', () => {
  it('"ek fortune tel 2 peti" is Fortune oil, quantity 2 in the pack (peti)', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('ek fortune tel 2 peti', items, parties);
    expect(res.clarifications).toEqual([]);
    expect(res.lines).toHaveLength(1);
    const [line] = res.lines;
    expect(line.itemId).toBe('item_fortune_oil');
    expect(line.qty).toBe(2);
    expect(line.unit).toBe('Box');
  });
});

describe('offline quick order: a size keeps its number in the name', () => {
  it('"16 mm area" is one line named "16 mm area", quantity 1, flagged to check', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('16 mm area', items, parties);
    expect(res.lines).toHaveLength(1);
    const [line] = res.lines;
    expect(line.itemName.toLowerCase()).toContain('16 mm area');
    expect(line.qty).toBe(1);
    expect(line.needsCheck).toBe(true);
    expect(line.isNewItem).toBe(true);
  });
});

describe('offline quick order: lines keep the spoken item name for Verify', () => {
  it('a line from typed text carries spokenText, so Verify can teach the alias', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('2 fortune tel', items, parties).lines;
    expect(line.spokenText).toBe('fortune tel');
  });

  it('aliasToTeach teaches the typed word for an offline best guess', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('2 fortune tel', items, parties).lines;
    const item = items.find((i) => i.id === line.itemId)!;
    const withoutAlias = { ...item, aliases: [] };
    expect(aliasToTeach(line, withoutAlias)).toBe('fortune tel');
  });

  it('a provisional (new) item teaches nothing', () => {
    const { items, parties } = demo();
    const [line] = parseQuickOrderText('kaju 200', items, parties).lines;
    expect(aliasToTeach(line, undefined)).toBeUndefined();
  });
});
