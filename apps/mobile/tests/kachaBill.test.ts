import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import {
  buildCartLineFromItem,
  applyVoiceLinesToCart,
  cartKachaTotal,
  cartLineAmount,
  cartPakkaLines,
  computeCartTotals,
  finalizeOfflineInvoice,
  invoiceLineToCartLine,
  setCartLineOnPakkaBill,
  upsertCartLine,
} from '../src/store/billingLogic';
import type { VoiceLineResult } from '../src/services/api';
import type { CartLine } from '../src/types';

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

/** A loose item (sold by rupee amount) that the shop keeps off the GST bill. */
function kachaLooseLine(items: ReturnType<typeof demo>['items'], rupees = 50): CartLine {
  const cheeni = items.find((i) => i.isLooseItem)!;
  return { ...buildCartLineFromItem(cheeni, { rupeeAmount: rupees }), onPakkaBill: false };
}

function pakkaLine(items: ReturnType<typeof demo>['items'], qty = 2): CartLine {
  const item = items.find((i) => !i.isLooseItem)!;
  return { ...buildCartLineFromItem(item, { qty }), onPakkaBill: true };
}

describe('cart lines carry the pakka flag', () => {
  it('defaults a loose item with 0% GST (or no HSN) to not on the pakka bill', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const kacha = { ...cheeni, gstSlab: 0 as const, hsnCode: undefined, onPakkaBillByDefault: undefined };
    expect(buildCartLineFromItem(kacha, { rupeeAmount: 50 }).onPakkaBill).toBe(false);
  });

  it('defaults an ordinary item to the pakka bill', () => {
    const { items } = demo();
    const item = items.find((i) => !i.isLooseItem)!;
    expect(buildCartLineFromItem(item, { qty: 1 }).onPakkaBill).toBe(true);
  });

  it('respects an explicit shop decision stored on the item', () => {
    const { items } = demo();
    const item = { ...items.find((i) => !i.isLooseItem)!, onPakkaBillByDefault: false };
    expect(buildCartLineFromItem(item, { qty: 1 }).onPakkaBill).toBe(false);
  });

  it('invoice lines from voice default to pakka, and catalog loose items default to kacha', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const asInput = buildCartLineFromItem(cheeni, { qty: 1, unit: cheeni.baseUnit });
    expect(invoiceLineToCartLine(asInput).onPakkaBill).toBe(true);

    const voiceLines: VoiceLineResult[] = [
      {
        action: 'ADD',
        targetItemId: cheeni.id,
        isNewItem: false,
        guessed: false,
        line: { ...asInput, onPakkaBill: undefined } as unknown as VoiceLineResult['line'],
      },
    ];
    const { cart } = applyVoiceLinesToCart([], voiceLines, items);
    expect(cart[0]!.onPakkaBill).toBe(!(cheeni.gstSlab === 0 || !cheeni.hsnCode));
  });

  it('treats a cart line saved before the flag existed as pakka', () => {
    const { items } = demo();
    const legacy = { ...pakkaLine(items, 1) } as Partial<CartLine>;
    delete legacy.onPakkaBill;
    expect(cartPakkaLines([legacy as CartLine])).toHaveLength(1);
  });

  it('moves a line between the two sections without touching its quantity', () => {
    const { items } = demo();
    const line = kachaLooseLine(items);
    const moved = setCartLineOnPakkaBill([line], line.lineId, true);
    expect(moved[0]!.onPakkaBill).toBe(true);
    expect(moved[0]!.qty).toBe(line.qty);
    expect(upsertCartLine(moved, line)).toHaveLength(2);
  });
});

describe('finalizing a bill with kacha lines', () => {
  it('splits the bill: pakka lines get the GST invoice, kacha lines become a kacha slip', () => {
    const { items, parties, shop, counterSequence } = demo();
    const pakka = pakkaLine(items, 2);
    const kacha = kachaLooseLine(items, 50);
    const res = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop,
      cart: [pakka, kacha],
      items,
      parties,
      counterSequence,
      options: { paymentMode: 'CASH' },
    });

    expect(res.invoice).toBeDefined();
    expect(res.invoice!.lines).toHaveLength(1);
    expect(res.invoice!.invoiceNumber).toMatch(/C-0*1$/);
    expect(res.nextCounterSequence.lastSequence).toBe(counterSequence.lastSequence + 1);

    expect(res.kachaSlip).toBeDefined();
    expect(res.kachaSlip!.lines).toHaveLength(1);
    expect(res.kachaSlip!.total).toBe(50);
    expect(res.kachaSlip!.clientEventId).toBe(res.pendingSync.clientEventId);

    // Both kinds of line deduct stock in base units.
    const cheeni = items.find((i) => i.id === kacha.itemId)!;
    const atta = items.find((i) => i.id === pakka.itemId)!;
    const updated = res.updatedItems;
    expect(updated.find((i) => i.id === atta.id)!.liveStock).toBeCloseTo(
      atta.liveStock - pakka.baseQty,
      3,
    );
    expect(updated.find((i) => i.id === cheeni.id)!.liveStock).toBeCloseTo(
      cheeni.liveStock - kacha.baseQty,
      3,
    );

    // The Tally outbox only gets the GST invoice.
    expect(res.outboxEvent).toBeDefined();
    expect(res.outboxEvent!.entityId).toBe(res.invoice!.id);
    expect(res.pendingSync.invoice).toBeDefined();
    expect(res.pendingSync.kachaSlip).toBeDefined();
  });

  it('creates no GST invoice when every line is kacha, and no outbox event', () => {
    const { items, parties, shop, counterSequence } = demo();
    const kacha = kachaLooseLine(items, 50);
    const res = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop,
      cart: [kacha],
      items,
      parties,
      counterSequence,
      options: { paymentMode: 'CASH' },
    });

    expect(res.invoice).toBeUndefined();
    expect(res.outboxEvent).toBeUndefined();
    expect(res.nextCounterSequence).toEqual(counterSequence);
    expect(res.kachaSlip?.total).toBe(50);
    expect(res.pendingSync.invoice).toBeUndefined();
    expect(res.pendingSync.kachaSlip?.lines[0]?.itemId).toBe(kacha.itemId);

    const cheeni = items.find((i) => i.id === kacha.itemId)!;
    expect(res.updatedItems.find((i) => i.id === cheeni.id)!.liveStock).toBeCloseTo(
      cheeni.liveStock - kacha.baseQty,
      3,
    );
  });

  it('adds the kacha total to udhaar on a CREDIT sale to a party', () => {
    const { items, parties, shop, counterSequence } = demo();
    const party = parties[0]!;
    const res = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop,
      cart: [kachaLooseLine(items, 50)],
      items,
      parties,
      counterSequence,
      options: { paymentMode: 'CREDIT', party },
    });
    const before = parties.find((p) => p.id === party.id)!.liveBalance;
    expect(res.updatedParties.find((p) => p.id === party.id)!.liveBalance).toBeCloseTo(
      before + 50,
      2,
    );
  });
});

describe('totals with kacha lines', () => {
  it('computes the GST total from pakka lines only', () => {
    const { items, shop } = demo();
    const pakka = pakkaLine(items, 2);
    const kacha = kachaLooseLine(items, 50);
    expect(computeCartTotals([pakka, kacha], shop).grandTotal).toBe(
      computeCartTotals([pakka], shop).grandTotal,
    );
  });

  it('totals kacha lines at their rupee amount, with no GST added', () => {
    const { items } = demo();
    const kacha = kachaLooseLine(items, 50);
    const other = { ...kachaLooseLine(items, 30) };
    expect(cartLineAmount(kacha)).toBe(50);
    expect(cartKachaTotal([kacha, other, pakkaLine(items, 1)])).toBe(80);
  });

  it('gives a zero GST total (not an error) when nothing is on the pakka bill', () => {
    const { items, shop } = demo();
    const totals = computeCartTotals([kachaLooseLine(items, 50)], shop);
    expect(totals.grandTotal).toBe(0);
  });
});
