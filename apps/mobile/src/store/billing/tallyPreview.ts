// Offline demo Tally XML previews (masters and vouchers) for the phone's share sheet.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { FinalizedInvoice, Shop } from '@kirana/shared';
import type { PartyWithLive, StockItemWithLive } from '../../types';

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateOfflineMastersXmlPreview(
  shop: Shop,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
): string {
  const partyNodes = parties
    .map(
      (p) =>
        `        <TALLYMESSAGE><LEDGER NAME="${escapeXml(p.tallyName)}" ACTION="Create"><NAME>${escapeXml(p.tallyName)}</NAME><PARENT>${p.role === 'SUPPLIER' ? 'Sundry Creditors' : 'Sundry Debtors'}</PARENT></LEDGER></TALLYMESSAGE>`,
    )
    .join('\n');

  const itemNodes = items
    .map(
      (item) =>
        `        <TALLYMESSAGE><STOCKITEM NAME="${escapeXml(item.tallyName)}" ACTION="Create"><NAME>${escapeXml(item.tallyName)}</NAME><BASEUNITS>${escapeXml(item.baseUnit)}</BASEUNITS></STOCKITEM></TALLYMESSAGE>`,
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    `      <REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    '      <REQUESTDATA>',
    partyNodes,
    itemNodes,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}

export function generateOfflineVouchersXmlPreview(
  shop: Shop,
  invoices: readonly FinalizedInvoice[],
): string {
  const voucherNodes = invoices
    .map((inv) => {
      const tallyDate = inv.invoiceDate.replace(/-/g, '');
      return `        <TALLYMESSAGE><VOUCHER VCHTYPE="${inv.voucherType === 'SALES' ? 'Sales' : 'Purchase'}" ACTION="Create"><GUID>${escapeXml(inv.tallyGuid)}</GUID><DATE>${tallyDate}</DATE><VOUCHERNUMBER>${escapeXml(inv.invoiceNumber)}</VOUCHERNUMBER><PARTYLEDGERNAME>${escapeXml(inv.tallyPartyName)}</PARTYLEDGERNAME></VOUCHER></TALLYMESSAGE>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    `      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    '      <REQUESTDATA>',
    voucherNodes,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}
