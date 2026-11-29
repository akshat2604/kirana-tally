import type { FinalizedInvoice, PaymentMode } from '@kirana/shared';

/** Pure helpers for the Past Bills view (kept out of React so they are unit-testable). */

export type BillPaymentFilter = 'ALL' | PaymentMode;

export interface BillDayGroup {
  /** `YYYY-MM-DD` of the bill date. */
  date: string;
  invoices: FinalizedInvoice[];
  total: number;
}

export interface BillSummary {
  count: number;
  total: number;
  cash: number;
  upi: number;
  udhaar: number;
}

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function localIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Newest first: by bill date, then by creation time. */
export function sortInvoicesNewestFirst(invoices: readonly FinalizedInvoice[]): FinalizedInvoice[] {
  return [...invoices].sort(
    (a, b) =>
      b.invoiceDate.localeCompare(a.invoiceDate) || b.createdAt.localeCompare(a.createdAt),
  );
}

export function filterInvoices(
  invoices: readonly FinalizedInvoice[],
  opts: { query?: string; payment?: BillPaymentFilter },
): FinalizedInvoice[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const payment = opts.payment ?? 'ALL';
  return invoices.filter((inv) => {
    if (payment !== 'ALL' && inv.paymentMode !== payment) return false;
    if (!q) return true;
    return (
      inv.invoiceNumber.toLowerCase().includes(q) ||
      inv.partyName.toLowerCase().includes(q) ||
      String(Math.round(inv.grandTotal)).includes(q) ||
      inv.lines.some((l) => l.itemName.toLowerCase().includes(q))
    );
  });
}

export function groupInvoicesByDay(invoices: readonly FinalizedInvoice[]): BillDayGroup[] {
  const groups = new Map<string, FinalizedInvoice[]>();
  for (const inv of sortInvoicesNewestFirst(invoices)) {
    const list = groups.get(inv.invoiceDate) ?? [];
    list.push(inv);
    groups.set(inv.invoiceDate, list);
  }
  return [...groups.entries()].map(([date, list]) => ({
    date,
    invoices: list,
    total: round2(list.reduce((s, i) => s + i.grandTotal, 0)),
  }));
}

export function summarizeInvoices(invoices: readonly FinalizedInvoice[]): BillSummary {
  const sum = (mode: PaymentMode) =>
    round2(invoices.filter((i) => i.paymentMode === mode).reduce((s, i) => s + i.grandTotal, 0));
  return {
    count: invoices.length,
    total: round2(invoices.reduce((s, i) => s + i.grandTotal, 0)),
    cash: sum('CASH'),
    upi: sum('UPI'),
    udhaar: sum('CREDIT'),
  };
}

/** "Today" / "Yesterday" / "Fri, 27 Nov" — labels for day headers. */
export function dayLabel(
  date: string,
  labels: { today: string; yesterday: string },
  now: Date = new Date(),
  locale = 'en-IN',
): string {
  const today = localIsoDate(now);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (date === today) return labels.today;
  if (date === localIsoDate(y)) return labels.yesterday;
  const [yy, mm, dd] = date.split('-').map(Number);
  const d = new Date(yy!, (mm ?? 1) - 1, dd ?? 1);
  try {
    return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  } catch {
    return date;
  }
}

/** "4:35 pm" from an ISO timestamp, or '' if it can't be read. */
export function timeLabel(iso: string, locale = 'en-IN'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}
