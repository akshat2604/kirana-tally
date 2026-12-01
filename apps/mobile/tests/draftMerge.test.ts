import { describe, expect, it } from 'vitest';
import type { AppPersistedSnapshot, CartLine, DraftEdit, MobileDraft, PartyWithLive } from '../src/types';
import {
  MERGE_DRAFT_ID_RE,
  applyMergedDraft,
  carryDraftEdits,
  groupDraftsByCustomer,
  mergeBlockReason,
  mergeEligibility,
  mergedDraftIdFor,
} from '../src/store/draftMerge';

const line = (extra: Record<string, unknown> = {}) => ({
  itemId: 'item_1',
  itemName: 'Tea',
  qty: 1,
  unit: 'Pkt',
  rate: 100,
  isTaxInclusive: true,
  gstSlab: 5,
  ...extra,
});

const draft = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    shopId: 'shop-1',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: '2026-12-01',
    paymentMode: 'CASH',
    status: 'READY',
    lines: [line()],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    partyId: 'party_ramesh',
    partyName: 'Ramesh',
    ...extra,
  }) as unknown as MobileDraft;

const edit = (lineId: string, extra: Partial<DraftEdit> = {}): DraftEdit => ({
  cart: [{ lineId, itemId: 'item_1', itemName: 'Tea', qty: 1, unit: 'Pkt', rate: 10 } as unknown as CartLine],
  paymentMode: 'CASH',
  voiceLogIds: [],
  unreadNotes: [],
  ...extra,
});

const ctx = { customerId: 'party_ramesh' };

describe('mergeEligibility', () => {
  it('allows an open sales draft of the customer that the server has', () => {
    expect(mergeEligibility(draft('draft_1'), ctx)).toBeNull();
    expect(mergeEligibility(draft('draft_2', { status: 'DRAFT' }), ctx)).toBeNull();
    expect(mergeEligibility(draft('draft_3', { status: 'PENDING_CLARIFICATION' }), ctx)).toBeNull();
  });

  it('refuses closed drafts', () => {
    expect(mergeEligibility(draft('d', { status: 'FINALIZED' }), ctx)).toBe('CLOSED');
    expect(mergeEligibility(draft('d', { status: 'CANCELLED' }), ctx)).toBe('CLOSED');
  });

  it('refuses purchases', () => {
    expect(mergeEligibility(draft('d', { voucherType: 'PURCHASE' }), ctx)).toBe('NOT_SALES');
  });

  it('refuses drafts with no chosen customer, including an unmatched heard name and walk-ins', () => {
    expect(mergeEligibility(draft('d', { partyId: undefined }), ctx)).toBe('NO_CUSTOMER');
    expect(mergeEligibility(draft('d', { partyId: undefined, partyName: 'Ramesh' }), ctx)).toBe('NO_CUSTOMER');
    expect(mergeEligibility(draft('d', { partyId: undefined, walkIn: true }), ctx)).toBe('NO_CUSTOMER');
  });

  it('refuses another customer’s draft', () => {
    expect(mergeEligibility(draft('d', { partyId: 'party_suresh' }), ctx)).toBe('OTHER_CUSTOMER');
  });

  it('refuses drafts still waiting to upload or whose photo is not read', () => {
    expect(mergeEligibility(draft('d', { pendingUpload: true }), ctx)).toBe('NOT_UPLOADED');
    expect(mergeEligibility(draft('d', { awaitingImageId: 'img_1' }), ctx)).toBe('PHOTO_UNREAD');
  });

  it('refuses a draft with no items', () => {
    expect(mergeEligibility(draft('d', { lines: [] }), ctx)).toBe('NO_ITEMS');
  });
});

describe('mergeBlockReason', () => {
  const ok = { isWritable: true, isDemoMode: false, isOnline: true, ticked: 2 };

  it('allows merging 2 to 10 ticked drafts on a writable, online, live shop', () => {
    expect(mergeBlockReason(ok)).toBeNull();
    expect(mergeBlockReason({ ...ok, ticked: 10 })).toBeNull();
  });

  it('is unavailable for read-only phones, the demo shop and offline', () => {
    expect(mergeBlockReason({ ...ok, isWritable: false })).toBe('READ_ONLY');
    expect(mergeBlockReason({ ...ok, isDemoMode: true })).toBe('DEMO');
    expect(mergeBlockReason({ ...ok, isOnline: false })).toBe('OFFLINE');
  });

  it('needs at least 2 and at most 10 ticked drafts', () => {
    expect(mergeBlockReason({ ...ok, ticked: 0 })).toBe('TOO_FEW');
    expect(mergeBlockReason({ ...ok, ticked: 1 })).toBe('TOO_FEW');
    expect(mergeBlockReason({ ...ok, ticked: 11 })).toBe('TOO_MANY');
  });
});

describe('groupDraftsByCustomer', () => {
  const parties = [
    { id: 'party_suresh', name: 'Suresh' },
    { id: 'party_ramesh', name: 'Ramesh' },
  ] as Pick<PartyWithLive, 'id' | 'name'>[];

  it('groups open drafts by customer with count and total, A-Z, "No customer" last', () => {
    const drafts = [
      draft('d1', { partyId: 'party_suresh', partyName: 'Suresh', lines: [line({ qty: 2, rate: 50 })] }),
      draft('d2', { lines: [line({ qty: 1, rate: 100 })] }),
      draft('d3', { partyId: undefined, partyName: 'Ramesh bhai', lines: [line({ qty: 3, rate: 10 })] }),
      draft('d4', { lines: [line({ qty: 1, rate: 40 })] }),
      draft('d5', { status: 'FINALIZED', lines: [line({ qty: 1, rate: 999 })] }),
    ];

    const groups = groupDraftsByCustomer(drafts, parties);

    expect(groups.map((g) => g.name)).toEqual(['Ramesh', 'Suresh', '']);
    expect(groups[0]).toMatchObject({ partyId: 'party_ramesh', draftIds: ['d2', 'd4'], count: 2, total: 140 });
    expect(groups[1]).toMatchObject({ partyId: 'party_suresh', draftIds: ['d1'], count: 1, total: 100 });
    expect(groups[2]).toMatchObject({ key: 'none', draftIds: ['d3'], count: 1, total: 30 });
    expect(groups[2]!.partyId).toBeUndefined();
  });

  it('returns nothing when there are no open drafts', () => {
    expect(groupDraftsByCustomer([draft('d', { status: 'CANCELLED' })], parties)).toEqual([]);
  });
});

describe('mergedDraftIdFor', () => {
  it('matches the server id rule, also for ids with underscores and odd characters', () => {
    const id = mergedDraftIdFor(['draft_abc_1', 'kacha_x_y']);
    expect(id).toMatch(MERGE_DRAFT_ID_RE);
    expect(mergedDraftIdFor(['a b!', '']) ).toMatch(MERGE_DRAFT_ID_RE);
    expect(mergedDraftIdFor(['x'.repeat(200), 'y'.repeat(200)])).toMatch(MERGE_DRAFT_ID_RE);
  });

  it('is the same for the same set of ids in any order (a retry reuses it)', () => {
    expect(mergedDraftIdFor(['draft_1', 'draft_2', 'draft_3'])).toBe(
      mergedDraftIdFor(['draft_3', 'draft_1', 'draft_2']),
    );
  });

  it('differs for different sets of ids', () => {
    expect(mergedDraftIdFor(['draft_1', 'draft_2'])).not.toBe(mergedDraftIdFor(['draft_1', 'draft_3']));
    expect(mergedDraftIdFor(['draft_1', 'draft_2'])).not.toBe(mergedDraftIdFor(['draft_1', 'draft_2', 'draft_3']));
  });
});

describe('carryDraftEdits', () => {
  it('moves the originals’ saved changes to the merged draft, oldest first, and drops the originals', () => {
    const edits = {
      newer: edit('l1', { partyId: 'party_ramesh', voiceLogIds: ['v2'] }),
      older: edit('l1', { voiceLogIds: ['v1'], unreadNotes: [{ id: 'n1', text: 'atta' }] }),
      other: edit('l9'),
    };

    const carried = carryDraftEdits(['older', 'newer'], 'merge_x_older', edits);

    expect(Object.keys(carried).sort()).toEqual(['merge_x_older', 'other']);
    const merged = carried['merge_x_older']!;
    expect(merged.cart.map((l) => l.lineId)).toEqual(['l1', 'l1~2']);
    expect(merged.voiceLogIds).toEqual(['v1', 'v2']);
    expect(merged.unreadNotes).toEqual([{ id: 'n1', text: 'atta' }]);
    expect(merged.partyId).toBe('party_ramesh');
  });

  it('uses Udhaar if any original is Udhaar', () => {
    const carried = carryDraftEdits(
      ['a', 'b'],
      'm',
      { a: edit('x'), b: edit('y', { paymentMode: 'CREDIT' }) },
    );
    expect(carried['m']!.paymentMode).toBe('CREDIT');
  });

  it('loses nothing and adds nothing when no original had saved changes', () => {
    const edits = { other: edit('x') };
    expect(carryDraftEdits(['a', 'b'], 'm', edits)).toEqual(edits);
  });
});

describe('applyMergedDraft', () => {
  it('replaces the originals with the merged draft in the first original’s place and carries the edits', () => {
    const a = draft('draft_a', { createdAt: '2026-12-01T09:00:00.000Z' });
    const other = draft('draft_other', { partyId: 'party_suresh' });
    const b = draft('draft_b', { createdAt: '2026-12-01T11:00:00.000Z' });
    const merged = draft('merge_m_draft_a', { lines: [line(), line()] });
    const snapshot = {
      drafts: [other, b, a],
      draftEdits: { draft_b: edit('bl'), draft_a: edit('al') },
    } as unknown as AppPersistedSnapshot;

    const next = applyMergedDraft(snapshot, merged, ['draft_a', 'draft_b']);

    expect(next.drafts.map((d) => d.id)).toEqual(['draft_other', 'merge_m_draft_a']);
    expect(Object.keys(next.draftEdits!)).toEqual(['merge_m_draft_a']);
    expect(next.draftEdits!['merge_m_draft_a']!.cart.map((l) => l.lineId)).toEqual(['al', 'bl']);
  });
});
