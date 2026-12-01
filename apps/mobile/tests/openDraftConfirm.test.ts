import { describe, expect, it } from 'vitest';
import type { MobileDraft } from '../src/types';
import { openingWouldLoseBill } from '../src/store/draftEdits';

const drafts = [{ id: 'd1', status: 'READY' }] as unknown as MobileDraft[];

describe('opening a draft over the bill on screen', () => {
  it('asks when a bill that came from no draft is on screen', () => {
    expect(openingWouldLoseBill({ lines: 2, notes: 0, sourceDraftId: undefined, drafts })).toBe(true);
    expect(openingWouldLoseBill({ lines: 0, notes: 1, sourceDraftId: undefined, drafts })).toBe(true);
  });
  it('does not ask for an empty bill, or one already saved against its draft', () => {
    expect(openingWouldLoseBill({ lines: 0, notes: 0, sourceDraftId: undefined, drafts })).toBe(false);
    expect(openingWouldLoseBill({ lines: 2, notes: 0, sourceDraftId: 'd1', drafts })).toBe(false);
  });
  it('asks when the draft it came from has been deleted', () => {
    expect(openingWouldLoseBill({ lines: 2, notes: 0, sourceDraftId: 'gone', drafts })).toBe(true);
  });
});
