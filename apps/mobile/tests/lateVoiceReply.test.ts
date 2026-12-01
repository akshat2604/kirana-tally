// A reply that arrives after the bill on screen changed must not land on the new bill.
import { describe, expect, it, vi } from 'vitest';
import type { AppPersistedSnapshot, CartLine, UnreadNote } from '../src/types';
import { createEmptySnapshot } from '../src/db/storage';
import { useVoiceActions } from '../src/store/hooks/useVoiceActions';
import type { StoreCore } from '../src/store/hooks/types';

vi.mock('react', () => ({ useCallback: (fn: unknown) => fn, useRef: (v: unknown) => ({ current: v }) }));
vi.mock('../src/services/audioFile', () => ({
  audioMimeTypeForUri: () => 'audio/mp4',
  readFileBase64: async () => 'AAAA',
}));

const line = (itemId: string) => ({
  lineId: itemId, itemId, itemName: itemId, qty: 2, unit: 'Kg', baseUnit: 'Kg',
  conversionFactor: 1, baseQty: 2, rate: 40, isTaxInclusive: true, gstSlab: 5, onPakkaBill: true,
}) as unknown as CartLine;

const draft = { id: 'draft_1', status: 'PENDING', lines: [line('sugar')], paymentMode: 'CASH' };

function setup(parseVoice: () => Promise<unknown>) {
  const state = {
    snapshot: {
      ...createEmptySnapshot(),
      session: { shopId: 's1', isDemoMode: false },
    } as unknown as AppPersistedSnapshot,
    cart: [] as CartLine[],
    notes: [] as UnreadNote[],
    deleted: [] as string[],
    toasts: [] as string[],
    party: null as unknown,
  };
  const apply = <T>(v: T | ((p: T) => T), prev: T): T => (typeof v === 'function' ? (v as (p: T) => T)(prev) : v);
  const billSessionRef = { current: 'bill_first' };
  const core = {
    get snapshot() { return state.snapshot; },
    cart: state.cart,
    cartRef: { get current() { return state.cart; } },
    setCart: (v: never) => { state.cart = apply(v, state.cart); },
    setUnreadNotes: (v: never) => { state.notes = apply(v, state.notes); },
    setVoiceLogIds: () => {},
    setSelectedParty: (p: unknown) => { state.party = p; },
    selectedPartyRef: { current: null },
    setSuggestedParties: () => {},
    setSuggestedCustomerName: () => {},
    setPaymentMode: () => {},
    setActiveClarification: () => {},
    billSessionRef,
    setSnapshot: (v: never) => { state.snapshot = apply(v, state.snapshot); },
    persistSnapshot: (next: AppPersistedSnapshot) => { state.snapshot = next; },
    storageRef: { current: { saveSnapshot: async () => {} } },
    apiRef: { current: { parseVoice, deleteDraft: async (_s: string, id: string) => { state.deleted.push(id); } } },
    isOnline: true,
    guardWrite: () => true,
    getItemSuggestedRate: () => undefined,
    showToast: (m: string) => { state.toasts.push(m); },
    t: (key: string) => key,
  } as unknown as StoreCore;
  const { applyVoiceOrQuickText } = useVoiceActions(core);
  return { state, billSessionRef, send: () => applyVoiceOrQuickText('', { audioUri: 'file:///a.m4a' }) };
}

const addReply = {
  draft,
  voiceLogId: 'vl1',
  voiceLines: [{ action: 'ADD', line: line('sugar'), rawText: 'cheeni 2 kilo', itemText: 'cheeni' }],
  unreadText: ['ramesh wala'],
  transcript: 'cheeni 2 kilo ramesh wala',
};

describe('voice reply after the bill changed', () => {
  it('still applies to the bill it was recorded on', async () => {
    const t = setup(async () => addReply);
    await t.send();
    expect(t.state.cart.map((l) => l.itemId)).toContain('sugar');
    expect(t.state.deleted).toEqual(['draft_1']);
  });

  it('leaves the new bill alone and keeps the recording in Orders with the unread words', async () => {
    const t = setup(async () => {
      t.billSessionRef.current = 'bill_second';
      return addReply;
    });
    await t.send();
    expect(t.state.cart).toEqual([]);
    expect(t.state.notes).toEqual([]);
    expect(t.state.deleted).toEqual([]);
    expect(t.state.snapshot.drafts.map((d) => d.id)).toEqual(['draft_1']);
    const edit = t.state.snapshot.draftEdits?.['draft_1'];
    expect(edit?.cart.map((l) => l.itemId)).toEqual(['sugar']);
    expect(edit?.unreadNotes.map((n) => n.text)).toEqual(['ramesh wala']);
    expect(edit?.voiceLogIds).toEqual(['vl1']);
    expect(t.state.toasts).toContain('lateVoiceSavedToast');
  });

  it('does not keep a correction-only reply, and says it was not applied', async () => {
    const t = setup(async () => {
      t.billSessionRef.current = 'bill_second';
      return { draft: { ...draft, lines: [] }, voiceLines: [{ action: 'REMOVE', itemText: 'maggi' }] };
    });
    await t.send();
    expect(t.state.snapshot.drafts).toEqual([]);
    expect(t.state.deleted).toEqual(['draft_1']);
    expect(t.state.toasts).toContain('lateVoiceNotAppliedToast');
  });

  it('queues a failed request under the bill it was recorded on', async () => {
    const t = setup(async () => {
      t.billSessionRef.current = 'bill_second';
      throw new Error('network');
    });
    await t.send();
    expect(t.state.snapshot.pendingAiQueue.map((q) => q.cartSessionId)).toEqual(['bill_first']);
  });
});
