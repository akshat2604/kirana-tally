// Making a bill from the counter cart, which may have been loaded from a draft ("Load into cart").
import type { MobileDraft } from '../../types';
import { reverseKachaStockLocally } from './drafts';
import { finalizeOfflineInvoice } from './finalize';

type FinalizeParams = Parameters<typeof finalizeOfflineInvoice>[0];

/**
 * Bills the cart and closes the draft it came from, so that draft cannot be billed again.
 * Stock a slip already took is given back first: the cart may have been edited, and the bill
 * takes its own. Returns null when the draft has already been billed from Orders.
 */
export function finalizeCartBill(
  params: FinalizeParams & { drafts: MobileDraft[]; sourceDraftId?: string },
): { result: ReturnType<typeof finalizeOfflineInvoice>; drafts: MobileDraft[] } | null {
  const { drafts, sourceDraftId, ...finalize } = params;
  const draft = drafts.find((d) => d.id === sourceDraftId);
  if (draft?.status === 'FINALIZED') return null;
  const open = draft && draft.status !== 'CANCELLED' ? draft : undefined;

  const result = finalizeOfflineInvoice({
    ...finalize,
    items: open ? reverseKachaStockLocally(open, finalize.items) : finalize.items,
    options: { ...finalize.options, ...(sourceDraftId ? { draftId: sourceDraftId } : {}) },
  });
  return {
    result,
    drafts: open
      ? drafts.map((d) => (d.id === open.id ? { ...d, status: 'FINALIZED' as const } : d))
      : drafts,
  };
}
