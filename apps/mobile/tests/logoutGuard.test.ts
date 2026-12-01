import { describe, expect, it } from 'vitest';
import type { AppPersistedSnapshot } from '../src/types';
import { createEmptySnapshot } from '../src/db/storage';
import { unsentWork } from '../src/store/unsentWork';

const base = createEmptySnapshot();
const with_ = (extra: Record<string, unknown>) => ({ ...base, ...extra }) as unknown as AppPersistedSnapshot;

describe('what logging out would erase', () => {
  it('is nothing for a synced phone', () => {
    expect(unsentWork(base)).toEqual({ bills: 0, receipts: 0, captures: 0, customers: 0, drafts: 0, total: 0 });
  });

  it('counts unsent bills, receipts, recordings, photos and customers', () => {
    const work = unsentWork(
      with_({
        pendingInvoices: [{}, {}],
        pendingReceipts: [{}],
        pendingAiQueue: [{ id: 'a' }],
        failedAiInputs: [{ id: 'b' }],
        pendingParties: [{}],
      }),
    );
    expect(work).toMatchObject({ bills: 2, receipts: 1, captures: 2, customers: 1, total: 6 });
  });

  it('counts unsent slips, changed drafts and the bill on screen', () => {
    const work = unsentWork(
      with_({
        drafts: [
          { id: 'slip', status: 'READY', pendingUpload: true },
          { id: 'changed', status: 'READY' },
        ],
        draftEdits: { changed: {} },
        draftCart: [{}],
      }),
    );
    expect(work.drafts).toBe(3);
  });

  it('counts a changed draft once when it is also on screen', () => {
    const work = unsentWork(
      with_({ drafts: [{ id: 'd', status: 'READY' }], draftEdits: { d: {} }, draftCart: [{}], draftSourceId: 'd' }),
    );
    expect(work.drafts).toBe(1);
  });
});
