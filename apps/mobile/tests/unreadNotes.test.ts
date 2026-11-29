import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { buildCartLineFromItem, canMakeBill } from '../src/store/billingLogic';
import { draftSnapshotMatches, restoreDraftCart } from '../src/store/draftCart';
import type { UnreadNote } from '../src/types';

const note: UnreadNote = { id: 'u1', text: '5 kilo atta' };

function demoLine() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  const item = snap.items[0];
  if (!item) throw new Error('demo data missing');
  return { snap, line: buildCartLineFromItem(item, { qty: 2 }) };
}

describe('canMakeBill with unread notes', () => {
  it('blocks the bill while a "Not understood" note is open', () => {
    const { line } = demoLine();
    expect(canMakeBill([line], [note])).toBe(false);
  });

  it('allows the bill once every note is fixed or dismissed', () => {
    const { line } = demoLine();
    expect(canMakeBill([line], [])).toBe(true);
  });

  it('still blocks on an unverified new item even with no notes', () => {
    const { line } = demoLine();
    expect(canMakeBill([{ ...line, isNewItem: true, verified: false }], [])).toBe(false);
  });
});

describe('unread notes in the persisted draft', () => {
  it('restores notes saved with the draft cart', () => {
    const { snap, line } = demoLine();
    const restored = restoreDraftCart({ ...snap, draftCart: [line], draftUnreadNotes: [note] });
    expect(restored.unreadNotes).toEqual([note]);
  });

  it('drops malformed notes', () => {
    const { snap } = demoLine();
    const restored = restoreDraftCart({
      ...snap,
      draftUnreadNotes: [note, { id: 3, text: null } as unknown as UnreadNote],
    });
    expect(restored.unreadNotes).toEqual([note]);
  });

  it('defaults to no notes for older snapshots', () => {
    const { snap } = demoLine();
    expect(restoreDraftCart(snap).unreadNotes).toEqual([]);
  });

  it('sees a change in notes as a change in the draft', () => {
    const { snap, line } = demoLine();
    const withNote = { ...snap, draftCart: [line], draftUnreadNotes: [note] };
    expect(draftSnapshotMatches(withNote, [line], undefined, 'CASH', [], [])).toBe(false);
    expect(draftSnapshotMatches(withNote, [line], undefined, 'CASH', [], [note])).toBe(true);
  });
});
