import { calculateGstInvoice, type InvoiceLineInput } from '@kirana/shared';

// Pure builder for the Bill totals card (no React). All money is integer paise.
// GST maths comes only from calculateGstInvoice in @kirana/shared; this file only reshapes its output.

export type TotalsRowKind = 'taxable' | 'cgst' | 'sgst' | 'igst' | 'roundOff' | 'total' | 'kacha';

export interface TotalsRow {
  kind: TotalsRowKind;
  /** Rate in percent for tax rows (e.g. 2.5); undefined otherwise. */
  rate?: number;
  /** Amount in paise. Round-off may be negative. */
  paise: number;
}

export interface TotalsOptions {
  /** Party is in another state: IGST replaces CGST+SGST. */
  interState?: boolean;
  /** Kacha (not on the pakka bill) amount in paise; shown as its own row when > 0, never part of Total. */
  kachaTotalPaise?: number;
}

const toPaise = (rupees: number): number => Math.round(rupees * 100);

/**
 * Rows for the totals card: Taxable, one CGST + SGST pair (or IGST) per GST slab,
 * Round off (only when non-zero), Total, and an optional Kacha row placed after Total.
 * Zero tax amounts are dropped, so a 0% bill shows only Taxable and Total.
 */
export function buildTotalsRows(
  lines: readonly InvoiceLineInput[],
  opts: TotalsOptions = {},
): TotalsRow[] {
  const interState = opts.interState ?? false;
  // calculateGstInvoice decides inter-state by comparing party and shop state codes.
  // Two distinct placeholder codes give the requested tax split without a real state.
  const result = calculateGstInvoice(lines, {
    gstMode: 'REGULAR',
    shopStateCode: '__shop__',
    partyStateCode: interState ? '__party__' : '__shop__',
    enableRoundOff: true,
  });

  const rows: TotalsRow[] = [{ kind: 'taxable', paise: toPaise(result.totalTaxableValue) }];

  for (const slab of result.gstSummary) {
    if (interState) {
      const paise = toPaise(slab.igstAmount);
      if (paise !== 0) rows.push({ kind: 'igst', rate: slab.igstRate, paise });
      continue;
    }
    const cgst = toPaise(slab.cgstAmount);
    const sgst = toPaise(slab.sgstAmount);
    if (cgst !== 0) rows.push({ kind: 'cgst', rate: slab.cgstRate, paise: cgst });
    if (sgst !== 0) rows.push({ kind: 'sgst', rate: slab.sgstRate, paise: sgst });
  }

  const roundOff = toPaise(result.roundOff);
  if (roundOff !== 0) rows.push({ kind: 'roundOff', paise: roundOff });

  rows.push({ kind: 'total', paise: toPaise(result.grandTotal) });

  const kacha = opts.kachaTotalPaise ?? 0;
  if (kacha > 0) rows.push({ kind: 'kacha', paise: kacha });

  return rows;
}
