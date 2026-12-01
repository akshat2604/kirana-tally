import { describe, expect, it } from 'vitest';
import {
  approveDraftLineGstLocally,
  draftGstSourceKey,
  draftVerificationChecks,
} from '../src/store/billingLogic';
import type { MobileDraft } from '../src/types';

function draftWith(lines: Array<Record<string, unknown>>): MobileDraft {
  return {
    id: 'draft-1',
    shopId: 'shop',
    status: 'PENDING',
    lines,
  } as unknown as MobileDraft;
}

const base = {
  itemId: 'item-thing',
  itemName: 'Thing',
  qty: 1,
  unit: 'Pcs',
  rate: 50,
  isTaxInclusive: true,
  gstSlab: 5,
};

describe('draft GST approval in the verification checks (mobile mirror)', () => {
  it('a suggested or learned GST that is not approved blocks the draft', () => {
    const checks = draftVerificationChecks(
      draftWith([
        { ...base, gstSource: 'SUGGESTED', gstApproved: false },
        { ...base, itemId: 'item-b', itemName: 'Other', gstSource: 'KNOWLEDGE', gstApproved: false },
      ]),
    );
    expect(checks).toEqual([
      { kind: 'GST_NOT_APPROVED', name: 'Thing' },
      { kind: 'GST_NOT_APPROVED', name: 'Other' },
    ]);
  });

  it('approved lines, catalog (ITEM) lines and offline lines without a source do not block', () => {
    expect(
      draftVerificationChecks(
        draftWith([
          { ...base, gstSource: 'SUGGESTED', gstApproved: true },
          { ...base, itemId: 'item-b', itemName: 'Catalog', gstSource: 'ITEM', gstApproved: true },
          { ...base, itemId: 'item-c', itemName: 'Offline' },
        ]),
      ),
    ).toEqual([]);
  });

  it('an unknown-GST line blocks until approved', () => {
    expect(
      draftVerificationChecks(draftWith([{ ...base, gstSource: 'UNKNOWN', gstApproved: false }])),
    ).toEqual([{ kind: 'GST_NOT_APPROVED', name: 'Thing' }]);
  });
});

describe('approveDraftLineGstLocally', () => {
  it('sets the chosen slab and approval on that line only', () => {
    const draft = draftWith([
      { ...base, gstSource: 'SUGGESTED', gstApproved: false },
      { ...base, itemId: 'item-b', itemName: 'Other', gstSource: 'SUGGESTED', gstApproved: false },
    ]);
    const next = approveDraftLineGstLocally(draft, 1, 18);
    expect(next.lines[0]).toMatchObject({ gstSlab: 5, gstApproved: false });
    expect(next.lines[1]).toMatchObject({ gstSlab: 18, gstApproved: true, gstSource: 'SUGGESTED' });
    expect(draftVerificationChecks(next)).toEqual([{ kind: 'GST_NOT_APPROVED', name: 'Thing' }]);
  });

  it('does not mutate the original draft', () => {
    const draft = draftWith([{ ...base, gstSource: 'UNKNOWN', gstApproved: false }]);
    approveDraftLineGstLocally(draft, 0, 40);
    expect(draft.lines[0]).toMatchObject({ gstSlab: 5, gstApproved: false });
  });
});

describe('draftGstSourceKey', () => {
  it('maps each server source to its short word; catalog and missing sources read as Tally', () => {
    expect(draftGstSourceKey('ITEM')).toBe('draftGstSourceTally');
    expect(draftGstSourceKey(undefined)).toBe('draftGstSourceTally');
    expect(draftGstSourceKey('KNOWLEDGE')).toBe('draftGstSourceKnowledge');
    expect(draftGstSourceKey('SUGGESTED')).toBe('draftGstSourceSuggested');
    expect(draftGstSourceKey('UNKNOWN')).toBe('draftGstSourceUnknown');
  });
});

describe('provisional GST sources need approval, as on the server (drift item 1, owner decision 2026-12-01)', () => {
  it('a new item whose GST was a default, a hint or typed at the counter blocks until approved', () => {
    for (const source of ['DEFAULT', 'HINT', 'GIVEN']) {
      expect(draftVerificationChecks(draftWith([{ ...base, gstSource: source, gstApproved: false }]))).toEqual([
        { kind: 'GST_NOT_APPROVED', name: 'Thing' },
      ]);
      expect(draftVerificationChecks(draftWith([{ ...base, gstSource: source, gstApproved: true }]))).toEqual([]);
    }
  });

  it('labels provisional sources honestly (never "from Tally")', () => {
    expect(draftGstSourceKey('HINT' as never)).toBe('draftGstSourceSuggested');
    expect(draftGstSourceKey('GIVEN' as never)).toBe('draftGstSourceSuggested');
    expect(draftGstSourceKey('DEFAULT' as never)).toBe('draftGstSourceUnknown');
  });
});
