/**
 * Synthetic Tally transactions export (Voucher Register) with the same shape as a real
 * TallyPrime export. Tests encode it to UTF-16LE with a BOM, as TallyPrime writes it.
 */

/** Wraps voucher XML in the standard ENVELOPE/BODY/IMPORTDATA/REQUESTDATA/TALLYMESSAGE shape. */
export function wrapTransactionsEnvelope(vouchersXml: string): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Data</TYPE>
    <ID>Voucher Register</ID>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Voucher Register</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>
${vouchersXml}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/** Wraps one VOUCHER element in its own TALLYMESSAGE, as TallyPrime does. */
export function tallyMessage(voucherXml: string): string {
  return `        <TALLYMESSAGE xmlns:UDF="TallyUDF">\n${voucherXml}\n        </TALLYMESSAGE>`;
}

const SALES_918_ZB_POUCH = `
          <VOUCHER VCHTYPE="Sales Gst All" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>20261001</DATE>
            <VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME>
            <GUID>sales-918-guid</GUID>
            <VOUCHERNUMBER>918</VOUCHERNUMBER>
            <PARTYLEDGERNAME>Cash</PARTYLEDGERNAME>
            <ISINVOICE>Yes</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>No</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>ZB POUCH SMALL MIX 5/-</STOCKITEMNAME>
              <GSTHSNNAME>33074100</GSTHSNNAME>
              <RATE>104.76/Pkt</RATE>
              <INCLVATRATE>110.00/Pkt</INCLVATRATE>
              <AMOUNT>523.80</AMOUNT>
              <ACTUALQTY> 5 Pkt</ACTUALQTY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                <GSTRATE> 5</GSTRATE>
              </RATEDETAILS.LIST>
              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>Sales GST</LEDGERNAME>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Cash</LEDGERNAME>
              <AMOUNT>-523.80</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Sales GST</LEDGERNAME>
              <AMOUNT>523.80</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>`;

const SALES_919_CGST_SGST = `
          <VOUCHER VCHTYPE="Sales Gst All" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>20261002</DATE>
            <VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME>
            <GUID>sales-919-guid</GUID>
            <VOUCHERNUMBER>919</VOUCHERNUMBER>
            <PARTYLEDGERNAME>DEBTORS</PARTYLEDGERNAME>
            <ISINVOICE>Yes</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>No</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>TEST CGST SGST ITEM</STOCKITEMNAME>
              <GSTHSNNAME>21069099</GSTHSNNAME>
              <RATE>100.00/Pic</RATE>
              <AMOUNT>200.00</AMOUNT>
              <ACTUALQTY> 2 Pic</ACTUALQTY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD>
                <GSTRATE> 9</GSTRATE>
              </RATEDETAILS.LIST>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>SGST</GSTRATEDUTYHEAD>
                <GSTRATE> 9</GSTRATE>
              </RATEDETAILS.LIST>
              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>Sales GST</LEDGERNAME>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>DEBTORS</LEDGERNAME>
              <AMOUNT>-236.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Sales GST</LEDGERNAME>
              <AMOUNT>200.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>CGST</LEDGERNAME>
              <AMOUNT>18.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>SGST</LEDGERNAME>
              <AMOUNT>18.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Round Off</LEDGERNAME>
              <AMOUNT>0.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>`;

const SALES_920_CANCELLED = `
          <VOUCHER VCHTYPE="Sales Gst All" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>20261003</DATE>
            <VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME>
            <GUID>sales-920-guid</GUID>
            <VOUCHERNUMBER>920</VOUCHERNUMBER>
            <PARTYLEDGERNAME>Cash</PARTYLEDGERNAME>
            <ISINVOICE>Yes</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>Yes</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>ZB POUCH SMALL MIX 5/-</STOCKITEMNAME>
              <GSTHSNNAME>33074100</GSTHSNNAME>
              <RATE>104.76/Pkt</RATE>
              <AMOUNT>104.76</AMOUNT>
              <ACTUALQTY> 1 Pkt</ACTUALQTY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                <GSTRATE> 5</GSTRATE>
              </RATEDETAILS.LIST>
              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>Sales GST</LEDGERNAME>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Cash</LEDGERNAME>
              <AMOUNT>-104.76</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Sales GST</LEDGERNAME>
              <AMOUNT>104.76</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>`;

const PURCHASE_55 = `
          <VOUCHER VCHTYPE="Purchases Gst All" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>20261004</DATE>
            <VOUCHERTYPENAME>Purchases Gst All</VOUCHERTYPENAME>
            <GUID>purchase-55-guid</GUID>
            <VOUCHERNUMBER>55</VOUCHERNUMBER>
            <PARTYLEDGERNAME>Maheshwari Wholesale Traders</PARTYLEDGERNAME>
            <ISINVOICE>Yes</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>No</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>ZB POUCH SMALL MIX 5/-</STOCKITEMNAME>
              <GSTHSNNAME>33074100</GSTHSNNAME>
              <RATE>90.00/Pkt</RATE>
              <AMOUNT>900.00</AMOUNT>
              <ACTUALQTY> 10 Pkt</ACTUALQTY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                <GSTRATE> 5</GSTRATE>
              </RATEDETAILS.LIST>
              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>Purchase GST</LEDGERNAME>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Maheshwari Wholesale Traders</LEDGERNAME>
              <AMOUNT>945.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Purchase GST</LEDGERNAME>
              <AMOUNT>-900.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>IGST</LEDGERNAME>
              <AMOUNT>-45.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>`;

const RECEIPT_1 = `
          <VOUCHER VCHTYPE="Receipt" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>20261005</DATE>
            <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>
            <GUID>receipt-1-guid</GUID>
            <VOUCHERNUMBER>1</VOUCHERNUMBER>
            <PARTYLEDGERNAME>Ramesh Sharma</PARTYLEDGERNAME>
            <ISINVOICE>No</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>No</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Cash</LEDGERNAME>
              <AMOUNT>200.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Ramesh Sharma</LEDGERNAME>
              <AMOUNT>-200.00</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
          </VOUCHER>`;

/** Sales 918 (Cash), 919 (DEBTORS, CGST+SGST), cancelled sales 920, purchase 55, receipt 1. */
export const TRANSACTIONS_SAMPLE_XML = wrapTransactionsEnvelope(
  [SALES_918_ZB_POUCH, SALES_919_CGST_SGST, SALES_920_CANCELLED, PURCHASE_55, RECEIPT_1]
    .map((voucher) => tallyMessage(voucher))
    .join('\n'),
);
