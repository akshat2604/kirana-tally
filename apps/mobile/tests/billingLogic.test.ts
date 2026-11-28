import { describe, expect, it } from 'vitest';
import {
  ReadOnlyStaffError,
  buildCartLineFromItem,
  computeCartTotals,
  finalizeOfflineInvoice,
  parseQuickOrderText,
  removeCartLine,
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
    expect(res.invoice.invoiceNumber).toMatch(/C-0*1$/);
    expect(res.nextCounterSequence.lastSequence).toBe(counterSequence.lastSequence + 1);
    const updated = res.updatedItems.find((i) => i.id === item.id)!;
    expect(updated.liveStock).toBe(item.liveStock - cart[0]!.baseQty);
    expect(res.outboxEvent.status).toBe('PENDING');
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
});
