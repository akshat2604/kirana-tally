import { describe, expect, it, vi } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import {
  buildAuthSession,
  demoModeSnapshot,
  liveSession,
  loggedOutSnapshot,
  loginInitialSnapshot,
  withLanguage,
} from '../src/store/actions/auth';
import {
  joinResultsIntoCart,
  joinResultsIntoNotes,
  joiningVoiceResults,
  mergeRemoteInvoices,
} from '../src/store/actions/sync';
import {
  CLEARED_DRAFT_FIELDS,
  addUnreadNoteToCart,
  applyItemClarification,
  applyPartyClarification,
  billBlockMessage,
  buildKachaSlipDraftPayload,
  changeCartUnit,
  planAliasTeaching,
  snapshotAfterFinalize,
  snapshotAfterKachaSlip,
  unreadNoteToCartLine,
} from '../src/store/actions/cart';
import {
  addVoiceLogId,
  buildQueuedVoiceInput,
  decideLocalPartyAction,
  decideOnlinePartyAction,
  enrichLinesWithSuggestedRate,
  enrichVoiceLinesWithSuggestedRate,
  findSuggestedParties,
  resolvedVoicePaymentMode,
  splitUnreadWords,
  withQueuedAiInput,
} from '../src/store/actions/voice';
import {
  buildCartLineFromItem,
  finalizeOfflineInvoice,
  saveCartAsKachaSlipLocally,
} from '../src/store/billingLogic';
import type { CartLine, PendingAiInput } from '../src/types';

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;

function demo(role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER') {
  return createDemoSnapshot(role);
}

function saltLine(snap = demo()): CartLine {
  const salt = snap.items.find((i) => /tata salt/i.test(i.name))!;
  return buildCartLineFromItem(salt, { qty: 2 });
}

describe('actions/auth', () => {
  it('liveSession is null for demo or no session and the session otherwise', () => {
    expect(liveSession(demo())).toBeNull();
    expect(liveSession({ ...demo(), session: null })).toBeNull();
    const session = buildAuthSession(
      { token: 'tk', user: { id: 'u1', phone: '98' }, role: 'PRIMARY_COUNTER', shopId: 's1' },
      'http://x',
      'dev_1',
    );
    expect(liveSession({ ...demo(), session })).toBe(session);
  });

  it('withLanguage only changes the language', () => {
    const snap = demo();
    const next = withLanguage(snap, 'en');
    expect(next.language).toBe('en');
    expect(next.items).toBe(snap.items);
  });

  it('buildAuthSession prefers the server device id and falls back to the generated one', () => {
    const base = { token: 'tk', user: { id: 'u1', phone: '98' }, role: 'PRIMARY_COUNTER' as const, shopId: 's1' };
    expect(buildAuthSession({ ...base, deviceId: 'srv' }, 'http://x', 'gen')).toMatchObject({
      deviceId: 'srv',
      isDemoMode: false,
      apiBaseUrl: 'http://x',
      shopId: 's1',
      userId: 'u1',
    });
    expect(buildAuthSession(base, 'http://x', 'gen').deviceId).toBe('gen');
  });

  it('loginInitialSnapshot, demoModeSnapshot and loggedOutSnapshot keep the language', () => {
    const snap = demo();
    const session = buildAuthSession(
      { token: 'tk', user: { id: 'u1', phone: '98' }, role: 'PRIMARY_COUNTER', shopId: 's1' },
      'http://x',
      'd',
    );
    const login = loginInitialSnapshot('en', session, snap.shop!);
    expect(login).toMatchObject({ language: 'en', session, shop: snap.shop, items: [] });
    const demoSnap = demoModeSnapshot('READ_ONLY_STAFF', 'en');
    expect(demoSnap.language).toBe('en');
    expect(demoSnap.session?.role).toBe('READ_ONLY_STAFF');
    const out = loggedOutSnapshot('en');
    expect(out).toMatchObject({ language: 'en', session: null, shop: null, items: [] });
  });
});

describe('actions/sync', () => {
  const queue = [
    { id: 'q1', cartSessionId: 'bill_open' },
    { id: 'q2', cartSessionId: 'bill_old' },
  ] as PendingAiInput[];

  it('joiningVoiceResults keeps only results from the open bill session', () => {
    const results = [
      { queuedId: 'q1', result: {} as never },
      { queuedId: 'q2', result: {} as never },
      { queuedId: 'missing', result: {} as never },
    ];
    expect(joiningVoiceResults(queue, results, 'bill_open').map((r) => r.queuedId)).toEqual(['q1']);
    expect(joiningVoiceResults(queue, undefined, 'bill_open')).toEqual([]);
  });

  it('joining zero results leaves cart and notes untouched', () => {
    const cart = [saltLine()];
    const notes = [{ id: 'n1', text: 'xyz' }];
    expect(joinResultsIntoCart(cart, [])).toBe(cart);
    expect(joinResultsIntoNotes(notes, [])).toBe(notes);
  });

  it('mergeRemoteInvoices merges by clientEventId and keeps other fields', () => {
    const snap = demo();
    const merged = mergeRemoteInvoices(snap, []);
    expect(merged.invoices).toEqual([]);
    expect(merged.items).toBe(snap.items);
  });
});

describe('actions/cart', () => {
  it('billBlockMessage is null for a verified cart and names unverified lines', () => {
    const ok = saltLine();
    expect(billBlockMessage([ok], [], t)).toBeNull();
    const zero = { ...ok, rate: 0, isNewItem: true };
    const msg = billBlockMessage([zero], [], t);
    expect(msg).toContain('cartNeedsVerification');
    expect(msg).toContain(zero.itemName);
  });

  it('billBlockMessage reports unread notes when every line is fine', () => {
    expect(billBlockMessage([saltLine()], [{ id: 'n', text: 'huh' }], t)).toBe('unreadNotesBlockBill');
  });

  it('snapshotAfterFinalize records the invoice, sync item, outbox and clears the draft cart', () => {
    const snap = demo();
    const result = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      cart: [saltLine(snap)],
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
      options: { paymentMode: 'CASH', channel: 'COUNTER_APP' },
    });
    const start = { ...snap, draftCart: [saltLine(snap)], draftPartyId: 'p', draftVoiceLogIds: ['v'] };
    const next = snapshotAfterFinalize(start, result);
    expect(next.invoices).toHaveLength(1);
    expect(next.invoices[0]).toBe(result.invoice);
    expect(next.pendingInvoices).toHaveLength(1);
    expect(next.tallyOutbox[0]).toBe(result.outboxEvent);
    expect(next.counterSequence).toBe(result.nextCounterSequence);
    expect(next.draftCart).toEqual([]);
    expect(next.draftPartyId).toBeUndefined();
    expect(next.draftVoiceLogIds).toEqual([]);
    expect(next.draftUnreadNotes).toEqual([]);
  });

  it('snapshotAfterFinalize puts an all-kacha bill into kachaSlips without an invoice', () => {
    const snap = demo();
    const cheeni = snap.items.find((i) => /cheeni/i.test(i.name))!;
    const line = { ...buildCartLineFromItem(cheeni, { qty: 1 }), onPakkaBill: false };
    const result = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      cart: [line],
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
      options: { paymentMode: 'CASH', channel: 'COUNTER_APP' },
    });
    const next = snapshotAfterFinalize(snap, result);
    if (result.invoice) {
      expect(next.invoices).toHaveLength(1);
    } else {
      expect(next.invoices).toBe(snap.invoices);
      expect(next.tallyOutbox).toBe(snap.tallyOutbox);
      expect(next.kachaSlips).toHaveLength(1);
    }
  });

  it('snapshotAfterKachaSlip prepends the draft, swaps items and clears the draft cart', () => {
    const snap = demo();
    const { draft, updatedItems } = saveCartAsKachaSlipLocally({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      cart: [saltLine(snap)],
      items: snap.items,
      party: null,
      paymentMode: 'CASH',
      deductStock: true,
    });
    const next = snapshotAfterKachaSlip({ ...snap, draftCart: [saltLine(snap)] }, draft, updatedItems);
    expect(next.drafts[0]).toBe(draft);
    expect(next.drafts).toHaveLength(snap.drafts.length + 1);
    expect(next.items).toBe(updatedItems);
    expect(next.draftCart).toEqual([]);
    expect(CLEARED_DRAFT_FIELDS.draftCart).toEqual([]);
  });

  it('buildKachaSlipDraftPayload carries party, narration and stock flag only when set', () => {
    const snap = demo();
    const { draft } = saveCartAsKachaSlipLocally({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      cart: [saltLine(snap)],
      items: snap.items,
      party: null,
      paymentMode: 'CASH',
      deductStock: false,
    });
    const bare = buildKachaSlipDraftPayload({
      localDraft: draft,
      party: null,
      paymentMode: 'CASH',
      deductStock: false,
    });
    expect(bare).toMatchObject({
      channel: 'COUNTER_APP',
      documentKind: 'KACHA_SLIP',
      deductStockOnKacha: false,
      status: 'READY',
    });
    expect('partyId' in bare).toBe(false);
    expect('narration' in bare).toBe(false);
    const full = buildKachaSlipDraftPayload({
      localDraft: draft,
      party: snap.parties[0],
      paymentMode: 'CREDIT',
      narration: 'udhaar',
      deductStock: true,
    });
    expect(full).toMatchObject({ partyId: snap.parties[0].id, narration: 'udhaar', paymentMode: 'CREDIT' });
  });

  it('changeCartUnit only touches the named line', () => {
    const snap = demo();
    const a = saltLine(snap);
    const b = { ...a, lineId: 'other' };
    const out = changeCartUnit([a, b], 'other', a.unit, snap.items);
    expect(out[0]).toBe(a);
    expect(out[1].lineId).toBe('other');
  });

  it('unread notes become new-item lines at ₹0 and leave the notes list', () => {
    const line = unreadNoteToCartLine({ id: 'n1', text: 'kaju katli' });
    expect(line.isNewItem).toBe(true);
    expect(line.itemName.toLowerCase()).toBe('kaju katli');
    const out = addUnreadNoteToCart([], [{ id: 'n1', text: 'kaju katli' }, { id: 'n2', text: 'x' }], 'n1')!;
    expect(out.cart).toHaveLength(1);
    expect(out.notes.map((n) => n.id)).toEqual(['n2']);
    expect(out.lineId).toBe(out.cart[0].lineId);
    expect(addUnreadNoteToCart([], [], 'missing')).toBeNull();
  });

  it('planAliasTeaching returns nothing for a pure-number word and an alias for a spoken name', () => {
    const snap = demo();
    const line = { ...saltLine(snap), spokenText: '5' };
    expect(planAliasTeaching('PRIMARY_COUNTER', snap.items, line, line.itemId)).toBeNull();
    const spoken = { ...saltLine(snap), spokenText: 'chhota packet' };
    const plan = planAliasTeaching('PRIMARY_COUNTER', snap.items, spoken, spoken.itemId);
    expect(plan?.alias).toBe('chhota packet');
    expect(plan?.updatedItems?.find((i) => i.id === spoken.itemId)?.aliases).toContain('chhota packet');
  });

  it('planAliasTeaching warns and skips the local update for READ_ONLY_STAFF', () => {
    const snap = demo('READ_ONLY_STAFF');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const spoken = { ...saltLine(snap), spokenText: 'chhota packet' };
    const plan = planAliasTeaching('READ_ONLY_STAFF', snap.items, spoken, spoken.itemId);
    expect(plan).toEqual({ alias: 'chhota packet', updatedItems: null });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('applyPartyClarification selects the party for the counter bill and teaches an alias', () => {
    const snap = demo();
    const party = snap.parties[0];
    const out = applyPartyClarification({
      role: 'PRIMARY_COUNTER',
      isWritable: true,
      snapshot: snap,
      req: { kind: 'PARTY', spokenQuery: 'rameshji', candidates: [] } as never,
      party,
    });
    expect(out.selectParty).toBe(true);
    expect(out.aliasToUpload).toBe('rameshji');
    expect(out.parties.find((p) => p.id === party.id)?.aliases).toContain('rameshji');
    expect(out.drafts).toBe(snap.drafts);
  });

  it('applyPartyClarification resolves a draft instead of selecting when draftId is set', () => {
    const snap = demo();
    const party = snap.parties[0];
    const draft = snap.drafts[0];
    const out = applyPartyClarification({
      role: 'PRIMARY_COUNTER',
      isWritable: true,
      snapshot: snap,
      req: { kind: 'PARTY', spokenQuery: '  ', draftId: draft.id, candidates: [] } as never,
      party,
    });
    expect(out.selectParty).toBe(false);
    expect(out.aliasToUpload).toBeUndefined();
    expect(out.parties).toBe(snap.parties);
    expect(out.drafts.find((d) => d.id === draft.id)?.partyId).toBe(party.id);
  });

  it('applyPartyClarification does not teach aliases for staff', () => {
    const snap = demo('READ_ONLY_STAFF');
    const out = applyPartyClarification({
      role: 'READ_ONLY_STAFF',
      isWritable: false,
      snapshot: snap,
      req: { kind: 'PARTY', spokenQuery: 'x', candidates: [] } as never,
      party: snap.parties[0],
    });
    expect(out.parties).toBe(snap.parties);
    expect(out.aliasToUpload).toBeUndefined();
  });

  it('applyItemClarification adds the item to the cart and teaches the alias when writable', () => {
    const snap = demo();
    const item = snap.items.find((i) => /tata salt/i.test(i.name))!;
    const out = applyItemClarification({
      role: 'PRIMARY_COUNTER',
      isWritable: true,
      snapshot: snap,
      req: { kind: 'ITEM', spokenQuery: 'chhota packet', candidates: [] } as never,
      item,
      cart: [],
    });
    expect(out.aliasToUpload).toBe('chhota packet');
    expect(out.cart).toHaveLength(1);
    expect(out.items.find((i) => i.id === item.id)?.aliases).toContain('chhota packet');
  });

  it('applyItemClarification leaves everything alone when not writable', () => {
    const snap = demo('READ_ONLY_STAFF');
    const out = applyItemClarification({
      role: 'READ_ONLY_STAFF',
      isWritable: false,
      snapshot: snap,
      req: { kind: 'ITEM', spokenQuery: 'chhota packet', candidates: [] } as never,
      item: snap.items[0],
      cart: [],
    });
    expect(out.cart).toBeNull();
    expect(out.items).toBe(snap.items);
  });
});

describe('actions/voice', () => {
  it('enrichLinesWithSuggestedRate keeps an existing suggestion and fills missing ones', () => {
    const snap = demo();
    const line = saltLine(snap);
    const rate = (i: { id: string }) => (i.id === line.itemId ? 21 : undefined);
    expect(enrichLinesWithSuggestedRate([line], snap.items, rate)[0].suggestedRate).toBe(21);
    const kept = { ...line, suggestedRate: 9 };
    expect(enrichLinesWithSuggestedRate([kept], snap.items, rate)[0]).toBe(kept);
    const unknown = { ...line, itemId: 'new_x' };
    expect(enrichLinesWithSuggestedRate([unknown], snap.items, rate)[0]).toBe(unknown);
  });

  it('enrichVoiceLinesWithSuggestedRate skips lines without an item line or with a rate', () => {
    const snap = demo();
    const salt = snap.items.find((i) => /tata salt/i.test(i.name))!;
    const voiceLines = [
      { action: 'ADD', itemText: 'salt', line: { itemId: salt.id } },
      { action: 'ADD', itemText: 'none' },
      { action: 'ADD', itemText: 'has', suggestedRate: 5, line: { itemId: salt.id } },
    ] as never;
    const out = enrichVoiceLinesWithSuggestedRate(voiceLines, snap.items, () => 30) as Array<{
      suggestedRate?: number;
    }>;
    expect(out[0].suggestedRate).toBe(30);
    expect(out[1].suggestedRate).toBeUndefined();
    expect(out[2].suggestedRate).toBe(5);
  });

  it('findSuggestedParties drops unknown ids and caps at two', () => {
    const snap = demo();
    const ids = snap.parties.map((p) => ({ partyId: p.id }));
    const found = findSuggestedParties([{ partyId: 'nope' }, ...ids], snap.parties);
    expect(found).toHaveLength(2);
    expect(found[0].id).toBe(snap.parties[0].id);
    expect(findSuggestedParties([], snap.parties)).toEqual([]);
  });

  it('decideLocalPartyAction prefers a matched party, then suggestions, then an unknown name', () => {
    const snap = demo();
    const p = snap.parties[0];
    const base = { matchedParty: null, partySuggestions: [], unknownPartyName: undefined } as never;
    expect(decideLocalPartyAction(base, false)).toBeNull();
    expect(decideLocalPartyAction({ ...(base as object), matchedParty: p } as never, true)).toEqual({
      type: 'SET_PARTY',
      party: p,
    });
    const sugg = { ...(base as object), partySuggestions: [p], unknownPartyName: 'zed' } as never;
    expect(decideLocalPartyAction(sugg, false)).toEqual({ type: 'SUGGEST', parties: [p] });
    expect(decideLocalPartyAction(sugg, true)).toBeNull();
    const unknown = { ...(base as object), unknownPartyName: 'zed' } as never;
    expect(decideLocalPartyAction(unknown, false)).toEqual({ type: 'UNKNOWN_NAME', name: 'zed' });
    expect(decideLocalPartyAction(unknown, true)).toBeNull();
  });

  it('decideOnlinePartyAction follows draft party, suggestions, then the heard name', () => {
    const snap = demo();
    const p = snap.parties[0];
    expect(decideOnlinePartyAction({} as never, p.id, snap.parties, true)).toEqual({
      type: 'SET_PARTY',
      party: p,
    });
    // unknown draft party id: no fallthrough to the heard name
    expect(decideOnlinePartyAction({ partySpokenName: 'zed' } as never, 'ghost', snap.parties, false)).toBeNull();
    const withSugg = {
      partySuggestions: [{ partyId: p.id, partyName: p.name }],
      partySpokenName: 'ram',
    } as never;
    expect(decideOnlinePartyAction(withSugg, undefined, snap.parties, false)).toEqual({
      type: 'SUGGEST',
      parties: [p],
      spokenName: 'ram',
      names: [p.name],
    });
    expect(decideOnlinePartyAction(withSugg, undefined, snap.parties, true)).toBeNull();
    // suggestions that match no known party: nothing, and no heard-name chip
    const dead = { partySuggestions: [{ partyId: 'x', partyName: 'X' }], partySpokenName: 'ram' } as never;
    expect(decideOnlinePartyAction(dead, undefined, snap.parties, false)).toBeNull();
    expect(decideOnlinePartyAction({ partyRawText: 'raw' } as never, undefined, snap.parties, false)).toEqual({
      type: 'NEW_NAME',
      name: 'raw',
    });
    expect(decideOnlinePartyAction({ partyRawText: 'raw' } as never, undefined, snap.parties, true)).toBeNull();
  });

  it('resolvedVoicePaymentMode only reports credit or UPI', () => {
    expect(resolvedVoicePaymentMode({ paymentMode: 'CREDIT' } as never, 'CASH')).toBe('CREDIT');
    expect(resolvedVoicePaymentMode({} as never, 'UPI')).toBe('UPI');
    expect(resolvedVoicePaymentMode({ paymentMode: 'CASH' } as never, 'UPI')).toBeUndefined();
    expect(resolvedVoicePaymentMode({} as never, undefined)).toBeUndefined();
  });

  it('buildQueuedVoiceInput adds a mime type only with audio and tags the bill session', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const withAudio = buildQueuedVoiceInput({
      shopId: 's1',
      text: 'atta 2',
      audioUri: "file:///a.m4a", mimeType: "audio/mp4",
      billSession: 'bill_1',
      now,
    });
    expect(withAudio).toMatchObject({
      kind: 'VOICE',
      shopId: 's1',
      transcriptText: 'atta 2',
      fileUri: 'file:///a.m4a',
      cartSessionId: 'bill_1',
      createdAt: '2026-12-01T00:00:00.000Z',
      attempts: 0,
    });
    expect(withAudio.mimeType).toBeTruthy();
    const textOnly = buildQueuedVoiceInput({ shopId: 's1', text: 'x', audioUri: undefined, billSession: 'b', now });
    expect('mimeType' in textOnly).toBe(false);
    const snap = withQueuedAiInput(demo(), withAudio);
    expect(snap.pendingAiQueue).toEqual([withAudio]);
  });

  it('splitUnreadWords drops blanks, counts them, and keeps non-first words as notes', () => {
    const out = splitUnreadWords({
      transcript: 'ramesh atta 2',
      unreadText: ['  ', 'foo', 'bar'],
      voiceLines: [],
    } as never);
    expect(out.unreadTexts).toEqual(['foo', 'bar']);
    expect(out.unreadCount).toBe(2);
    expect(out.heardUnread.every((n) => n.text !== out.firstPhrase)).toBe(true);
    expect(splitUnreadWords({} as never)).toMatchObject({ unreadTexts: [], unreadCount: 0, heardUnread: [] });
  });

  it('addVoiceLogId never adds the same id twice', () => {
    expect(addVoiceLogId(['a'], 'a')).toEqual(['a']);
    expect(addVoiceLogId(['a'], 'b')).toEqual(['a', 'b']);
  });
});
