import { XMLParser } from 'fast-xml-parser';
import { toPaise, type ShopTallyProfile } from '@kirana/shared';
import {
  asArray,
  cleanTallyText,
  decodeTallyXmlBuffer,
  parseTallyAmount,
  parseTallyQuantity,
  parseTallyRate,
  sanitizeTallyXmlForImport,
} from './xml-utils.js';

export interface ParsedTallyLine {
  stockItemName: string;
  hsnCode?: string;
  qty: number;
  unit: string;
  /** Tax-exclusive rate per unit, from RATE. */
  rateExclPaise: number;
  /** Tax-inclusive rate per unit, from INCLVATRATE when present. */
  rateInclPaise?: number;
  /** Absolute line amount, from AMOUNT. */
  amountPaise: number;
  /** IGST rate, or CGST + SGST when there is no IGST row. */
  gstSlab?: number;
  /** First ledger in ACCOUNTINGALLOCATIONS.LIST. */
  ledgerName?: string;
}

export interface ParsedTallyVoucher {
  guid: string;
  voucherType: string;
  voucherNumber: string;
  /** YYYY-MM-DD, or '' when the export has no usable DATE. */
  date: string;
  partyLedgerName: string;
  isInvoice: boolean;
  /** Every LEDGERNAME on ALLLEDGERENTRIES / LEDGERENTRIES, in document order. */
  ledgerNames: string[];
  lines: ParsedTallyLine[];
}

type XmlNode = Record<string, unknown>;

const transactionParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
});

function isRecord(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Collects every VOUCHER element in the tree; does not look inside a voucher. */
function collectVoucherNodes(node: unknown, out: XmlNode[]): void {
  if (Array.isArray(node)) {
    for (const child of node) collectVoucherNodes(child, out);
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'VOUCHER') {
      for (const voucher of asArray(value)) {
        if (isRecord(voucher)) out.push(voucher);
      }
    } else {
      collectVoucherNodes(value, out);
    }
  }
}

function textOf(node: XmlNode, key: string): string {
  return cleanTallyText(asArray(node[key])[0]);
}

function recordsOf(node: XmlNode, key: string): XmlNode[] {
  return asArray(node[key]).filter(isRecord);
}

function isYes(node: XmlNode, key: string): boolean {
  return textOf(node, key).toLowerCase() === 'yes';
}

function parseTallyDate(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
}

function parseGstLine(node: XmlNode): { igst?: number; cgst?: number; sgst?: number } {
  const rates: { igst?: number; cgst?: number; sgst?: number } = {};
  for (const detail of recordsOf(node, 'RATEDETAILS.LIST')) {
    const head = textOf(detail, 'GSTRATEDUTYHEAD').toUpperCase();
    const rate = Number.parseFloat(textOf(detail, 'GSTRATE').replace(/[%\s]/g, ''));
    if (!Number.isFinite(rate)) continue;
    if (head === 'IGST') rates.igst = rate;
    else if (head === 'CGST') rates.cgst = rate;
    else if (head === 'SGST') rates.sgst = rate;
  }
  return rates;
}

function parseInventoryLine(node: XmlNode): ParsedTallyLine | null {
  const stockItemName = textOf(node, 'STOCKITEMNAME');
  if (!stockItemName) return null;

  const hsnCode = textOf(node, 'GSTHSNNAME');
  const quantity = parseTallyQuantity(asArray(node['ACTUALQTY'])[0]);
  const rate = parseTallyRate(asArray(node['RATE'])[0]);
  const amount = parseTallyAmount(asArray(node['AMOUNT'])[0]);

  const inclusiveText = textOf(node, 'INCLVATRATE');
  const rateInclPaise = inclusiveText
    ? toPaise(parseTallyRate(inclusiveText).rate)
    : undefined;

  const { igst, cgst, sgst } = parseGstLine(node);
  const gstSlab =
    igst ?? (cgst !== undefined || sgst !== undefined ? (cgst ?? 0) + (sgst ?? 0) : undefined);

  let ledgerName: string | undefined;
  for (const allocation of recordsOf(node, 'ACCOUNTINGALLOCATIONS.LIST')) {
    const name = textOf(allocation, 'LEDGERNAME');
    if (name) {
      ledgerName = name;
      break;
    }
  }

  return {
    stockItemName,
    ...(hsnCode ? { hsnCode } : {}),
    qty: quantity.qty,
    unit: quantity.unit ?? '',
    rateExclPaise: toPaise(rate.rate),
    ...(rateInclPaise !== undefined ? { rateInclPaise } : {}),
    amountPaise: toPaise(Math.abs(amount)),
    ...(gstSlab !== undefined ? { gstSlab } : {}),
    ...(ledgerName ? { ledgerName } : {}),
  };
}

function parseVoucher(node: XmlNode): ParsedTallyVoucher {
  const inventoryEntries = recordsOf(node, 'ALLINVENTORYENTRIES.LIST');
  const entries =
    inventoryEntries.length > 0 ? inventoryEntries : recordsOf(node, 'INVENTORYENTRIES.LIST');

  const ledgerNames: string[] = [];
  for (const key of ['ALLLEDGERENTRIES.LIST', 'LEDGERENTRIES.LIST']) {
    for (const entry of recordsOf(node, key)) {
      const name = textOf(entry, 'LEDGERNAME');
      if (name) ledgerNames.push(name);
    }
  }

  const voucherType =
    textOf(node, 'VOUCHERTYPENAME') || cleanTallyText(node['@_VCHTYPE']);

  return {
    guid: textOf(node, 'GUID'),
    voucherType,
    voucherNumber: textOf(node, 'VOUCHERNUMBER'),
    date: parseTallyDate(textOf(node, 'DATE')),
    partyLedgerName: textOf(node, 'PARTYLEDGERNAME'),
    isInvoice: isYes(node, 'ISINVOICE'),
    ledgerNames,
    lines: entries
      .map(parseInventoryLine)
      .filter((line): line is ParsedTallyLine => line !== null),
  };
}

/**
 * Parses a full TallyPrime transactions export (Voucher Register) into vouchers.
 * Cancelled, optional and deleted vouchers are skipped. Accepts UTF-16LE/BE, UTF-8 and BOM variants.
 */
export function parseTallyTransactionsXml(
  input: string | Buffer | Uint8Array,
): ParsedTallyVoucher[] {
  const { xml } = decodeTallyXmlBuffer(input);
  const tree = transactionParser.parse(sanitizeTallyXmlForImport(xml)) as unknown;

  const voucherNodes: XmlNode[] = [];
  collectVoucherNodes(tree, voucherNodes);

  return voucherNodes
    .filter(
      (node) =>
        !isYes(node, 'ISCANCELLED') &&
        !isYes(node, 'ISOPTIONAL') &&
        !isYes(node, 'ISDELETED'),
    )
    .map(parseVoucher);
}

/** Distinct values ordered by how often they occur (ties keep first-seen order). */
function rankByFrequency(values: string[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value);
}

function mostFrequent(values: string[]): string | undefined {
  return rankByFrequency(values)[0];
}

/**
 * Infers the shop's Tally profile (voucher types and ledger names) from its transactions.
 * Throws when the export has no sales vouchers with inventory lines, or no sales ledger on them.
 */
export function inferShopTallyProfile(vouchers: ParsedTallyVoucher[]): ShopTallyProfile {
  const salesVouchers = vouchers.filter(
    (v) => /^sales/i.test(v.voucherType) && v.lines.length > 0,
  );
  const salesVoucherTypes = rankByFrequency(salesVouchers.map((v) => v.voucherType));
  const salesVoucherTypeForExport = salesVoucherTypes[0];
  if (!salesVoucherTypeForExport) {
    throw new Error('Tally export has no sales vouchers with inventory lines');
  }

  const salesLedger = mostFrequent(
    salesVouchers.flatMap((v) =>
      v.lines.map((line) => line.ledgerName).filter((name): name is string => !!name),
    ),
  );
  if (!salesLedger) {
    throw new Error('Tally export sales lines have no sales ledger');
  }

  const salesLedgerNames = salesVouchers.flatMap((v) => v.ledgerNames);
  const pick = (pattern: RegExp): string | undefined =>
    mostFrequent(salesLedgerNames.filter((name) => pattern.test(name)));

  const cgstLedger = pick(/^(output )?cgst$/i);
  const sgstLedger = pick(/^(output )?sgst$/i);
  const igstLedger = pick(/^(output )?igst$/i);
  const roundOffLedger = pick(/round ?off/i);
  // Tally's built-in cash ledger is always named "Cash", so use it when no sale names it.
  const cashLedger = pick(/^cash$/i) ?? 'Cash';
  const genericCreditLedger = pick(/^(sundry )?debtors$/i);

  const purchaseVoucherTypes = rankByFrequency(
    vouchers.filter((v) => /^purchase/i.test(v.voucherType)).map((v) => v.voucherType),
  );

  return {
    salesVoucherTypes,
    purchaseVoucherTypes,
    salesVoucherTypeForExport,
    salesLedger,
    ...(cgstLedger ? { cgstLedger } : {}),
    ...(sgstLedger ? { sgstLedger } : {}),
    ...(igstLedger ? { igstLedger } : {}),
    ...(roundOffLedger ? { roundOffLedger } : {}),
    cashLedger,
    ...(genericCreditLedger ? { genericCreditLedger } : {}),
  };
}
