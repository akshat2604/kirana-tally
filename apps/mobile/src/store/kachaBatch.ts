/**
 * Kacha to pakka batch: the phone's view of one sitting of photographed slips and dictated bills.
 * Pure functions only, so the screen and the store share one definition of READY / CHECK / DONE.
 */
import {
  calculateGstInvoice,
  isProvisionalItemId,
  type FinalizedInvoice,
  type PaymentMode,
} from '@kirana/shared';
import type { MobileDraft } from '../types';

type DraftLine = MobileDraft['lines'][number];
import { draftVerificationChecks, needsCustomerChoice } from './billingLogic';

/** A capture (photo or recording) is retried at most this many times, then waits for the owner. */
export const MAX_CAPTURE_TRIES = 3;

export interface BatchRow {
  draftId: string;
  /** Bill date (the date written on the slip, else the capture date). */
  date: string;
  customer: string;
  /** Pakka total in paise. Kacha lines are excluded. */
  totalPaise: number;
  status: 'READY' | 'CHECK' | 'DONE';
  /** Number of open verification checks (mirror of `draftVerificationChecks`, plus the customer check). */
  checks: number;
  /** No party is named and the owner has not chosen a walk-in: the row shows "Customer?". */
  needsCustomer: boolean;
  paymentMode: PaymentMode;
  source: 'PHOTO' | 'VOICE';
  /** Tally voucher number of the linked invoice, once the draft is finalized. */
  tallyNumber?: string;
}

export interface PendingCapture {
  id: string;
  batchId: string;
  kind: 'PHOTO' | 'VOICE';
  uri: string;
  capturedAt: string;
  tries: number;
}

function pakkaTotalPaise(draft: MobileDraft): number {
  const pakkaLines = draft.lines.filter((line) => line.onPakkaBill !== false);
  if (pakkaLines.length === 0) return 0;
  const result = calculateGstInvoice(pakkaLines, {
    shopStateCode: '',
    gstMode: 'REGULAR',
  });
  return Math.round(result.grandTotal * 100);
}

function batchSource(draft: MobileDraft): 'PHOTO' | 'VOICE' {
  if (draft.inputSource) return draft.inputSource;
  return draft.kachaBillResult ? 'PHOTO' : 'VOICE';
}

/** Same rule as the Bill tab's Make bill (billingLogic): no party and no walk-in choice. */
export function needsCustomer(draft: Pick<MobileDraft, 'partyId' | 'walkIn' | 'paymentMode'>): boolean {
  return needsCustomerChoice({
    party: draft.partyId ? { id: draft.partyId } : null,
    walkInChosen: draft.walkIn === true,
    paymentMode: draft.paymentMode,
  });
}

function sortKey(draft: MobileDraft): string {
  return draft.capturedAt ?? draft.createdAt;
}

/** One row per draft in the batch, newest capture first. */
export function summarizeBatch(
  drafts: MobileDraft[],
  invoices: FinalizedInvoice[],
): BatchRow[] {
  // A finalized draft points at its invoice by `finalizedInvoiceId` (server draft record);
  // an invoice may also carry its `draftId`. Either link is enough.
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice] as const));
  const invoiceByDraftId = new Map<string, FinalizedInvoice>();
  for (const invoice of invoices) {
    const draftId = (invoice as { draftId?: string }).draftId;
    if (draftId) invoiceByDraftId.set(draftId, invoice);
  }

  return [...drafts]
    .filter((draft) => draft.status !== 'CANCELLED')
    .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : sortKey(a) > sortKey(b) ? -1 : 0))
    .map((draft) => {
      const openChecks = draftVerificationChecks(draft);
      const missingCustomer = needsCustomer(draft);
      // A draft with ambiguous candidates already carries a CUSTOMER check; never count it twice.
      const hasCustomerCheck = openChecks.some((check) => check.kind === 'CUSTOMER');
      const checks = openChecks.length + (missingCustomer && !hasCustomerCheck ? 1 : 0);
      const linkedId = (draft as MobileDraft & { finalizedInvoiceId?: string }).finalizedInvoiceId;
      const invoice = (linkedId ? invoiceById.get(linkedId) : undefined) ?? invoiceByDraftId.get(draft.id);
      const status: BatchRow['status'] =
        draft.status === 'FINALIZED' ? 'DONE' : checks > 0 ? 'CHECK' : 'READY';
      return {
        draftId: draft.id,
        date: draft.invoiceDate,
        customer: draft.partyName ?? draft.partyClarificationQuery ?? '',
        totalPaise: pakkaTotalPaise(draft),
        status,
        checks,
        needsCustomer: missingCustomer,
        paymentMode: draft.paymentMode,
        source: batchSource(draft),
        ...(status === 'DONE' && invoice?.tallyVoucherNumber
          ? { tallyNumber: invoice.tallyVoucherNumber }
          : {}),
      };
    });
}

/** Draft ids the owner can approve in one go: READY rows only. */
export function readyToApprove(rows: BatchRow[]): string[] {
  return rows.filter((row) => row.status === 'READY').map((row) => row.draftId);
}

/**
 * The owner checked one draft line and set its quantity and price. Returns the draft patch
 * (lines and clarifications) that clears that line's checks, or undefined when the price or
 * quantity is not above zero: such a line stays blocked. A new item keeps its own check (the
 * mirror counts a provisional item id), and its GST pick is still asked separately.
 */
export function markLineChecked(
  draft: MobileDraft,
  lineIndex: number,
  edit: { qty: number; rate: number; unit?: string; conversionFactor?: number; baseQty?: number },
): { lines: MobileDraft['lines']; lineClarifications?: MobileDraft['lineClarifications'] } | undefined {
  if (!(edit.qty > 0) || !(edit.rate > 0)) return undefined;
  const lines = draft.lines.map((line, i) => {
    if (i !== lineIndex) return line;
    const { overrideLineTotal: _dropped, ...rest } = line;
    // Unit fields come from the line editor's Unit row; absent means the unit is unchanged.
    const unitFields = {
      ...(edit.unit !== undefined ? { unit: edit.unit } : {}),
      ...(edit.conversionFactor !== undefined ? { conversionFactor: edit.conversionFactor } : {}),
      ...(edit.baseQty !== undefined ? { baseQty: edit.baseQty } : {}),
    };
    return { ...rest, ...unitFields, qty: edit.qty, rate: edit.rate, needsCheck: false } as MobileDraft['lines'][number];
  });
  const lineClarifications = draft.lineClarifications?.filter((c) => c.lineIndex !== lineIndex);
  return { lines, ...(lineClarifications ? { lineClarifications } : {}) };
}

/** The oldest capture that still has tries left, or undefined when none is sendable. */
export function nextCaptureToSend(queue: PendingCapture[]): PendingCapture | undefined {
  return queue
    .filter((capture) => capture.tries < MAX_CAPTURE_TRIES)
    .sort((a, b) => (a.capturedAt < b.capturedAt ? -1 : a.capturedAt > b.capturedAt ? 1 : 0))[0];
}

/** A line whose GST came from knowledge or a suggestion and still needs the owner's approval. */
export function gstApprovalNeeded(line: DraftLine): boolean {
  const gst = line as DraftLine & { gstSource?: string; gstApproved?: boolean };
  // DEFAULT/HINT/GIVEN are counter-ask provisional sources, not draft sources (see draftVerificationChecks).
  const provisional = ['DEFAULT', 'HINT', 'GIVEN'].includes(String(gst.gstSource));
  return Boolean(gst.gstSource) && !provisional && gst.gstSource !== 'ITEM' && gst.gstApproved !== true;
}

/**
 * The owner named a new item's catalog entry (already saved on the server under `itemId`) and
 * picked its GST. The line takes the real item id, so no `new_` check remains, and is approved.
 */
export function verifyNewItemLine(
  lines: MobileDraft['lines'],
  lineIndex: number,
  verified: { itemId: string; name: string; gstSlab: number },
): MobileDraft['lines'] {
  return lines.map((line, i) => {
    if (i !== lineIndex) return line;
    return {
      ...line,
      itemId: verified.itemId,
      itemName: verified.name,
      gstSlab: verified.gstSlab,
      gstSource: 'ITEM',
      gstApproved: true,
      needsCheck: false,
    } as DraftLine;
  });
}

/** True when the line still has a provisional (not yet saved) item id. */
export function isNewItemLine(line: DraftLine): boolean {
  return isProvisionalItemId(line.itemId);
}

/**
 * Customers for the batch detail's customer field: suppliers are left out; with a query, names,
 * aliases and phones are matched (case-insensitive). At most `limit` results.
 */
export function searchBatchCustomers<
  P extends { name: string; role: string; phone?: string; aliases?: string[] },
>(parties: readonly P[], query: string, limit = 8): P[] {
  const q = query.trim().toLowerCase();
  return parties
    .filter((p) => p.role !== 'SUPPLIER')
    .filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.phone ?? '').includes(q) ||
        (p.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
    )
    .slice(0, limit);
}
