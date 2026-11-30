import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import {
  addDemoKachaSlipSnapshot,
  applyConfirmDraftOffline,
  applyConfirmDraftOnline,
  approveDraftGstSnapshot,
  buildDraftConfirmPatch,
  buildLocalPhotoDraft,
  DEFAULT_KACHA_SAMPLE_TEXT,
  discardDraftSnapshot,
  draftToCartState,
  resolveDraftCustomerSnapshot,
  tagKachaHintSnapshot,
  updateDraftFieldsSnapshot,
  withRemotePhotoDraft,
} from '../src/store/actions/drafts';
import {
  addPendingCaptureSnapshot,
  removePendingCaptureSnapshot,
  retryPendingCaptureSnapshot,
  startNewKachaBatchSnapshot,
} from '../src/store/actions/kachaBatch';
import { confirmDraftLocally, saveCartAsKachaSlipLocally, buildCartLineFromItem } from '../src/store/billingLogic';
import type { MobileDraft } from '../src/types';

function demo(role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER') {
  return createDemoSnapshot(role);
}

function waDraft(snap = demo()): MobileDraft {
  return snap.drafts.find((d) => d.id === 'draft_wa_demo_01')!;
}

describe('actions/drafts: customer, GST, hints, fields', () => {
  it('resolveDraftCustomerSnapshot sets the draft party and teaches an alias only when asked', () => {
    const snap = demo();
    const draft = waDraft(snap);
    const party = snap.parties[0];
    const plain = resolveDraftCustomerSnapshot('PRIMARY_COUNTER', snap, draft.id, party);
    expect(plain.parties).toBe(snap.parties);
    expect(plain.drafts.find((d) => d.id === draft.id)).toMatchObject({
      partyId: party.id,
      partyName: party.name,
      status: 'READY',
    });
    const taught = resolveDraftCustomerSnapshot('PRIMARY_COUNTER', snap, draft.id, party, 'sharma ji');
    expect(taught.parties.find((p) => p.id === party.id)?.aliases).toContain('sharma ji');
  });

  it('resolveDraftCustomerSnapshot with an alias throws for READ_ONLY_STAFF', () => {
    const snap = demo('READ_ONLY_STAFF');
    expect(() =>
      resolveDraftCustomerSnapshot('READ_ONLY_STAFF', snap, waDraft(snap).id, snap.parties[0], 'x'),
    ).toThrow();
  });

  it('resolveDraftCustomerSnapshot for a missing draft changes no draft', () => {
    const snap = demo();
    const out = resolveDraftCustomerSnapshot('PRIMARY_COUNTER', snap, 'ghost', snap.parties[0]);
    expect(out.drafts).toEqual(snap.drafts);
  });

  it('approveDraftGstSnapshot changes only the targeted draft line', () => {
    const snap = demo();
    const draft = waDraft(snap);
    const out = approveDraftGstSnapshot(snap, draft.id, 0, 18);
    const changed = out.drafts.find((d) => d.id === draft.id)!;
    expect(changed.lines[0].gstSlab).toBe(18);
    expect(changed.lines[1]).toEqual(draft.lines[1]);
    expect(out.drafts.filter((d) => d.id !== draft.id)).toEqual(snap.drafts.filter((d) => d.id !== draft.id));
  });

  it('tagKachaHintSnapshot leaves other drafts alone and tolerates a missing draft', () => {
    const snap = demo();
    const same = tagKachaHintSnapshot(snap, 'ghost', 0, { itemId: 'x' } as never);
    expect(same.drafts).toEqual(snap.drafts);
  });

  it('updateDraftFieldsSnapshot merges the patch into one draft', () => {
    const snap = demo();
    const draft = waDraft(snap);
    const out = updateDraftFieldsSnapshot(snap, draft.id, { paymentMode: 'UPI', walkIn: true });
    expect(out.drafts.find((d) => d.id === draft.id)).toMatchObject({ paymentMode: 'UPI', walkIn: true });
    expect(updateDraftFieldsSnapshot(snap, 'ghost', { walkIn: true }).drafts).toEqual(snap.drafts);
  });

  it('buildDraftConfirmPatch includes party and walk-in only when present', () => {
    const draft = waDraft();
    const bare = buildDraftConfirmPatch({ ...draft, partyId: undefined, walkIn: false });
    expect(bare).toMatchObject({ status: 'READY', clarificationMeta: {}, lines: draft.lines });
    expect('partyId' in bare).toBe(false);
    expect('walkIn' in bare).toBe(false);
    const full = buildDraftConfirmPatch({ ...draft, partyId: 'p1', partyName: 'P', walkIn: true });
    expect(full).toMatchObject({ partyId: 'p1', partyName: 'P', walkIn: true });
  });
});

describe('actions/drafts: confirm', () => {
  function readyBase() {
    const snap = demo();
    return resolveDraftCustomerSnapshot('PRIMARY_COUNTER', snap, 'draft_wa_demo_01', snap.parties[0]);
  }

  it('applyConfirmDraftOnline swaps in the server draft and prepends the invoice', () => {
    const snap = readyBase();
    const remoteDraft = { ...waDraft(snap), status: 'FINALIZED' as const };
    const noInvoice = applyConfirmDraftOnline(snap, remoteDraft.id, { draft: remoteDraft });
    expect(noInvoice.invoices).toBe(snap.invoices);
    expect(noInvoice.drafts.find((d) => d.id === remoteDraft.id)).toBe(remoteDraft);
    const invoice = { clientEventId: 'e1' } as never;
    const withInvoice = applyConfirmDraftOnline(snap, remoteDraft.id, { draft: remoteDraft, invoice });
    expect(withInvoice.invoices[0]).toBe(invoice);
  });

  it('applyConfirmDraftOffline produces the invoice, FINALIZED draft, sync item and outbox row', () => {
    const snap = readyBase();
    const result = confirmDraftLocally({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      draft: waDraft(snap),
      drafts: snap.drafts,
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
    });
    const { next, invoice } = applyConfirmDraftOffline(snap, snap, result);
    expect(next.invoices[0]).toBe(invoice);
    expect(next.drafts.find((d) => d.id === 'draft_wa_demo_01')?.status).toBe('FINALIZED');
    expect(next.pendingInvoices).toHaveLength(1);
    expect(next.tallyOutbox).toHaveLength(1);
    expect(next.counterSequence).toBe(result.nextCounterSequence);
  });

  it('applyConfirmDraftOffline takes the base for untouched fields and current for changed ones (quirk)', () => {
    const snap = readyBase();
    const result = confirmDraftLocally({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      draft: waDraft(snap),
      drafts: snap.drafts,
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
    });
    const staleBase = { ...snap, language: 'en' as const, kachaBatchId: 'stale' };
    const current = { ...snap, language: 'hi' as const, kachaBatchId: 'fresh' };
    const { next } = applyConfirmDraftOffline(staleBase, current, result);
    // untouched fields come from the render-time base...
    expect(next.language).toBe('en');
    expect(next.kachaBatchId).toBe('stale');
    // ...invoice lists are extended from the latest snapshot
    expect(next.invoices).toEqual([result.invoice, ...current.invoices]);
  });

  it('applyConfirmDraftOffline throws when no GST invoice or outbox row was produced', () => {
    const snap = demo();
    const fake = { invoice: undefined, outboxEvent: undefined } as never;
    expect(() => applyConfirmDraftOffline(snap, snap, fake)).toThrow('Draft did not produce a GST invoice');
  });

  it('confirmDraftLocally refuses READ_ONLY_STAFF and a finalized draft', () => {
    const snap = readyBase();
    const params = {
      shop: snap.shop!,
      draft: waDraft(snap),
      drafts: snap.drafts,
      items: snap.items,
      parties: snap.parties,
      counterSequence: snap.counterSequence,
    };
    expect(() => confirmDraftLocally({ role: 'READ_ONLY_STAFF', ...params })).toThrow();
    expect(() =>
      confirmDraftLocally({ role: 'PRIMARY_COUNTER', ...params, draft: { ...params.draft, status: 'FINALIZED' } }),
    ).toThrow(/already finalized/);
  });
});

describe('actions/drafts: discard, load, photo, demo slip', () => {
  it('discardDraftSnapshot removes the draft; a missing draft changes nothing', () => {
    const snap = demo();
    const id = waDraft(snap).id;
    const out = discardDraftSnapshot(snap, id);
    expect(out.drafts.find((d) => d.id === id)).toBeUndefined();
    expect(out.drafts).toHaveLength(snap.drafts.length - 1);
    expect(out.items).toEqual(snap.items);
    const same = discardDraftSnapshot(snap, 'ghost');
    expect(same.drafts).toHaveLength(snap.drafts.length);
    expect(same.items).toEqual(snap.items);
  });

  it('discardDraftSnapshot gives stock back for a kacha slip that deducted it', () => {
    const snap = demo();
    const salt = snap.items.find((i) => /tata salt/i.test(i.name))!;
    const { draft, updatedItems } = saveCartAsKachaSlipLocally({
      role: 'PRIMARY_COUNTER',
      shop: snap.shop!,
      cart: [buildCartLineFromItem(salt, { qty: 3 })],
      items: snap.items,
      party: null,
      paymentMode: 'CASH',
      deductStock: true,
    });
    const afterSlip = { ...snap, items: updatedItems, drafts: [draft, ...snap.drafts] };
    const out = discardDraftSnapshot(afterSlip, draft.id);
    const stock = (items: typeof snap.items) => items.find((i) => i.id === salt.id)!.liveStock;
    expect(stock(updatedItems)).toBeLessThan(stock(snap.items));
    expect(stock(out.items)).toBe(stock(snap.items));
  });

  it('draftToCartState rebuilds the cart, finds the party and defaults to CASH; null for missing', () => {
    const snap = demo();
    const draft = waDraft(snap);
    const party = snap.parties[0];
    const { paymentMode: _dropped, ...noMode } = draft;
    const drafts: MobileDraft[] = [{ ...noMode, partyId: party.id } as MobileDraft];
    const state = draftToCartState(drafts, snap.parties, draft.id)!;
    expect(state.cart).toHaveLength(draft.lines.length);
    expect(state.party).toBe(party);
    expect(state.paymentMode).toBe('CASH');
    const credit = draftToCartState([draft], snap.parties, draft.id)!;
    expect(credit.paymentMode).toBe('CREDIT');
    expect(credit.party).toBeNull();
    expect(draftToCartState(snap.drafts, snap.parties, 'ghost')).toBeNull();
  });

  it('withRemotePhotoDraft prepends the server draft', () => {
    const snap = demo();
    const draft = { ...waDraft(snap), id: 'remote' };
    expect(withRemotePhotoDraft(snap, draft).drafts[0]).toBe(draft);
  });

  it('buildLocalPhotoDraft uses typed text, falls back to sample text, and queues the image online', () => {
    const snap = demo();
    const shopId = snap.shop!.id;
    const offline = buildLocalPhotoDraft(snap, { rawText: 'cheeni 50' }, shopId, false);
    expect(offline.next.drafts[0]).toBe(offline.localDraft);
    expect(offline.next.pendingAiQueue).toBe(snap.pendingAiQueue);
    const sample = buildLocalPhotoDraft(snap, { rawText: '   ' }, shopId, false);
    expect(sample.localDraft.kachaBillResult?.lines.length).toBe(
      buildLocalPhotoDraft(snap, { rawText: DEFAULT_KACHA_SAMPLE_TEXT }, shopId, false).localDraft.kachaBillResult
        ?.lines.length,
    );
    const queued = buildLocalPhotoDraft(snap, { fileUri: 'file:///k.png', rawText: 'cheeni 50' }, shopId, true, 'image/png');
    expect(queued.next.pendingAiQueue).toHaveLength(1);
    expect(queued.next.pendingAiQueue[0]).toMatchObject({
      kind: 'IMAGE',
      mode: 'KACHA_BILL',
      fileUri: 'file:///k.png',
      mimeType: 'image/png',
      shopId,
      attempts: 0,
    });
    // online but no file: nothing queued
    const noFile = buildLocalPhotoDraft(snap, { rawText: 'x 1' }, shopId, true);
    expect(noFile.next.pendingAiQueue).toBe(snap.pendingAiQueue);
  });

  it('addDemoKachaSlipSnapshot prepends one sample draft', () => {
    const snap = demo();
    const out = addDemoKachaSlipSnapshot(snap);
    expect(out.drafts).toHaveLength(snap.drafts.length + 1);
    expect(out.drafts[0].id).not.toBe(snap.drafts[0].id);
  });
});

describe('actions/kachaBatch', () => {
  it('startNewKachaBatchSnapshot assigns a fresh batch id each time', () => {
    const snap = demo();
    const a = startNewKachaBatchSnapshot(snap);
    const b = startNewKachaBatchSnapshot(a);
    expect(a.kachaBatchId).toMatch(/^batch/);
    expect(b.kachaBatchId).not.toBe(a.kachaBatchId);
  });

  it('addPendingCaptureSnapshot starts a batch on the first capture and reuses it afterwards', () => {
    const snap = demo();
    expect(snap.kachaBatchId).toBeUndefined();
    const first = addPendingCaptureSnapshot(snap, { kind: 'PHOTO', uri: 'file:///1.jpg' } as never);
    expect(first.capture).toMatchObject({ batchId: first.next.kachaBatchId, tries: 0, uri: 'file:///1.jpg' });
    expect(first.next.pendingCaptures).toEqual([first.capture]);
    const second = addPendingCaptureSnapshot(
      first.next,
      { kind: 'PHOTO', uri: 'file:///2.jpg', capturedAt: '2026-12-01T00:00:00.000Z' } as never,
    );
    expect(second.capture.batchId).toBe(first.capture.batchId);
    expect(second.capture.capturedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(second.next.pendingCaptures).toHaveLength(2);
  });

  it('removePendingCaptureSnapshot removes one capture and tolerates unknown ids and no list', () => {
    const snap = demo();
    const { next, capture } = addPendingCaptureSnapshot(snap, { kind: 'PHOTO', uri: 'u' } as never);
    expect(removePendingCaptureSnapshot(next, capture.id).pendingCaptures).toEqual([]);
    expect(removePendingCaptureSnapshot(next, 'ghost').pendingCaptures).toEqual([capture]);
    expect(removePendingCaptureSnapshot(snap, 'ghost').pendingCaptures).toEqual([]);
  });

  it('retryPendingCaptureSnapshot resets tries for one capture only', () => {
    const snap = demo();
    const a = addPendingCaptureSnapshot(snap, { kind: 'PHOTO', uri: 'a' } as never);
    const b = addPendingCaptureSnapshot(a.next, { kind: 'PHOTO', uri: 'b' } as never);
    const worn = {
      ...b.next,
      pendingCaptures: b.next.pendingCaptures!.map((c) => ({ ...c, tries: 3 })),
    };
    const out = retryPendingCaptureSnapshot(worn, a.capture.id);
    expect(out.pendingCaptures!.find((c) => c.id === a.capture.id)?.tries).toBe(0);
    expect(out.pendingCaptures!.find((c) => c.id === b.capture.id)?.tries).toBe(3);
    expect(retryPendingCaptureSnapshot(snap, 'ghost').pendingCaptures).toEqual([]);
  });
});
