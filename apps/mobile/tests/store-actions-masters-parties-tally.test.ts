import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import {
  addItemAliasSnapshot,
  buildItemGstPatch,
  createItemSnapshot,
  mergeItemsSnapshot,
  recordStockInSnapshot,
  resolveItemGstSnapshot,
} from '../src/store/actions/masters';
import {
  addPartyAliasSnapshot,
  createPartySnapshot,
  dismissDuplicatePairSnapshot,
  mergePartiesSnapshot,
  normalizeCustomerName,
  recordReceiptSnapshot,
} from '../src/store/actions/parties';
import {
  importTallyMastersOffline,
  markOutboxExported,
  updateShopSettingsSnapshot,
} from '../src/store/actions/tally';
import { duplicatePairKey } from '../src/store/duplicates';
import type { CreateItemPayload } from '../src/types';

function demo(role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER') {
  return createDemoSnapshot(role);
}

const newItem: CreateItemPayload = {
  name: 'Kaju 250g',
  baseUnit: 'Pcs',
  sellingPrice: 120,
  gstSlab: 5,
  isTaxInclusive: true,
};

describe('actions/masters', () => {
  it('createItemSnapshot puts the new item first and keeps the rest', () => {
    const snap = demo();
    const out = createItemSnapshot('PRIMARY_COUNTER', snap, newItem)!;
    expect(out.created.name).toBe('Kaju 250g');
    expect(out.next.items[0]).toBe(out.created);
    expect(out.next.items).toHaveLength(snap.items.length + 1);
  });

  it('createItemSnapshot returns null without a shop and throws for staff', () => {
    expect(createItemSnapshot('PRIMARY_COUNTER', { ...demo(), shop: null }, newItem)).toBeNull();
    expect(() => createItemSnapshot('READ_ONLY_STAFF', demo('READ_ONLY_STAFF'), newItem)).toThrow();
  });

  it('resolveItemGstSnapshot sets the slab and buildItemGstPatch trims the HSN code', () => {
    const snap = demo();
    const id = snap.items[0].id;
    const out = resolveItemGstSnapshot('PRIMARY_COUNTER', snap, id, 18, '1234');
    expect(out.items.find((i) => i.id === id)?.gstSlab).toBe(18);
    expect(() => resolveItemGstSnapshot('READ_ONLY_STAFF', snap, id, 18)).toThrow();
    expect(buildItemGstPatch(18, ' 1234 ')).toEqual({ gstSlab: 18, gstPending: false, hsnCode: '1234' });
    expect(buildItemGstPatch(5, '   ')).toEqual({ gstSlab: 5, gstPending: false });
    expect(buildItemGstPatch(5)).toEqual({ gstSlab: 5, gstPending: false });
  });

  it('recordStockInSnapshot adds to live stock and throws for staff', () => {
    const snap = demo();
    const item = snap.items.find((i) => /tata salt/i.test(i.name))!;
    const out = recordStockInSnapshot('PRIMARY_COUNTER', snap, item.id, 5);
    expect(out.items.find((i) => i.id === item.id)!.liveStock).toBe(item.liveStock + 5);
    expect(() => recordStockInSnapshot('READ_ONLY_STAFF', snap, item.id, 5)).toThrow();
  });

  it('addItemAliasSnapshot saves the alias on one item', () => {
    const snap = demo();
    const id = snap.items[1].id;
    const out = addItemAliasSnapshot('PRIMARY_COUNTER', snap, id, 'khaas naam');
    expect(out.items.find((i) => i.id === id)?.aliases).toContain('khaas naam');
    expect(() => addItemAliasSnapshot('READ_ONLY_STAFF', snap, id, 'x')).toThrow();
  });

  it('mergeItemsSnapshot removes the duplicate and keeps the primary', () => {
    const snap = demo();
    const [a, b] = snap.items;
    const out = mergeItemsSnapshot('PRIMARY_COUNTER', snap, a.id, b.id);
    expect(out.items.find((i) => i.id === a.id)).toBeTruthy();
    expect(out.items.find((i) => i.id === b.id)).toBeUndefined();
    expect(() => mergeItemsSnapshot('READ_ONLY_STAFF', snap, a.id, b.id)).toThrow();
  });
});

describe('actions/parties', () => {
  it('createPartySnapshot offline does not queue the party', () => {
    const snap = demo();
    const out = createPartySnapshot('PRIMARY_COUNTER', snap, { name: 'Gopal', role: 'CUSTOMER' }, false)!;
    expect(out.next.parties[0]).toBe(out.created);
    expect(out.next.pendingParties).toBe(snap.pendingParties);
  });

  it('createPartySnapshot online queues the party for upload until sync confirms it', () => {
    const snap = demo();
    const payload = { name: 'Gopal', role: 'CUSTOMER' as const };
    const now = new Date('2026-12-01T00:00:00Z');
    const out = createPartySnapshot('PRIMARY_COUNTER', snap, payload, true, now)!;
    expect(out.next.pendingParties).toEqual([
      { id: out.created.id, payload, queuedAt: '2026-12-01T00:00:00.000Z', attempts: 0 },
    ]);
    const again = createPartySnapshot('PRIMARY_COUNTER', out.next, payload, true, now)!;
    expect(again.next.pendingParties).toHaveLength(2);
  });

  it('createPartySnapshot returns null without a shop and throws for staff', () => {
    const payload = { name: 'Gopal', role: 'CUSTOMER' as const };
    expect(createPartySnapshot('PRIMARY_COUNTER', { ...demo(), shop: null }, payload, false)).toBeNull();
    expect(() => createPartySnapshot('READ_ONLY_STAFF', demo('READ_ONLY_STAFF'), payload, false)).toThrow();
  });

  it('normalizeCustomerName trims and rejects blanks', () => {
    expect(normalizeCustomerName('  Gopal ')).toBe('Gopal');
    expect(normalizeCustomerName('   ')).toBeNull();
  });

  it('addPartyAliasSnapshot saves the alias and throws for staff', () => {
    const snap = demo();
    const id = snap.parties[0].id;
    expect(
      addPartyAliasSnapshot('PRIMARY_COUNTER', snap, id, 'sharmaji').parties.find((p) => p.id === id)?.aliases,
    ).toContain('sharmaji');
    expect(() => addPartyAliasSnapshot('READ_ONLY_STAFF', snap, id, 'x')).toThrow();
  });

  it('recordReceiptSnapshot adds the receipt, sync item and outbox row', () => {
    const snap = demo();
    const party = snap.parties[0];
    const out = recordReceiptSnapshot('PRIMARY_COUNTER', snap, {
      partyId: party.id,
      amount: 500,
      mode: 'CASH',
    } as never)!;
    expect(out.next.receipts[0]).toBe(out.receipt);
    expect(out.next.pendingReceipts).toHaveLength(1);
    expect(out.next.tallyOutbox).toHaveLength(1);
  });

  it('recordReceiptSnapshot returns null without a shop and throws for staff', () => {
    const payload = { partyId: 'x', amount: 1, mode: 'CASH' } as never;
    expect(recordReceiptSnapshot('PRIMARY_COUNTER', { ...demo(), shop: null }, payload)).toBeNull();
    expect(() => recordReceiptSnapshot('READ_ONLY_STAFF', demo('READ_ONLY_STAFF'), payload)).toThrow();
  });

  it('mergePartiesSnapshot removes the duplicate and throws for staff', () => {
    const snap = demo();
    const [a, b] = snap.parties;
    const out = mergePartiesSnapshot('PRIMARY_COUNTER', snap, a.id, b.id);
    expect(out.parties.find((p) => p.id === b.id)).toBeUndefined();
    expect(out.parties.find((p) => p.id === a.id)).toBeTruthy();
    expect(() => mergePartiesSnapshot('READ_ONLY_STAFF', snap, a.id, b.id)).toThrow();
  });

  it('dismissDuplicatePairSnapshot records the pair once, in either order', () => {
    const snap = demo();
    const first = dismissDuplicatePairSnapshot(snap, 'b', 'a')!;
    expect(first.dismissedDuplicatePairs).toEqual([duplicatePairKey('a', 'b')]);
    expect(dismissDuplicatePairSnapshot(first, 'a', 'b')).toBeNull();
    const second = dismissDuplicatePairSnapshot(first, 'a', 'c')!;
    expect(second.dismissedDuplicatePairs).toHaveLength(2);
  });
});

describe('actions/tally', () => {
  it('updateShopSettingsSnapshot merges the patch; null without a shop', () => {
    const snap = demo();
    const out = updateShopSettingsSnapshot(snap, { name: 'New Name' } as never)!;
    expect(out.shop?.name).toBe('New Name');
    expect(out.shop?.gstin).toBe(snap.shop?.gstin);
    expect(updateShopSettingsSnapshot({ ...snap, shop: null }, {} as never)).toBeNull();
  });

  const xml = `
    <ENVELOPE>
      <STOCKITEM NAME="Brand New Biscuit"></STOCKITEM>
      <STOCKITEM NAME="  "></STOCKITEM>
      <STOCKITEM NAME="BRAND NEW BISCUIT"></STOCKITEM>
      <LEDGER NAME="Gopal Traders"></LEDGER>
      <LEDGER NAME="Cash"></LEDGER>
      <LEDGER NAME="Sales"></LEDGER>
      <LEDGER NAME="PURCHASE"></LEDGER>
    </ENVELOPE>`;

  it('importTallyMastersOffline adds new items/parties and skips blanks, duplicates and cash/sales/purchase', () => {
    const snap = demo();
    const out = importTallyMastersOffline('PRIMARY_COUNTER', snap, xml)!;
    expect(out.items).toBe(1);
    expect(out.parties).toBe(1);
    expect(out.next.items).toHaveLength(snap.items.length + 1);
    expect(out.next.parties).toHaveLength(snap.parties.length + 1);
    expect(out.next.items[out.next.items.length - 1]).toMatchObject({
      name: 'Brand New Biscuit',
      tallyName: 'Brand New Biscuit',
      baseUnit: 'Pcs',
      gstSlab: 0,
    });
    expect(out.next.parties[out.next.parties.length - 1]).toMatchObject({ name: 'Gopal Traders' });
  });

  it('importTallyMastersOffline skips masters the shop already has (case-insensitive)', () => {
    const snap = demo();
    const existingItem = snap.items[0].tallyName;
    const existingParty = snap.parties[0].tallyName;
    const dup = `<STOCKITEM NAME="${existingItem.toUpperCase()}"/><LEDGER NAME="${existingParty.toLowerCase()}"/>`;
    const out = importTallyMastersOffline('PRIMARY_COUNTER', snap, dup)!;
    expect(out.items).toBe(0);
    expect(out.parties).toBe(0);
    expect(out.next.items).toHaveLength(snap.items.length);
    expect(out.next.parties).toHaveLength(snap.parties.length);
  });

  it('importTallyMastersOffline with no masters in the XML changes nothing', () => {
    const snap = demo();
    const out = importTallyMastersOffline('PRIMARY_COUNTER', snap, '<ENVELOPE/>')!;
    expect(out).toMatchObject({ items: 0, parties: 0 });
  });

  it('importTallyMastersOffline returns null without a shop and throws for staff when adding', () => {
    expect(importTallyMastersOffline('PRIMARY_COUNTER', { ...demo(), shop: null }, xml)).toBeNull();
    expect(() => importTallyMastersOffline('READ_ONLY_STAFF', demo('READ_ONLY_STAFF'), xml)).toThrow();
  });

  it('markOutboxExported flips only PENDING events to EXPORTED_XML', () => {
    const snap = demo();
    const events = [
      { id: 'a', status: 'PENDING' },
      { id: 'b', status: 'SYNCED' },
      { id: 'c', status: 'PENDING' },
    ] as never;
    const out = markOutboxExported({ ...snap, tallyOutbox: events });
    expect(out.tallyOutbox.map((e) => e.status)).toEqual(['EXPORTED_XML', 'SYNCED', 'EXPORTED_XML']);
    expect(markOutboxExported(snap).tallyOutbox).toEqual([]);
  });
});
