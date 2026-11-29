import { describe, expect, it } from 'vitest';
import {
  ReadOnlyStaffError,
  applyVoiceLinesToCart,
  buildCartLineFromItem,
  computeCartTotals,
  confirmDraftLocally,
  createItemLocally,
  finalizeOfflineInvoice,
  parseQuickOrderText,
  removeCartLine,
  resolveItemGstLocally,
  reverseKachaStockLocally,
  saveCartAsKachaSlipLocally,
  upsertCartLine,
} from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

describe('mobile offline billing logic', () => {
  it('bills loose items by rupee amount (₹50 ki cheeni)', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const line = buildCartLineFromItem(cheeni, { rupeeAmount: 50 });
    expect(line.overrideLineTotal).toBe(50);
    expect(line.qty).toBeGreaterThan(0);
    expect(line.qty * line.rate).toBeCloseTo(50, 0);
  });

  it('converts alternate packs to base units for stock deduction', () => {
    const { items } = demo();
    const packItem = items.find((i) => (i.alternateUnits ?? []).length > 0)!;
    const pack = packItem.alternateUnits![0]!;
    const line = buildCartLineFromItem(packItem, { qty: 2, unit: pack.unit });
    expect(line.conversionFactor).toBe(pack.conversionFactor);
    expect(line.baseQty).toBe(2 * pack.conversionFactor);
  });

  it('merges repeated items in the cart and removes lines', () => {
    const { items } = demo();
    const item = items.find((i) => !i.isLooseItem)!;
    let cart = upsertCartLine([], buildCartLineFromItem(item, { qty: 1 }));
    cart = upsertCartLine(cart, buildCartLineFromItem(item, { qty: 2 }));
    expect(cart).toHaveLength(1);
    expect(cart[0]!.qty).toBe(3);
    expect(removeCartLine(cart, cart[0]!.lineId)).toHaveLength(0);
  });

  it('computes a GST total that balances to the paise', () => {
    const { items, shop } = demo();
    const cart = items
      .filter((i) => !i.isLooseItem)
      .slice(0, 3)
      .map((i) => buildCartLineFromItem(i, { qty: 2 }));
    const totals = computeCartTotals(cart, shop);
    const sum =
      totals.totalTaxableValue + totals.totalCgst + totals.totalSgst + totals.totalIgst + totals.roundOff;
    expect(Math.round(sum * 100) / 100).toBe(totals.grandTotal);
    expect(Number.isInteger(totals.grandTotal)).toBe(true);
  });

  it('parses a Hinglish quick order into cart lines', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('50 rs ki cheeni', items, parties);
    expect(res.lines.length + res.clarifications.length).toBeGreaterThan(0);
  });

  it('finalizes an offline counter bill with C-series number, stock deduction and outbox event', () => {
    const { items, parties, shop, counterSequence } = demo();
    const item = items.find((i) => !i.isLooseItem)!;
    const cart = [buildCartLineFromItem(item, { qty: 2 })];
    const res = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop,
      cart,
      items,
      parties,
      counterSequence,
      options: { paymentMode: 'CASH' },
    });
    expect(res.invoice!.invoiceNumber).toMatch(/C-0*1$/);
    expect(res.nextCounterSequence.lastSequence).toBe(counterSequence.lastSequence + 1);
    const updated = res.updatedItems.find((i) => i.id === item.id)!;
    expect(updated.liveStock).toBe(item.liveStock - cart[0]!.baseQty);
    expect(res.outboxEvent!.status).toBe('PENDING');
    expect(res.pendingSync.clientEventId).toBeTruthy();
  });

  it('blocks read-only staff from finalizing bills', () => {
    const { items, parties, shop, counterSequence } = demo();
    const cart = [buildCartLineFromItem(items[0]!, { qty: 1 })];
    expect(() =>
      finalizeOfflineInvoice({
        role: 'READ_ONLY_STAFF',
        shop,
        cart,
        items,
        parties,
        counterSequence,
        options: { paymentMode: 'CASH' },
      }),
    ).toThrow(ReadOnlyStaffError);
  });

  it('saves cart as Kacha Slip without consuming GST invoice numbers, reverses stock on discard, and avoids double deduction on Pakka conversion', () => {
    const { items, parties, shop, counterSequence } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const cart = [buildCartLineFromItem(cheeni, { qty: 2 })];

    const saved = saveCartAsKachaSlipLocally({
      role: 'PRIMARY_COUNTER',
      shop,
      cart,
      items,
      paymentMode: 'CASH',
      deductStock: true,
    });
    expect(saved.draft.documentKind).toBe('KACHA_SLIP');
    expect(saved.draft.stockDeductedOnKacha).toBe(true);
    const afterKacha = saved.updatedItems.find((i) => i.id === cheeni.id)!;
    expect(afterKacha.liveStock).toBeCloseTo(cheeni.liveStock - 2, 3);

    // Discarding reverses internal stock cleanly
    const reversed = reverseKachaStockLocally(saved.draft, saved.updatedItems);
    expect(reversed.find((i) => i.id === cheeni.id)!.liveStock).toBeCloseTo(cheeni.liveStock, 3);

    // Converting to Pakka allocates C-series invoice without double-deducting stock!
    const converted = confirmDraftLocally({
      role: 'PRIMARY_COUNTER',
      shop,
      draft: saved.draft,
      drafts: [saved.draft],
      items: saved.updatedItems,
      parties,
      counterSequence,
    });
    expect(converted.invoice!.invoiceNumber).toMatch(/C-0*1$/);
    expect(converted.updatedItems.find((i) => i.id === cheeni.id)!.liveStock).toBeCloseTo(
      cheeni.liveStock - 2,
      3,
    );
  });

  it('creates gstPending quick items and resolves GST slabs with write-role enforcement', () => {
    const { items, shop } = demo();
    const quick = createItemLocally('PRIMARY_COUNTER', shop.id, {
      name: 'Local Papad',
      baseUnit: 'Pkt',
      sellingPrice: 60,
      gstSlab: 0,
      isTaxInclusive: true,
      isQuickItem: true,
      gstPending: true,
    });
    expect(quick.gstPending).toBe(true);

    const updated = resolveItemGstLocally('PRIMARY_COUNTER', [quick, ...items], quick.id, 5, '1905');
    const resolved = updated.find((i) => i.id === quick.id)!;
    expect(resolved.gstPending).toBe(false);
    expect(resolved.gstSlab).toBe(5);
    expect(resolved.hsnCode).toBe('1905');

    expect(() =>
      resolveItemGstLocally('READ_ONLY_STAFF', [quick, ...items], quick.id, 5),
    ).toThrow(ReadOnlyStaffError);
  });

  it('suggests an existing party on bare name ("2 maggi, Ramesh") without creating a provisional item', () => {
    const { items, parties } = demo();
    const res = parseQuickOrderText('2 maggi, Ramesh', items, parties);
    expect(res.lines).toHaveLength(1);
    expect(res.lines.some((l) => l.itemId === 'new_ramesh')).toBe(false);
    expect(res.matchedParty).toBeUndefined();
    expect(res.partySuggestions.map((p) => p.name)).toContain('Ramesh Sharma');
    expect(res.unknownPartyName).toBeUndefined();
  });

  it('extracts unknownPartyName for cued unknown customer ("for Rahul" / "customer Rahul") without creating new_rahul', () => {
    const { items, parties } = demo();
    for (const phrase of ['2 maggi, for Rahul', '2 maggi, customer Rahul']) {
      const res = parseQuickOrderText(phrase, items, parties);
      expect(res.lines).toHaveLength(1);
      expect(res.lines.some((l) => l.itemId === 'new_rahul')).toBe(false);
      expect(res.unknownPartyName).toBe('Rahul');
    }
  });

  it('detects CREDIT and UPI payment modes without creating bogus items', () => {
    const { items, parties } = demo();
    for (const phrase of ['udhaar', 'khata mein', '2 maggi, udhaar']) {
      const res = parseQuickOrderText(phrase, items, parties);
      expect(res.paymentMode).toBe('CREDIT');
      expect(res.lines.some((l) => l.isNewItem)).toBe(false);
    }
    const upiRes = parseQuickOrderText('2 maggi, gpay', items, parties);
    expect(upiRes.paymentMode).toBe('UPI');
    expect(upiRes.lines).toHaveLength(1);
  });

  it('preserves suggestedRate and recommendationSource on CartLine in applyVoiceLinesToCart and buildCartLineFromItem', () => {
    const { items } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const tapped = buildCartLineFromItem(maggi, { qty: 1, suggestedRate: 14 });
    expect(tapped.suggestedRate).toBe(14);

    const changed = applyVoiceLinesToCart(
      [],
      [
        {
          action: 'ADD',
          targetItemId: maggi.id,
          isNewItem: false,
          guessed: false,
          suggestedRate: 14,
          recommendationSource: 'SHOP',
          recommendationReason: 'Shop median ₹14',
          line: {
            itemId: maggi.id,
            itemName: maggi.name,
            tallyItemName: maggi.tallyName,
            qty: 2,
            unit: maggi.baseUnit,
            rate: 0,
            isTaxInclusive: maggi.isTaxInclusive,
            gstSlab: maggi.gstSlab,
          },
        },
      ],
      items,
    );
    expect(changed.cart).toHaveLength(1);
    expect(changed.cart[0]).toMatchObject({
      suggestedRate: 14,
      recommendationSource: 'SHOP',
      recommendationReason: 'Shop median ₹14',
    });
  });
});
