import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice } from '@kirana/shared';
import type { ParsedTallyVoucher } from '@kirana/tally-xml';
import { scoreAgainstTally } from '../src/services/kachaScore.js';

// Synthetic items and dates only.
const DATE = '2026-10-01';

function invoice(id: string, date: string, lines: Array<{ name: string; qty: number; taxable: number }>): FinalizedInvoice {
  const taxable = lines.reduce((sum, line) => sum + line.taxable, 0);
  const gross = Math.round(taxable * 1.05 * 100) / 100;
  return {
    id,
    shopId: 'shop-score-test',
    invoiceDate: date,
    tallyPartyName: 'Cash',
    grandTotal: gross,
    lines: lines.map((line) => ({
      itemId: `item-${line.name}`,
      itemName: line.name,
      tallyItemName: line.name,
      qty: line.qty,
      unit: 'Pkt',
      rate: line.taxable / line.qty,
      isTaxInclusive: false,
      gstSlab: 5,
      taxableValue: line.taxable,
      cgstRate: 2.5,
      cgstAmount: line.taxable * 0.025,
      sgstRate: 2.5,
      sgstAmount: line.taxable * 0.025,
      igstRate: 0,
      igstAmount: 0,
      lineTotal: line.taxable * 1.05,
    })),
    totalTaxableValue: taxable,
  } as unknown as FinalizedInvoice;
}

function voucher(number: string, date: string, lines: Array<{ name: string; qty: number; amountPaise: number }>): ParsedTallyVoucher {
  return {
    guid: `guid-${number}`,
    voucherType: 'Sales Gst All',
    voucherNumber: number,
    date,
    partyLedgerName: 'Cash',
    isInvoice: true,
    ledgerNames: ['Sales GST', 'CGST', 'SGST', 'Cash'],
    lines: lines.map((line) => ({
      stockItemName: line.name,
      qty: line.qty,
      unit: 'Pkt',
      rateExclPaise: Math.round(line.amountPaise / line.qty),
      amountPaise: line.amountPaise,
      gstSlab: 5,
    })),
  };
}

describe('scoreAgainstTally', () => {
  it('matches an identical bill with full line accuracy and no total difference', () => {
    const inv = invoice('inv-1', DATE, [
      { name: 'Atta 5Kg', qty: 2, taxable: 100 },
      { name: 'Sugar 1Kg', qty: 1, taxable: 50 },
    ]);
    const tally = voucher('918', DATE, [
      { name: 'Atta 5Kg', qty: 2, amountPaise: 10000 },
      { name: 'Sugar 1Kg', qty: 1, amountPaise: 5000 },
    ]);

    const [row] = scoreAgainstTally([inv], [tally]);

    expect(row).toMatchObject({
      invoiceId: 'inv-1',
      tallyVoucherNumber: '918',
      matched: true,
      lineAccuracy: 1,
      totalDiffPaise: 0,
      diffs: [],
    });
  });

  it('counts a wrong qty as one bad line and names the item in a diff', () => {
    const inv = invoice('inv-2', DATE, [
      { name: 'Atta 5Kg', qty: 2, taxable: 100 },
      { name: 'Sugar 1Kg', qty: 1, taxable: 50 },
    ]);
    // Same totals, but Tally recorded Atta as 4 units at the same amount.
    const tally = voucher('919', DATE, [
      { name: 'Atta 5Kg', qty: 4, amountPaise: 10000 },
      { name: 'Sugar 1Kg', qty: 1, amountPaise: 5000 },
    ]);

    const [row] = scoreAgainstTally([inv], [tally]);

    expect(row?.matched).toBe(true);
    expect(row?.lineAccuracy).toBe(0.5);
    expect(row?.totalDiffPaise).toBe(0);
    expect(row?.diffs.some((diff) => diff.includes('Atta 5Kg'))).toBe(true);
  });

  it('reports no match when Tally has no bill that day', () => {
    const inv = invoice('inv-3', DATE, [{ name: 'Atta 5Kg', qty: 1, taxable: 100 }]);
    const tally = voucher('920', '2026-10-02', [{ name: 'Atta 5Kg', qty: 1, amountPaise: 10000 }]);

    const [row] = scoreAgainstTally([inv], [tally]);

    expect(row).toMatchObject({ invoiceId: 'inv-3', matched: false });
    expect(row?.tallyVoucherNumber).toBeUndefined();
  });
});
