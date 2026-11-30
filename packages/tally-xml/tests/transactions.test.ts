import { describe, expect, it } from 'vitest';
import { ShopTallyProfileSchema } from '@kirana/shared';
import {
  inferShopTallyProfile,
  parseTallyTransactionsXml,
} from '../src/transactions.js';
import {
  TRANSACTIONS_SAMPLE_XML,
  tallyMessage,
  wrapTransactionsEnvelope,
} from './fixtures/transactions-sample.js';

/** TallyPrime writes UTF-16LE with a BOM. */
function toUtf16LeBuffer(xml: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
}

describe('parseTallyTransactionsXml', () => {
  it('returns every live voucher and skips cancelled ones', () => {
    const vouchers = parseTallyTransactionsXml(toUtf16LeBuffer(TRANSACTIONS_SAMPLE_XML));

    expect(vouchers.map((v) => [v.voucherType, v.voucherNumber])).toEqual([
      ['Sales Gst All', '918'],
      ['Sales Gst All', '919'],
      ['Purchases Gst All', '55'],
      ['Receipt', '1'],
    ]);
    const receipt = vouchers.find((v) => v.voucherType === 'Receipt');
    expect(receipt?.lines).toEqual([]);
    expect(receipt?.isInvoice).toBe(false);
  });

  it('skips vouchers flagged as deleted or optional', () => {
    const xml = wrapTransactionsEnvelope(
      [
        `<VOUCHER VCHTYPE="Sales Gst All"><VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME><GUID>d1</GUID><VOUCHERNUMBER>1</VOUCHERNUMBER><DATE>20261001</DATE><ISDELETED>Yes</ISDELETED></VOUCHER>`,
        `<VOUCHER VCHTYPE="Sales Gst All"><VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME><GUID>o1</GUID><VOUCHERNUMBER>2</VOUCHERNUMBER><DATE>20261001</DATE><ISOPTIONAL>Yes</ISOPTIONAL></VOUCHER>`,
      ]
        .map((v) => tallyMessage(v))
        .join('\n'),
    );

    expect(parseTallyTransactionsXml(toUtf16LeBuffer(xml))).toEqual([]);
  });

  it('parses the first sales line with exact paise, HSN, unit and IGST slab', () => {
    const [sale] = parseTallyTransactionsXml(toUtf16LeBuffer(TRANSACTIONS_SAMPLE_XML));

    expect(sale?.guid).toBe('sales-918-guid');
    expect(sale?.date).toBe('2026-10-01');
    expect(sale?.partyLedgerName).toBe('Cash');
    expect(sale?.isInvoice).toBe(true);
    expect(sale?.ledgerNames).toEqual(['Cash', 'Sales GST']);
    expect(sale?.lines[0]).toEqual({
      stockItemName: 'ZB POUCH SMALL MIX 5/-',
      hsnCode: '33074100',
      qty: 5,
      unit: 'Pkt',
      rateExclPaise: 10476,
      rateInclPaise: 11000,
      amountPaise: 52380,
      gstSlab: 5,
      ledgerName: 'Sales GST',
    });
  });

  it('adds CGST and SGST rates into the slab when there is no IGST row', () => {
    const vouchers = parseTallyTransactionsXml(toUtf16LeBuffer(TRANSACTIONS_SAMPLE_XML));
    const line = vouchers.find((v) => v.guid === 'sales-919-guid')?.lines[0];

    expect(line?.gstSlab).toBe(18);
    expect(line?.rateInclPaise).toBeUndefined();
    expect(line?.amountPaise).toBe(20000);
  });

  it('reads the purchase line and its tax-exclusive rate', () => {
    const purchase = parseTallyTransactionsXml(toUtf16LeBuffer(TRANSACTIONS_SAMPLE_XML))
      .find((v) => v.voucherType === 'Purchases Gst All');

    expect(purchase?.lines[0]).toMatchObject({
      stockItemName: 'ZB POUCH SMALL MIX 5/-',
      qty: 10,
      unit: 'Pkt',
      rateExclPaise: 9000,
      amountPaise: 90000,
      gstSlab: 5,
      ledgerName: 'Purchase GST',
    });
  });
});

describe('inferShopTallyProfile', () => {
  it('infers the sales and purchase voucher types and ledgers from the export', () => {
    const vouchers = parseTallyTransactionsXml(toUtf16LeBuffer(TRANSACTIONS_SAMPLE_XML));
    const profile = inferShopTallyProfile(vouchers);

    expect(profile).toEqual({
      salesVoucherTypes: ['Sales Gst All'],
      purchaseVoucherTypes: ['Purchases Gst All'],
      salesVoucherTypeForExport: 'Sales Gst All',
      salesLedger: 'Sales GST',
      cgstLedger: 'CGST',
      sgstLedger: 'SGST',
      roundOffLedger: 'Round Off',
      cashLedger: 'Cash',
      genericCreditLedger: 'DEBTORS',
    });
    expect(profile).not.toHaveProperty('igstLedger');
    expect(() => ShopTallyProfileSchema.parse(profile)).not.toThrow();
  });
});
