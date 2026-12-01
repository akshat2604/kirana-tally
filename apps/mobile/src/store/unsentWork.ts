// What exists only on this phone. Logging out erases the phone's storage, so it is counted first.
import type { AppPersistedSnapshot } from '../types';

export interface UnsentWork {
  bills: number;
  receipts: number;
  /** Recordings and photos not read yet (including ones that failed). */
  captures: number;
  customers: number;
  /** Slips not uploaded, drafts changed on this phone, and an unsaved bill on screen. */
  drafts: number;
  total: number;
}

export function unsentWork(snapshot: AppPersistedSnapshot): UnsentWork {
  const open = snapshot.drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED');
  const phoneDrafts = new Set(
    open.filter((d) => d.pendingUpload || snapshot.draftEdits?.[d.id]).map((d) => d.id),
  );
  const onScreen =
    (snapshot.draftCart?.length ?? 0) > 0 && !phoneDrafts.has(snapshot.draftSourceId ?? '') ? 1 : 0;
  const counts = {
    bills: snapshot.pendingInvoices.length,
    receipts: snapshot.pendingReceipts.length,
    captures: snapshot.pendingAiQueue.length + (snapshot.failedAiInputs?.length ?? 0),
    customers: snapshot.pendingParties?.length ?? 0,
    drafts: phoneDrafts.size + onScreen,
  };
  return { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}
