import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice, Shop } from '@kirana/shared';
import { billHtml, formatMoney, printPageSize } from '../src/print/billHtml';

const regularShop: Shop = {
  id: 'shop-test',
  name: 'Shree Test Kirana',
  tallyCompanyName: 'Shree Test Kirana',
  gstin: '08ABCDE1234F1Z5',
  stateCode: '08',
  stateName: 'Rajasthan',
  gstMode: 'REGULAR',
  tallyCashMode: 'DAILY_SUMMARY',
  phone: '9829012345',
  address: 'Main Bazaar, Udaipur',
} as Shop;

const compositionShop: Shop = { ...regularShop, gstMode: 'COMPOSITION', gstin: '08ABCDE1234F1Z5' } as Shop;

function line(overrides: Partial<FinalizedInvoice['lines'][number]>): FinalizedInvoice['lines'][number] {
  return {
    itemId: 'item-1',
    itemName: 'Fortune Oil 1L',
    tallyItemName: 'Fortune Oil 1L',
    qty: 2,
    unit: 'Pcs',
    rate: 150,
    isTaxInclusive: false,
    gstSlab: 5,
    taxableValue: 285.71,
    cgstRate: 2.5,
    cgstAmount: 7.14,
    sgstRate: 2.5,
    sgstAmount: 7.14,
    igstRate: 0,
    igstAmount: 0,
    lineTotal: 300,
    ...overrides,
  } as FinalizedInvoice['lines'][number];
}

function invoice(overrides: Partial<FinalizedInvoice> = {}): FinalizedInvoice {
  return {
    id: 'inv-1',
    shopId: 'shop-test',
    channel: 'COUNTER',
    invoiceSeries: 'C',
    invoiceNumber: '26-27/C-0001',
    financialYear: '26-27',
    voucherType: 'SALES',
    invoiceDate: '2026-11-29',
    partyName: 'Ramesh Sharma',
    tallyPartyName: 'Ramesh Sharma',
    paymentMode: 'CASH',
    lines: [line({})],
    gstSummary: [
      {
        gstSlab: 5,
        taxableValue: 285.71,
        cgstRate: 2.5,
        cgstAmount: 7.14,
        sgstRate: 2.5,
        sgstAmount: 7.14,
        igstRate: 0,
        igstAmount: 0,
        totalTax: 14.28,
        totalAmount: 300,
      },
    ],
    hsnSummary: [],
    totalTaxableValue: 285.71,
    totalCgst: 7.14,
    totalSgst: 7.14,
    totalIgst: 0,
    roundOff: 0,
    grandTotal: 1234.5,
    clientEventId: 'evt-1',
    tallyGuid: 'guid-1',
    createdAt: '2026-11-29T10:30:00.000Z',
    ...overrides,
  } as FinalizedInvoice;
}

describe('formatMoney', () => {
  it('groups Indian style with two decimals', () => {
    expect(formatMoney(1234.5)).toBe('1,234.50');
    expect(formatMoney(123456)).toBe('1,23,456.00');
    expect(formatMoney(0)).toBe('0.00');
  });
});

describe('billHtml', () => {
  it('contains the bill number, every item and the formatted grand total (thermal)', () => {
    const inv = invoice({
      lines: [line({ itemName: 'Fortune Oil 1L' }), line({ itemId: 'item-2', itemName: 'Tata Salt 1Kg', qty: 1, rate: 28, lineTotal: 28 })],
    });
    const html = billHtml(regularShop, inv, { format: 'thermal', language: 'en' });
    expect(html).toContain('26-27/C-0001');
    expect(html).toContain('Fortune Oil 1L');
    expect(html).toContain('Tata Salt 1Kg');
    expect(html).toContain('Grand Total');
    expect(html).toContain('₹1,234.50');
    expect(html).toContain('size: 58mm auto');
  });

  it('shows the GSTIN for REGULAR shops only', () => {
    expect(billHtml(regularShop, invoice(), { format: 'a4', language: 'en' })).toContain('08ABCDE1234F1Z5');
    expect(billHtml(regularShop, invoice(), { format: 'thermal', language: 'en' })).toContain('08ABCDE1234F1Z5');
    const composition = billHtml(compositionShop, invoice(), { format: 'a4', language: 'en' });
    expect(composition).not.toContain('08ABCDE1234F1Z5');
    expect(composition).not.toContain('GSTIN');
    expect(composition).toContain('Bill of Supply');
  });

  it('uses a Tax Invoice title for REGULAR A4 bills', () => {
    expect(billHtml(regularShop, invoice(), { format: 'a4', language: 'en' })).toContain('Tax Invoice');
  });

  it('shows CGST and SGST for intra-state bills and an IGST line for inter-state bills', () => {
    const intra = billHtml(regularShop, invoice(), { format: 'thermal', language: 'en' });
    expect(intra).toContain('CGST');
    expect(intra).toContain('SGST');
    expect(intra).not.toContain('IGST');

    const interInvoice = invoice({
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 14.28,
      gstSummary: [
        {
          gstSlab: 5,
          taxableValue: 285.71,
          cgstRate: 0,
          cgstAmount: 0,
          sgstRate: 0,
          sgstAmount: 0,
          igstRate: 5,
          igstAmount: 14.28,
          totalTax: 14.28,
          totalAmount: 300,
        },
      ],
      lines: [line({ cgstAmount: 0, sgstAmount: 0, igstRate: 5, igstAmount: 14.28, cgstRate: 0, sgstRate: 0 })],
    });
    expect(billHtml(regularShop, interInvoice, { format: 'thermal', language: 'en' })).toContain('IGST');
    expect(billHtml(regularShop, interInvoice, { format: 'a4', language: 'en' })).toContain('IGST');
  });

  it('escapes HTML in names', () => {
    const inv = invoice({
      partyName: 'Ram <script>alert(1)</script>',
      lines: [line({ itemName: '<script>alert("x")</script> Maggi' })],
    });
    const html = billHtml(regularShop, inv, { format: 'thermal', language: 'en' });
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Maggi');
  });

  it('preserves Hindi item names', () => {
    const inv = invoice({ lines: [line({ itemName: 'सरसों का तेल' })] });
    expect(billHtml(regularShop, inv, { format: 'thermal', language: 'hi' })).toContain('सरसों का तेल');
    expect(billHtml(regularShop, inv, { format: 'a4', language: 'hi' })).toContain('सरसों का तेल');
  });

  it('renders the A4 HSN column and per-slab summary for REGULAR bills', () => {
    const inv = invoice({ lines: [line({ hsnCode: '1508' })] });
    const html = billHtml(regularShop, inv, { format: 'a4', language: 'en' });
    expect(html).toContain('1508');
    expect(html).toContain('Tax summary');
  });
});

describe('printPageSize', () => {
  it('uses a 58mm (about 164pt) wide roll for thermal and A4 otherwise', () => {
    expect(printPageSize('thermal').width).toBe(164);
    expect(printPageSize('a4')).toEqual({ width: 595, height: 842 });
  });
});
