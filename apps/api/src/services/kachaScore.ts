/**
 * Scores practice bills (Kiran finalized invoices held in practice mode) against the bills the
 * shopkeeper really made in Tally on the same day. Works on counts and paise only.
 */
import { toPaise, type FinalizedInvoice } from '@kirana/shared';
import type { ParsedTallyLine, ParsedTallyVoucher } from '@kirana/tally-xml';

export interface KachaScoreRow {
  invoiceId: string;
  tallyVoucherNumber?: string;
  matched: boolean;
  lineAccuracy: number /*0..1*/;
  totalDiffPaise: number;
  diffs: string[];
}

type InvoiceLine = FinalizedInvoice['lines'][number];

const QTY_EPSILON = 0.001;
const LINE_AMOUNT_TOLERANCE_PAISE = 50;
const TOTAL_TOLERANCE_PAISE = 100;

/** Tally's gross for a voucher: each line's amount plus its GST at the line slab (round-off ignored). */
function voucherGrossPaise(voucher: ParsedTallyVoucher): number {
  return voucher.lines.reduce((sum, line) => {
    const gst = Math.round((line.amountPaise * (line.gstSlab ?? 0)) / 100);
    return sum + line.amountPaise + gst;
  }, 0);
}

function acceptedPartyNames(
  invoice: FinalizedInvoice,
  partyTallyNames?: Record<string, string>,
): Set<string> {
  const names = new Set<string>([invoice.tallyPartyName]);
  const fromParty = invoice.partyId ? partyTallyNames?.[invoice.partyId] : undefined;
  if (fromParty) names.add(fromParty);
  return names;
}

/** Line amount compared with Tally's AMOUNT, which is the tax-exclusive value. */
function invoiceLineAmountPaise(line: InvoiceLine): number {
  return toPaise(line.taxableValue);
}

function lineIsCorrect(invoiceLine: InvoiceLine, tallyLine: ParsedTallyLine): boolean {
  return (
    tallyLine.stockItemName === invoiceLine.tallyItemName &&
    Math.abs(tallyLine.qty - invoiceLine.qty) < QTY_EPSILON &&
    Math.abs(tallyLine.amountPaise - invoiceLineAmountPaise(invoiceLine)) <=
      LINE_AMOUNT_TOLERANCE_PAISE
  );
}

function scoreLines(
  invoice: FinalizedInvoice,
  voucher: ParsedTallyVoucher,
): { correct: number; diffs: string[] } {
  const used = new Set<number>();
  const diffs: string[] = [];
  let correct = 0;

  for (const invoiceLine of invoice.lines) {
    const exact = voucher.lines.findIndex(
      (tallyLine, i) => !used.has(i) && lineIsCorrect(invoiceLine, tallyLine),
    );
    if (exact !== -1) {
      used.add(exact);
      correct += 1;
      continue;
    }
    const sameItem = voucher.lines.findIndex(
      (tallyLine, i) => !used.has(i) && tallyLine.stockItemName === invoiceLine.tallyItemName,
    );
    if (sameItem === -1) {
      diffs.push(`${invoiceLine.tallyItemName}: in practice bill only`);
      continue;
    }
    used.add(sameItem);
    const tallyLine = voucher.lines[sameItem]!;
    const parts: string[] = [];
    if (Math.abs(tallyLine.qty - invoiceLine.qty) >= QTY_EPSILON) {
      parts.push(`qty ${invoiceLine.qty} practice vs ${tallyLine.qty} Tally`);
    }
    const amountDiff = invoiceLineAmountPaise(invoiceLine) - tallyLine.amountPaise;
    if (Math.abs(amountDiff) > LINE_AMOUNT_TOLERANCE_PAISE) {
      const sign = amountDiff > 0 ? '+' : '';
      parts.push(`amount ${sign}${(amountDiff / 100).toFixed(2)} practice vs Tally`);
    }
    diffs.push(`${invoiceLine.tallyItemName}: ${parts.join(', ')}`);
  }

  voucher.lines.forEach((tallyLine, i) => {
    if (!used.has(i)) diffs.push(`${tallyLine.stockItemName}: in Tally bill only`);
  });

  return { correct, diffs };
}

/**
 * For each practice invoice, finds the Tally voucher with the same date, party ledger and grand
 * total (within Rs 1), preferring the closest total among unused vouchers, then scores its lines.
 * Rows come back in invoice order. `partyTallyNames` maps Kiran party ids to Tally ledger names;
 * the invoice's own `tallyPartyName` (Cash, DEBTORS or the party) is always accepted.
 */
export function scoreAgainstTally(
  invoices: FinalizedInvoice[],
  vouchers: ParsedTallyVoucher[],
  partyTallyNames?: Record<string, string>,
): KachaScoreRow[] {
  const used = new Set<number>();
  return invoices.map((invoice): KachaScoreRow => {
    const partyNames = acceptedPartyNames(invoice, partyTallyNames);
    const invoiceTotal = toPaise(invoice.grandTotal);

    let best: { index: number; diff: number } | undefined;
    vouchers.forEach((voucher, index) => {
      if (used.has(index)) return;
      if (voucher.date !== invoice.invoiceDate) return;
      if (!partyNames.has(voucher.partyLedgerName)) return;
      const diff = Math.abs(voucherGrossPaise(voucher) - invoiceTotal);
      if (diff > TOTAL_TOLERANCE_PAISE) return;
      if (!best || diff < best.diff) best = { index, diff };
    });

    if (!best) {
      return {
        invoiceId: invoice.id,
        matched: false,
        lineAccuracy: 0,
        totalDiffPaise: 0,
        diffs: ['no Tally bill on this date for this party'],
      };
    }

    used.add(best.index);
    const voucher = vouchers[best.index]!;
    const { correct, diffs } = scoreLines(invoice, voucher);
    return {
      invoiceId: invoice.id,
      ...(voucher.voucherNumber ? { tallyVoucherNumber: voucher.voucherNumber } : {}),
      matched: true,
      lineAccuracy: invoice.lines.length === 0 ? 1 : correct / invoice.lines.length,
      totalDiffPaise: voucherGrossPaise(voucher) - invoiceTotal,
      diffs,
    };
  });
}
