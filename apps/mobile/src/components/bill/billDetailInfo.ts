import type { FinalizedInvoice, InvoiceLineInput } from '@kirana/shared';
import type { KachaSlip } from '../../types';
import type { StatusPillKind } from '../StatusPill';

// Pure helpers for the bill details view (no React). Labels are returned as translation keys
// so the view decides the language.

export type BillSourceKey = 'billSourceWhatsApp' | 'billSourceCounter';

/**
 * Where the bill came from. The phone does not store the slip-photo or voice origin on a
 * finalized invoice, so only the channel is known: WhatsApp bot or the counter app.
 */
export function billSourceKey(invoice: Pick<FinalizedInvoice, 'channel'>): BillSourceKey {
  return invoice.channel === 'WHATSAPP_BOT' ? 'billSourceWhatsApp' : 'billSourceCounter';
}

export interface BillPill {
  kind: StatusPillKind;
  /** Translation key; `params` fills placeholders such as {n}. */
  labelKey: 'billInTally' | 'billNotInTally' | 'payUdhaar' | 'payCash' | 'billGstBadge' | 'notSyncedBadge';
  params?: Record<string, string | number>;
}

export interface BillPillInput {
  invoice: Pick<FinalizedInvoice, 'tallyVoucherNumber' | 'paymentMode'>;
  isGst: boolean;
  unsynced: boolean;
}

/** Status pills in display order: Tally, payment, GST, then a sync warning when unsynced. */
export function billStatusPills({ invoice, isGst, unsynced }: BillPillInput): BillPill[] {
  const pills: BillPill[] = [];
  const voucher = invoice.tallyVoucherNumber?.trim();
  pills.push(
    voucher
      ? { kind: 'tally', labelKey: 'billInTally', params: { n: voucher } }
      : { kind: 'check', labelKey: 'billNotInTally' },
  );
  pills.push(
    invoice.paymentMode === 'CREDIT'
      ? { kind: 'udhaar', labelKey: 'payUdhaar' }
      : { kind: 'paid', labelKey: 'payCash' },
  );
  if (isGst) pills.push({ kind: 'paid', labelKey: 'billGstBadge' });
  if (unsynced) pills.push({ kind: 'check', labelKey: 'notSyncedBadge' });
  return pills;
}

/** Amount of one kacha line in rupees: the override when the shop typed one, else qty x rate. */
export function kachaLineAmount(line: InvoiceLineInput): number {
  if (line.overrideLineTotal !== undefined) return line.overrideLineTotal;
  return Math.round(line.qty * line.rate * 100) / 100;
}

/** The kacha slip saved with the same clientEventId as the invoice, if this bill had kacha lines. */
export function kachaSlipForInvoice(
  invoice: Pick<FinalizedInvoice, 'clientEventId'>,
  kachaSlips: readonly KachaSlip[],
): KachaSlip | undefined {
  return kachaSlips.find((slip) => slip.clientEventId === invoice.clientEventId);
}

/** Two initials for the customer avatar. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const second = parts.length > 1 ? (parts[1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return (first + second).toUpperCase();
}
