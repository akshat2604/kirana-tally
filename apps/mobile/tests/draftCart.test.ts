import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { buildCartLineFromItem } from '../src/store/billingLogic';
import { draftSnapshotMatches, restoreDraftCart } from '../src/store/draftCart';
import type { AppPersistedSnapshot, CartLine } from '../src/types';

function demoWithDraft(): { snap: AppPersistedSnapshot; lineA: CartLine; party: AppPersistedSnapshot['parties'][number] } {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  const item = snap.items[0];
  const party = snap.parties[0];
  if (!item || !party) throw new Error('demo data missing');
  const lineA = buildCartLineFromItem(item, { qty: 2 });
  return { snap, lineA, party };
}

describe('restoreDraftCart', () => {
  it('restores cart, party and payment mode saved in the snapshot', () => {
    const { snap, lineA, party } = demoWithDraft();
    const restored = restoreDraftCart({
      ...snap,
      draftCart: [lineA],
      draftPartyId: party.id,
      draftPaymentMode: 'UPI',
    });

    expect(restored.cart).toEqual([lineA]);
    expect(restored.party?.id).toBe(party.id);
    expect(restored.paymentMode).toBe('UPI');
  });

  it('drops a party that no longer exists and defaults the payment mode to CASH', () => {
    const { snap, lineA } = demoWithDraft();
    const restored = restoreDraftCart({
      ...snap,
      draftCart: [lineA],
      draftPartyId: 'party-does-not-exist',
      draftPaymentMode: 'NOT_A_MODE' as AppPersistedSnapshot['draftPaymentMode'],
    });

    expect(restored.party).toBeNull();
    expect(restored.paymentMode).toBe('CASH');
    expect(restored.cart).toHaveLength(1);
  });

  it('drops lines whose catalog item is gone, but keeps provisional new_ voice items', () => {
    const { snap, lineA } = demoWithDraft();
    const orphan: CartLine = { ...lineA, lineId: 'line-orphan', itemId: 'item-deleted-from-catalog' };
    const provisional: CartLine = {
      ...lineA,
      lineId: 'line-new',
      itemId: 'new_mystery_masala',
      itemName: 'Mystery Masala',
      isNewItem: true,
    };

    const restored = restoreDraftCart({ ...snap, draftCart: [lineA, orphan, provisional] });

    expect(restored.cart.map((l) => l.lineId)).toEqual([lineA.lineId, 'line-new']);
  });

  it('drops malformed lines and treats a missing draftCart as an empty cart', () => {
    const { snap, lineA } = demoWithDraft();
    const broken = { lineId: 'bad', itemId: lineA.itemId } as unknown as CartLine;
    const restored = restoreDraftCart({ ...snap, draftCart: [broken, null as unknown as CartLine, lineA] });
    expect(restored.cart).toEqual([lineA]);

    const empty = restoreDraftCart({ ...snap, draftCart: undefined });
    expect(empty).toEqual({
      cart: [],
      party: null,
      paymentMode: 'CASH',
      voiceLogIds: [],
      unreadNotes: [],
    });
  });

  it('restores the voice-log ids of the in-progress bill and ignores junk entries', () => {
    const { snap } = demoWithDraft();
    const restored = restoreDraftCart({
      ...snap,
      draftVoiceLogIds: ['vl-1', '', 42 as unknown as string, 'vl-2'],
    });
    expect(restored.voiceLogIds).toEqual(['vl-1', 'vl-2']);
  });
});

describe('draftSnapshotMatches', () => {
  it('matches an unset draft against an empty cart, no party and CASH', () => {
    const { snap } = demoWithDraft();
    expect(draftSnapshotMatches(snap, [], undefined, 'CASH')).toBe(true);
  });

  it('detects a changed cart, party or payment mode', () => {
    const { snap, lineA, party } = demoWithDraft();
    const saved = { ...snap, draftCart: [lineA], draftPartyId: party.id, draftPaymentMode: 'CASH' as const };

    expect(draftSnapshotMatches(saved, [lineA], party.id, 'CASH')).toBe(true);
    expect(draftSnapshotMatches(saved, [], party.id, 'CASH')).toBe(false);
    expect(draftSnapshotMatches(saved, [lineA], undefined, 'CASH')).toBe(false);
    expect(draftSnapshotMatches(saved, [lineA], party.id, 'UPI')).toBe(false);
  });

  it('detects a changed voice-log id list', () => {
    const { snap, lineA } = demoWithDraft();
    const saved = { ...snap, draftCart: [lineA], draftVoiceLogIds: ['vl-1'] };
    expect(draftSnapshotMatches(saved, [lineA], undefined, 'CASH', ['vl-1'])).toBe(true);
    expect(draftSnapshotMatches(saved, [lineA], undefined, 'CASH', ['vl-1', 'vl-2'])).toBe(false);
  });
});
