import { describe, expect, it } from 'vitest';
import { draftRef, draftSummary, MAX_VISIBLE_LINES } from '../src/components/drafts/draftSummary';
import type { MobileDraft } from '../src/types';

function line(i: number, extra: Record<string, unknown> = {}) {
  return {
    itemId: `item_${i}`,
    itemName: `Item ${i}`,
    qty: 2,
    unit: 'Pcs',
    rate: 10,
    isTaxInclusive: true,
    gstSlab: 5,
    ...extra,
  };
}

function draft(over: Record<string, unknown> = {}): MobileDraft {
  return {
    id: 'draft_abcdef123456',
    status: 'READY',
    channel: 'COUNTER_VOICE',
    invoiceDate: '2026-12-01',
    lines: [line(1), line(2)],
    ...over,
  } as unknown as MobileDraft;
}

describe('draftRef', () => {
  it('is a short upper-case tag from the end of the id', () => {
    expect(draftRef('draft_abcdef123456')).toBe('#3456');
  });
});

describe('draftSummary', () => {
  it('totals lines (override wins) and counts items', () => {
    const s = draftSummary(draft({ lines: [line(1), line(2, { overrideLineTotal: 50 })] }));
    expect(s.total).toBe(70);
    expect(s.lineCount).toBe(2);
    expect(s.hasCustomer).toBe(false);
  });

  it('is green when READY with no checks, amber when there are checks or it is pending', () => {
    expect(draftSummary(draft()).tone).toBe('ready');
    expect(draftSummary(draft({ status: 'PENDING_CLARIFICATION' })).tone).toBe('check');
    const s = draftSummary(draft({ lines: [line(1, { rate: 0 })] }));
    expect(s.checkCount).toBeGreaterThan(0);
    expect(s.tone).toBe('check');
  });

  it('shows at most 8 lines and counts the rest', () => {
    const lines = Array.from({ length: 11 }, (_, i) => line(i));
    const s = draftSummary(draft({ lines }));
    expect(s.visibleLines).toHaveLength(MAX_VISIBLE_LINES);
    expect(s.moreCount).toBe(3);
  });

  it('knows the customer and photo placeholders', () => {
    expect(draftSummary(draft({ partyName: 'Ramesh' })).hasCustomer).toBe(true);
    expect(draftSummary(draft({ awaitingImageId: 'img1' })).isPlaceholder).toBe(true);
  });
});
