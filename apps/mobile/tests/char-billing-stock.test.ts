import { describe, expect, it } from 'vitest';
import {
  ReadOnlyStaffError,
  addItemAliasLocally,
  addPartyAliasLocally,
  applyMergeItemsLocally,
  applyMergePartiesLocally,
  applyStockInLocally,
  buildCartLineFromItem,
  cartToVoiceContext,
  createPartyLocally,
  findItemByBarcode,
  resolveDraftParty,
  updateCartLineQty,
} from '../src/store/billingLogic';
import { createDemoDrafts, createDemoSnapshot } from '../src/data/demoShop';
import type { PartyWithLive, StockItemWithLive } from '../src/types';

// Characterization tests for billingLogic.ts branches with no coverage before Phase 0.
// Each case asserts what the code does today; see the drift/bug list in the Phase 0 report.

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

describe('characterization: cart quantity and voice context', () => {
  // characterization: current behaviour, see drift/bug list
  it('updateCartLineQty adds delta, drops the line at zero or below, and clears overrideLineTotal', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const line = buildCartLineFromItem(cheeni, { rupeeAmount: 50 });
    const cart = [line];
    const up = updateCartLineQty(cart, line.lineId, 1);
    expect(up).toHaveLength(1);
    expect(up[0]!.qty).toBeCloseTo(line.qty + 1, 3);
    expect(up[0]!.overrideLineTotal).toBeUndefined();
    expect(updateCartLineQty(cart, line.lineId, -line.qty)).toHaveLength(0);
    expect(updateCartLineQty(cart, line.lineId, -999)).toHaveLength(0);
  });

  // characterization: current behaviour, see drift/bug list
  it('updateCartLineQty leaves other lines untouched and sets a note only for converted units', () => {
    const { items } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const atta = items.find((i) => (i.alternateUnits ?? []).length > 0)!;
    const a = buildCartLineFromItem(maggi, { qty: 1 });
    const b = buildCartLineFromItem(atta, { qty: 1, unit: atta.alternateUnits![0]!.unit });
    const out = updateCartLineQty([a, b], b.lineId, 1);
    expect(out[0]).toBe(a);
    expect(out[1]!.qty).toBe(2);
    expect(out[1]!.note).toBe(`2 ${out[1]!.unit} = ${out[1]!.baseQty} ${out[1]!.baseUnit}`);
    const plain = updateCartLineQty([a], a.lineId, 1);
    expect(plain[0]!.note).toBeUndefined();
  });

  // characterization: current behaviour, see drift/bug list
  it('cartToVoiceContext maps only itemId, itemName, qty and unit', () => {
    const { items } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const line = buildCartLineFromItem(maggi, { qty: 2 });
    expect(cartToVoiceContext([line])).toEqual([
      { itemId: maggi.id, itemName: maggi.name, qty: 2, unit: line.unit },
    ]);
    expect(cartToVoiceContext([])).toEqual([]);
  });
});

describe('characterization: barcode lookup', () => {
  // characterization: current behaviour, see drift/bug list
  it('matches an item barcode case-insensitively and an alternate-unit barcode with its factor and price', () => {
    const { items } = demo();
    const atta = items.find((i) => (i.alternateUnits ?? []).length > 0)!;
    const alt = atta.alternateUnits![0]!;
    const tagged: StockItemWithLive[] = items.map((i) =>
      i.id === atta.id
        ? {
            ...i,
            barcode: 'ABC123',
            alternateUnits: [{ ...alt, barcode: 'PACK999' }],
          }
        : i,
    );
    const base = findItemByBarcode(' abc123 ', tagged);
    expect(base).toMatchObject({ unit: atta.baseUnit, conversionFactor: 1 });
    expect(base!.item.id).toBe(atta.id);
    const pack = findItemByBarcode('pack999', tagged);
    expect(pack).toMatchObject({ unit: alt.unit, conversionFactor: alt.conversionFactor, rate: alt.sellingPrice });
  });

  // characterization: current behaviour, see drift/bug list
  it('returns null for blank or unknown codes', () => {
    const { items } = demo();
    expect(findItemByBarcode('   ', items)).toBeNull();
    expect(findItemByBarcode('no-such-code', items)).toBeNull();
  });
});

describe('characterization: stock-in and alias teaching', () => {
  // characterization: current behaviour, see drift/bug list
  it('applyStockInLocally converts the unit to base units and adds to liveStock; refuses read-only and unknown items', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const res = applyStockInLocally('PRIMARY_COUNTER', items, cheeni.id, 2);
    expect(res.addedBaseQty).toBe(2);
    expect(res.updatedItems.find((i) => i.id === cheeni.id)!.liveStock).toBeCloseTo(cheeni.liveStock + 2, 3);
    expect(() => applyStockInLocally('PRIMARY_COUNTER', items, 'missing', 1)).toThrow('Stock item missing not found');
    expect(() => applyStockInLocally('READ_ONLY_STAFF', items, cheeni.id, 1)).toThrow(ReadOnlyStaffError);
  });

  // characterization: current behaviour, see drift/bug list
  it('addItemAliasLocally trims, ignores blanks, dedupes case-insensitively and leaves other items alone', () => {
    const { items } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const once = addItemAliasLocally('PRIMARY_COUNTER', items, maggi.id, '  Noodles  ');
    const added = once.find((i) => i.id === maggi.id)!;
    expect(added.aliases.at(-1)).toBe('Noodles');
    const twice = addItemAliasLocally('PRIMARY_COUNTER', once, maggi.id, 'noodles');
    expect(twice.find((i) => i.id === maggi.id)!.aliases.filter((a) => a.toLowerCase() === 'noodles')).toHaveLength(1);
    expect(addItemAliasLocally('PRIMARY_COUNTER', items, maggi.id, '   ')).toEqual(items);
    expect(() => addItemAliasLocally('READ_ONLY_STAFF', items, maggi.id, 'x')).toThrow(ReadOnlyStaffError);
  });

  // characterization: current behaviour, see drift/bug list
  it('addPartyAliasLocally follows the same trim and dedupe rules for parties', () => {
    const { parties } = demo();
    const p = parties[0]!;
    const out = addPartyAliasLocally('PRIMARY_COUNTER', parties, p.id, ' Bhai ');
    expect(out.find((x) => x.id === p.id)!.aliases.at(-1)).toBe('Bhai');
    expect(addPartyAliasLocally('PRIMARY_COUNTER', out, p.id, 'BHAI').find((x) => x.id === p.id)!.aliases.filter((a) => a === 'Bhai')).toHaveLength(1);
    expect(addPartyAliasLocally('PRIMARY_COUNTER', parties, p.id, '')).toEqual(parties);
  });

  // characterization: current behaviour, see drift/bug list
  it('createPartyLocally trims, uppercases GSTIN and drops blank optional fields', () => {
    const party = createPartyLocally('PRIMARY_COUNTER', 'shop_x', {
      name: '  Ram  ',
      role: 'CUSTOMER',
      phone: '   ',
      gstin: ' 08abcde1234f1z5 ',
      openingBalance: 10.005,
      aliases: [' r ', ''],
    } as Parameters<typeof createPartyLocally>[2]);
    expect(party).toMatchObject({ name: 'Ram', tallyName: 'Ram', gstin: '08ABCDE1234F1Z5', aliases: ['r'] });
    expect(party).not.toHaveProperty('phone');
    expect(party.liveBalance).toBe(party.openingBalance);
  });
});

describe('characterization: merges and draft party', () => {
  // characterization: current behaviour, see drift/bug list
  it('applyMergeItemsLocally removes the duplicate and sums live stock onto the primary', () => {
    const { items } = demo();
    const [primary, duplicate] = items;
    const res = applyMergeItemsLocally('PRIMARY_COUNTER', items, primary!.id, duplicate!.id);
    expect(res.updatedItems.find((i) => i.id === duplicate!.id)).toBeUndefined();
    expect(res.updatedItems.find((i) => i.id === primary!.id)!.liveStock).toBeCloseTo(
      primary!.liveStock + duplicate!.liveStock,
      3,
    );
    expect(() => applyMergeItemsLocally('PRIMARY_COUNTER', items, 'nope', duplicate!.id)).toThrow(
      'Both primary and duplicate items must exist',
    );
    expect(() => applyMergeItemsLocally('READ_ONLY_STAFF', items, primary!.id, duplicate!.id)).toThrow(ReadOnlyStaffError);
  });

  // characterization: current behaviour, see drift/bug list
  it('applyMergePartiesLocally removes the duplicate and sums balances onto the primary', () => {
    const { parties } = demo();
    const [primary, duplicate] = parties as [PartyWithLive, PartyWithLive];
    const res = applyMergePartiesLocally('PRIMARY_COUNTER', parties, primary.id, duplicate.id);
    expect(res.updatedParties.find((p) => p.id === duplicate.id)).toBeUndefined();
    expect(res.updatedParties.find((p) => p.id === primary.id)!.liveBalance).toBeCloseTo(
      primary.liveBalance + duplicate.liveBalance,
      2,
    );
    expect(() => applyMergePartiesLocally('PRIMARY_COUNTER', parties, primary.id, 'nope')).toThrow(
      'Both primary and duplicate parties must exist',
    );
  });

  // characterization: current behaviour, see drift/bug list
  it('resolveDraftParty sets READY when the draft has lines and no kacha clarification, else PENDING_CLARIFICATION', () => {
    const { items, parties } = demo();
    const draft = createDemoDrafts(items)[0]!;
    const ready = resolveDraftParty(
      { ...draft, lines: [buildCartLineFromItem(items[0]!, { qty: 1 })].map((l) => ({ ...l })) as typeof draft.lines, kachaBillResult: undefined },
      parties[0]!,
    );
    expect(ready).toMatchObject({ partyId: parties[0]!.id, partyName: parties[0]!.name, status: 'READY' });
    const empty = resolveDraftParty({ ...draft, lines: [], kachaBillResult: undefined }, parties[0]!);
    expect(empty.status).toBe('PENDING_CLARIFICATION');
    expect(empty.partyCandidateIds).toBeUndefined();
  });
});
