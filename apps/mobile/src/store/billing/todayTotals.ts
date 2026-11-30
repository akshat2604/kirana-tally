// Today's sales totals for the Bill hero.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
export interface TodayTotals {
  /** Sum of today's finalized GST invoices (pakka). */
  pakka: number;
  /** Sum of today's kacha slips (not on the GST bill, not in Tally). */
  kacha: number;
  pakkaCount: number;
  kachaCount: number;
}

/**
 * Today's turnover split into pakka (invoices) and kacha (kacha slips). Rupee sums are rounded to
 * paise so float noise never shows up on the screen.
 */
export function todayTotals(
  invoices: readonly { invoiceDate: string; grandTotal: number }[],
  kachaSlips: readonly { date: string; total: number }[] | undefined,
  todayIso: string,
): TodayTotals {
  const todayInvoices = invoices.filter((inv) => inv.invoiceDate === todayIso);
  const todaySlips = (kachaSlips ?? []).filter((slip) => slip.date === todayIso);
  const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    pakka: sum(todayInvoices.map((inv) => inv.grandTotal)),
    kacha: sum(todaySlips.map((slip) => slip.total)),
    pakkaCount: todayInvoices.length,
    kachaCount: todaySlips.length,
  };
}
