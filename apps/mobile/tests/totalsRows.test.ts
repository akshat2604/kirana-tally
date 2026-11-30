import { describe, expect, it } from 'vitest';
import { calculateGstInvoice, type InvoiceLineInput } from '@kirana/shared';
import { buildTotalsRows, type TotalsRow } from '../src/components/bill/totalsRows';

function line(overrides: Partial<InvoiceLineInput> & Pick<InvoiceLineInput, 'gstSlab' | 'rate' | 'qty'>): InvoiceLineInput {
  return {
    itemId: `item-${overrides.gstSlab}-${overrides.rate}`,
    itemName: 'Test item',
    unit: 'Pkt',
    isTaxInclusive: false,
    ...overrides,
  };
}

const MIXED: InvoiceLineInput[] = [
  line({ gstSlab: 5, rate: 110, qty: 5 }),
  line({ gstSlab: 18, rate: 47.3, qty: 3 }),
  line({ gstSlab: 0, rate: 20, qty: 2 }),
  line({ gstSlab: 12, rate: 99.99, qty: 1 }),
];

const paise = (rupees: number) => Math.round(rupees * 100);
const sumKinds = (rows: TotalsRow[], kinds: string[]) =>
  rows.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + r.paise, 0);
const totalOf = (rows: TotalsRow[]) => rows.find((r) => r.kind === 'total')!.paise;

describe('buildTotalsRows', () => {
  it('matches the calculateGstInvoice grand total exactly in paise for a mixed-slab bill', () => {
    const rows = buildTotalsRows(MIXED);
    // Independent reference: same engine, real intra-state codes.
    const reference = calculateGstInvoice(MIXED, {
      gstMode: 'REGULAR',
      shopStateCode: '08',
      partyStateCode: '08',
      enableRoundOff: true,
    });
    expect(totalOf(rows)).toBe(paise(reference.grandTotal));
    expect(paise(reference.grandTotal)).toBe(Math.round(reference.grandTotal * 100));
  });

  it('keeps the invariant taxable + tax + round off === total', () => {
    const rows = buildTotalsRows(MIXED);
    const sum = sumKinds(rows, ['taxable', 'cgst', 'sgst', 'igst', 'roundOff']);
    expect(sum).toBe(totalOf(rows));
  });

  it('emits one CGST and SGST row per non-zero slab and skips the 0% slab', () => {
    const rows = buildTotalsRows(MIXED);
    const cgstRates = rows.filter((r) => r.kind === 'cgst').map((r) => r.rate);
    const sgstRates = rows.filter((r) => r.kind === 'sgst').map((r) => r.rate);
    expect(cgstRates).toEqual([2.5, 6, 9]);
    expect(sgstRates).toEqual([2.5, 6, 9]);
    expect(rows.some((r) => r.kind === 'igst')).toBe(false);
  });

  it('shows IGST instead of CGST and SGST for an inter-state bill, with the same total', () => {
    const intra = buildTotalsRows(MIXED);
    const inter = buildTotalsRows(MIXED, { interState: true });
    expect(inter.some((r) => r.kind === 'cgst' || r.kind === 'sgst')).toBe(false);
    const igstRates = inter.filter((r) => r.kind === 'igst').map((r) => r.rate);
    expect(igstRates).toEqual([5, 12, 18]);
    expect(totalOf(inter)).toBe(totalOf(intra));
    expect(sumKinds(inter, ['taxable', 'igst', 'roundOff'])).toBe(totalOf(inter));
  });

  it('shows only Taxable and Total for a 0% bill', () => {
    const rows = buildTotalsRows([line({ gstSlab: 0, rate: 40, qty: 3 })]);
    expect(rows.map((r) => r.kind)).toEqual(['taxable', 'total']);
    expect(rows[0].paise).toBe(paise(120));
    expect(totalOf(rows)).toBe(paise(120));
  });

  it('omits the round-off row when the total is already a whole rupee', () => {
    const rows = buildTotalsRows([line({ gstSlab: 0, rate: 40, qty: 3 })]);
    expect(rows.some((r) => r.kind === 'roundOff')).toBe(false);
  });

  it('shows a non-zero round-off row that balances the bill', () => {
    const rows = buildTotalsRows([line({ gstSlab: 5, rate: 10.1, qty: 1 })]);
    const roundOff = rows.find((r) => r.kind === 'roundOff');
    expect(roundOff).toBeDefined();
    expect(Math.abs(roundOff!.paise)).toBeLessThanOrEqual(50);
    expect(totalOf(rows) % 100).toBe(0);
  });

  it('adds a kacha row after Total without changing the Total', () => {
    const without = buildTotalsRows(MIXED);
    const withKacha = buildTotalsRows(MIXED, { kachaTotalPaise: 12345 });
    expect(totalOf(withKacha)).toBe(totalOf(without));
    const last = withKacha[withKacha.length - 1];
    expect(last).toEqual({ kind: 'kacha', paise: 12345 });
    expect(withKacha.filter((r) => r.kind === 'kacha')).toHaveLength(1);
  });

  it('omits the kacha row when the amount is zero or absent', () => {
    expect(buildTotalsRows(MIXED, { kachaTotalPaise: 0 }).some((r) => r.kind === 'kacha')).toBe(false);
    expect(buildTotalsRows(MIXED).some((r) => r.kind === 'kacha')).toBe(false);
  });
});
