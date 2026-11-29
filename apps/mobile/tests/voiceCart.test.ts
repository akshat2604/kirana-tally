import { describe, expect, it } from 'vitest';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import {
  applyLateVoiceResult,
  applyVoiceLinesToCart,
  buildCartLineFromItem,
  cartLinesMissingPrice,
  finalizeOfflineInvoice,
  parseQuickOrderText,
  setCartLineRate,
} from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';
import type { ParseAiResponse, VoiceLineResult } from '../src/services/api';

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

describe('voice results -> counter cart', () => {
  it('adds new items, replaces corrected lines (SET) and removes dropped ones (REMOVE)', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const cart = [
      buildCartLineFromItem(cheeni, { qty: 1, unit: cheeni.baseUnit }),
      buildCartLineFromItem(maggi, { qty: 2 }),
    ];
    const kurkure = buildProvisionalInvoiceLine({ spokenName: 'kurkure', qty: 2, spokenAmount: 20 });
    const voiceLines: VoiceLineResult[] = [
      {
        action: 'SET',
        targetItemId: cheeni.id,
        isNewItem: false,
        guessed: false,
        line: { ...buildCartLineFromItem(cheeni, { qty: 3, unit: cheeni.baseUnit }) },
      },
      { action: 'REMOVE', targetItemId: maggi.id, isNewItem: false, guessed: false },
      { action: 'ADD', targetItemId: kurkure.itemId, isNewItem: true, guessed: false, line: kurkure },
    ];
    const change = applyVoiceLinesToCart(cart, voiceLines);
    expect(change).toMatchObject({ added: 1, updated: 1, removed: 1, newItems: 1 });
    expect(change.cart.map((l) => [l.itemName, l.qty])).toEqual([
      [cheeni.name, 3],
      ['Kurkure', 2],
    ]);
    expect(change.cart[1]).toMatchObject({ isNewItem: true, rate: 10 });
  });

  it('REMOVE finds a cart line by spoken name when the server had no id for it', () => {
    const { items } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const change = applyVoiceLinesToCart(
      [buildCartLineFromItem(maggi)],
      [{ action: 'REMOVE', itemText: 'maggi', isNewItem: false, guessed: false }],
    );
    expect(change.cart).toHaveLength(0);
  });

  it('a new item without a spoken price blocks billing until the shopkeeper types one', () => {
    const { items } = demo();
    const noPrice = buildProvisionalInvoiceLine({ spokenName: 'kaju' });
    const { cart } = applyVoiceLinesToCart(
      [buildCartLineFromItem(items[0]!)],
      [{ action: 'ADD', isNewItem: true, guessed: false, line: noPrice }],
    );
    expect(cartLinesMissingPrice(cart).map((l) => l.itemName)).toEqual(['Kaju']);
    const priced = setCartLineRate(cart, cart[1]!.lineId, 180);
    expect(cartLinesMissingPrice(priced)).toHaveLength(0);
  });

  it('finalizing offline saves new items to inventory with gstPending', () => {
    const snap = demo();
    const { cart } = applyVoiceLinesToCart(
      [],
      [{ action: 'ADD', isNewItem: true, guessed: false, line: buildProvisionalInvoiceLine({ spokenName: 'kurkure', spokenAmount: 20 }) }],
    );
    const result = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop,
      cart,
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
      options: { paymentMode: 'CASH' },
    });
    expect(result.invoice!.grandTotal).toBe(20);
    const saved = result.updatedItems.find((i) => i.id === 'new_kurkure');
    expect(saved).toMatchObject({ name: 'Kurkure', gstPending: true, sellingPrice: 20, liveStock: -1 });
  });

  it('typed quick orders also bill unknown names as new items', () => {
    const { items } = demo();
    const parsed = parseQuickOrderText('2 maggi, kaju 200', items);
    expect(parsed.lines.map((l) => [l.itemName, l.isNewItem ?? false])).toEqual([
      [items.find((i) => /maggi/i.test(i.name))!.name, false],
      ['Kaju', true],
    ]);
    expect(parsed.unmatchedClauses).toHaveLength(0);
  });
});

describe('late voice results (queued recording replayed after sync)', () => {
  it('adds late ADD lines as checks and shows late corrections as notes instead of applying them', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const cart = [buildCartLineFromItem(cheeni, { qty: 1, unit: cheeni.baseUnit })];
    const maggiLine = { ...buildCartLineFromItem(maggi, { qty: 2 }) };
    const result: ParseAiResponse = {
      voiceLines: [
        { action: 'REMOVE', targetItemId: cheeni.id, rawText: 'cheeni hata do', isNewItem: false, guessed: false },
        { action: 'ADD', targetItemId: maggi.id, isNewItem: false, guessed: false, line: maggiLine },
      ],
      unreadText: ['bhai'],
    };
    const out = applyLateVoiceResult(cart, [], result);
    expect(out.cart.map((l) => [l.itemName, l.qty])).toEqual([
      [cheeni.name, 1],
      [maggi.name, 2],
    ]);
    expect(out.cart[1]).toMatchObject({ needsCheck: true });
    expect(out.notes.map((n) => n.text)).toEqual(['cheeni hata do', 'bhai']);
  });
});
