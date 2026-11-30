import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { mergeSyncedSnapshot } from '../src/services/sync';
import type { PendingCapture } from '../src/store/kachaBatch';
import type { AppPersistedSnapshot, PendingSyncInvoice } from '../src/types';

const capture: PendingCapture = {
  id: 'capture-1', batchId: 'batch-1', kind: 'VOICE', uri: 'file:///a.m4a',
  capturedAt: '2026-12-01T10:00:00.000Z', tries: 0,
};
const queued = (id: string) => ({ clientEventId: id }) as unknown as PendingSyncInvoice;

describe('mergeSyncedSnapshot', () => {
  it('does not bring back a capture removed while the sync was running', () => {
    const base: AppPersistedSnapshot = { ...createDemoSnapshot('PRIMARY_COUNTER'), pendingCaptures: [capture] };
    // Sync only touched the invoice queue; it carried the old capture list along.
    const synced: AppPersistedSnapshot = { ...base, pendingInvoices: [], lastSyncedAt: 'now' };
    const latest: AppPersistedSnapshot = { ...base, pendingCaptures: [] };

    const merged = mergeSyncedSnapshot(base, synced, latest);

    expect(merged.pendingCaptures).toEqual([]);
    expect(merged.lastSyncedAt).toBe('now');
  });

  it('keeps a bill queued while the sync was running, and drops the ones sync sent', () => {
    const base: AppPersistedSnapshot = { ...createDemoSnapshot('PRIMARY_COUNTER'), pendingInvoices: [queued('sent')] };
    const synced: AppPersistedSnapshot = { ...base, pendingInvoices: [] };
    const latest: AppPersistedSnapshot = { ...base, pendingInvoices: [queued('sent'), queued('new')] };

    const merged = mergeSyncedSnapshot(base, synced, latest);

    expect(merged.pendingInvoices.map((p) => p.clientEventId)).toEqual(['new']);
  });

  it('takes the user value for a field sync did not change', () => {
    const base = createDemoSnapshot('PRIMARY_COUNTER');
    const synced = { ...base };
    const latest: AppPersistedSnapshot = { ...base, language: base.language === 'hi' ? 'en' : 'hi' };

    expect(mergeSyncedSnapshot(base, synced, latest).language).toBe(latest.language);
  });
});
