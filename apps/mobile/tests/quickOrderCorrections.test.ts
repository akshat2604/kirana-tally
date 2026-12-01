import { describe, expect, it } from 'vitest';
import { applyQuickOrderToCart, parseQuickOrderText } from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

// The server's text rules on the phone (drift item 4, owner decision 2026-12-01).
const snap = createDemoSnapshot('PRIMARY_COUNTER');
const parse = (text: string) => parseQuickOrderText(text, snap.items, snap.parties);
const maggi = snap.items.find((i) => /maggi/i.test(i.name))!;
const atta = snap.items.find((i) => /atta/i.test(i.name))!;
const cheeni = snap.items.find((i) => /cheeni/i.test(i.name))!;

describe('offline order: spoken corrections', () => {
  it('"nahi, 3" and "nahi nahi 3" correct the line just before it (server forms)', () => {
    expect(parse('maggi 2, nahi, 3').lines.map((l) => [l.itemId, l.qty])).toEqual([[maggi.id, 3]]);
    expect(parse('maggi 2, nahi nahi 3').lines.map((l) => [l.itemId, l.qty])).toEqual([[maggi.id, 3]]);
  });

  it('"2 ki jagah 5" sets the quantity', () => {
    const res = parse('maggi 2, maggi 2 ki jagah 5');
    expect(res.lines.map((l) => [l.itemId, l.qty])).toEqual([[maggi.id, 5]]);
  });

  it('"hata do" removes an item said earlier in the same order', () => {
    const res = parse('maggi 2, atta 1, maggi hata do');
    expect(res.lines.map((l) => l.itemId)).toEqual([atta.id]);
    expect(res.cartRemovals ?? []).toEqual([]);
  });

  it('"hata do" for an item already in the cart removes it from the cart', () => {
    const res = parse('atta hata do');
    expect(res.lines).toEqual([]);
    expect(res.cartRemovals).toEqual([atta.id]);
    const cart = applyQuickOrderToCart(
      applyQuickOrderToCart([], parse('atta 1, maggi 2')),
      res,
    );
    expect(cart.map((l) => l.itemId)).toEqual([maggi.id]);
  });

  it('a later "kar do" correction changes the cart line and keeps its price', () => {
    const cart = applyQuickOrderToCart([], parse('maggi 2'));
    const before = cart[0]!.rate;
    const next = applyQuickOrderToCart(cart, parse('maggi 5 kar do'));
    expect(next.map((l) => [l.itemId, l.qty, l.rate])).toEqual([[maggi.id, 5, before]]);
  });
});

describe('offline order: Mewari words', () => {
  it('"pachas rupiya ri cheeni" is ₹50 of cheeni', () => {
    const res = parse('50 rupiya ri cheeni');
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]!.itemId).toBe(cheeni.id);
    expect(res.lines[0]!.qty * res.lines[0]!.rate).toBeCloseTo(50, 0);
  });

  it('filler words ("de do", "chahiye") are dropped', () => {
    expect(parse('maggi 2 de do').lines.map((l) => [l.itemId, l.qty])).toEqual([[maggi.id, 2]]);
  });
});

describe('offline order: the same item said in Hindi and English is billed once', () => {
  it('cross-script duplicate with the same quantity is dropped', () => {
    const res = parse('मैगी 2, maggi 2');
    expect(res.lines.map((l) => [l.itemId, l.qty])).toEqual([[maggi.id, 2]]);
  });

  it('the same word twice stays two lines (they are merged by the cart)', () => {
    expect(parse('maggi 2, maggi 2').lines).toHaveLength(2);
  });
});
