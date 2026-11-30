import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  GST_SLABS,
  fromPaise,
  getStateCodeFromGstin,
  getStateNameFromCode,
  round2,
  sameUnit,
  toPaise,
  type FinalizedInvoice,
  type GstMode,
  type GstSlab,
  type InvoiceLineItem,
  type Party,
  type ReceiptVoucher,
  type Shop,
  type ShopTallyProfile,
  type StockItem,
  type TallyCashMode,
} from '@kirana/shared';
import {
  asArray,
  cleanTallyText,
  deterministicTallyGuid,
  escapeXml,
  formatTallyAmount,
  formatTallyQty,
  parseTallyAmount,
  partyBalanceToTallyOpeningBalance,
  toTallyDate,
} from './xml-utils.js';

export interface TallyUnitInput {
  name: string;
  originalName?: string;
  decimalPlaces?: number;
  uqc?: string;
}

export interface ExportMastersOptions {
  shop: Shop;
  items?: StockItem[];
  parties?: Party[];
  units?: TallyUnitInput[];
  includeStandardLedgers?: boolean;
  /** Applicable-from date (`YYYY-MM-DD`) for master GST/HSN entries. Defaults to current FY start (`2026-04-01`). */
  applicableFromDate?: string;
  defaultCashLedger?: string;
  defaultBankLedger?: string;
}

export interface ExportVouchersOptions {
  shop: Shop;
  invoices?: FinalizedInvoice[];
  receipts?: ReceiptVoucher[];
  /** Defaults to `shop.tallyCashMode`. */
  cashMode?: TallyCashMode;
  defaultCashLedger?: string;
  defaultBankLedger?: string;
  defaultGodownName?: string;
  /**
   * The shop's own Tally names for sales vouchers. Without it the built-in
   * names (`Sales @ 5%`, `CGST @ 2.5%`, `Round Off`, `Cash`) are used.
   * Purchase vouchers are not affected.
   */
  profile?: ShopTallyProfile;
  /**
   * Kiran party ids whose ledger already exists in Tally. Used with `profile`:
   * a credit or party sale to one of these posts to its `tallyPartyName`;
   * any other party posts to the profile's cash or generic credit ledger.
   */
  tallyPartyIds?: ReadonlySet<string>;
}

export type TallyProfileLedgerRole =
  | 'salesLedger'
  | 'cashLedger'
  | 'genericCreditLedger'
  | 'cgstLedger'
  | 'sgstLedger'
  | 'igstLedger'
  | 'roundOffLedger';

export class TallyProfileMissingLedgerError extends Error {
  readonly code = 'TALLY_PROFILE_MISSING_LEDGER' as const;
  readonly invoiceNumber: string;
  readonly ledgerRole: TallyProfileLedgerRole;

  constructor(details: { invoiceNumber: string; ledgerRole: TallyProfileLedgerRole }) {
    super(
      `Invoice ${details.invoiceNumber} needs the Tally ledger "${details.ledgerRole}", but the shop's Tally profile does not set it`,
    );
    this.name = 'TallyProfileMissingLedgerError';
    this.invoiceNumber = details.invoiceNumber;
    this.ledgerRole = details.ledgerRole;
  }
}

export interface VoucherLedgerEntryForValidation {
  ledgerName: string;
  amount: number;
  isDeemedPositive?: boolean;
}

export interface VoucherForValidation {
  voucherNumber?: string;
  voucherType?: string;
  entries: VoucherLedgerEntryForValidation[];
}

export interface VoucherBalanceSummary {
  voucherNumber: string;
  voucherType: string;
  entryCount: number;
  debitTotal: number;
  creditTotal: number;
  netBalance: number;
}

export interface VoucherBalanceValidationResult {
  valid: true;
  vouchers: VoucherBalanceSummary[];
}

export class TallyVoucherBalanceError extends Error {
  readonly voucherNumber: string;
  readonly voucherType: string;
  readonly netBalance: number;

  constructor(
    message: string,
    details: { voucherNumber: string; voucherType: string; netBalance: number },
  ) {
    super(message);
    this.name = 'TallyVoucherBalanceError';
    this.voucherNumber = details.voucherNumber;
    this.voucherType = details.voucherType;
    this.netBalance = details.netBalance;
  }
}

const KNOWN_UNIT_META: Record<
  string,
  { originalName: string; uqc: string; decimalPlaces: number }
> = {
  kg: { originalName: 'Kilograms', uqc: 'KGS-KILOGRAMS', decimalPlaces: 3 },
  kgs: { originalName: 'Kilograms', uqc: 'KGS-KILOGRAMS', decimalPlaces: 3 },
  gm: { originalName: 'Grams', uqc: 'GMS-GRAMS', decimalPlaces: 2 },
  g: { originalName: 'Grams', uqc: 'GMS-GRAMS', decimalPlaces: 2 },
  gms: { originalName: 'Grams', uqc: 'GMS-GRAMS', decimalPlaces: 2 },
  ltr: { originalName: 'Litres', uqc: 'LTR-LITRES', decimalPlaces: 3 },
  l: { originalName: 'Litres', uqc: 'LTR-LITRES', decimalPlaces: 3 },
  ml: { originalName: 'Millilitres', uqc: 'MLT-MILLILITRES', decimalPlaces: 0 },
  pkt: { originalName: 'Packets', uqc: 'PAC-PACKS', decimalPlaces: 0 },
  pac: { originalName: 'Packets', uqc: 'PAC-PACKS', decimalPlaces: 0 },
  pcs: { originalName: 'Pieces', uqc: 'PCS-PIECES', decimalPlaces: 0 },
  nos: { originalName: 'Numbers', uqc: 'NOS-NUMBERS', decimalPlaces: 0 },
  box: { originalName: 'Boxes', uqc: 'BOX-BOX', decimalPlaces: 0 },
  btl: { originalName: 'Bottles', uqc: 'BTL-BOTTLES', decimalPlaces: 0 },
  bag: { originalName: 'Bags', uqc: 'BAG-BAGS', decimalPlaces: 0 },
  bori: { originalName: 'Bags', uqc: 'BAG-BAGS', decimalPlaces: 0 },
  doz: { originalName: 'Dozens', uqc: 'DOZ-DOZENS', decimalPlaces: 0 },
  dozen: { originalName: 'Dozens', uqc: 'DOZ-DOZENS', decimalPlaces: 0 },
};

const validationXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

function resolvePartyStateCode(
  shop: Shop,
  partyGstin?: string,
  partyStateCode?: string,
): string {
  return (
    getStateCodeFromGstin(partyGstin) ??
    partyStateCode?.trim() ??
    shop.stateCode.trim()
  );
}

function resolvePartyStateName(
  shop: Shop,
  partyGstin?: string,
  partyStateCode?: string,
  explicitStateName?: string,
): string {
  const gstinCode = getStateCodeFromGstin(partyGstin);
  if (gstinCode) {
    return getStateNameFromCode(gstinCode) ?? explicitStateName ?? shop.stateName;
  }
  const explicit = explicitStateName?.trim();
  if (explicit) {
    return explicit;
  }
  const trimmedCode = partyStateCode?.trim();
  if (trimmedCode) {
    return getStateNameFromCode(trimmedCode) ?? shop.stateName;
  }
  return shop.stateName;
}

function formatRateLabel(rate: number): string {
  const rounded = round2(rate);
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function salesLedgerName(gstSlab: GstSlab, gstMode: GstMode): string {
  const effectiveSlab = gstMode === 'REGULAR' ? gstSlab : 0;
  return `Sales @ ${formatRateLabel(effectiveSlab)}%`;
}

export function purchaseLedgerName(gstSlab: GstSlab, gstMode: GstMode): string {
  const effectiveSlab = gstMode === 'REGULAR' ? gstSlab : 0;
  return `Purchase @ ${formatRateLabel(effectiveSlab)}%`;
}

export function gstDutyLedgerName(
  head: 'CGST' | 'SGST' | 'IGST',
  rate: number,
): string {
  return `${head} @ ${formatRateLabel(rate)}%`;
}

function renderUnitMaster(unit: TallyUnitInput): string {
  const meta = KNOWN_UNIT_META[unit.name.trim().toLowerCase()];
  const originalName = unit.originalName ?? meta?.originalName ?? unit.name;
  const uqc = unit.uqc ?? meta?.uqc ?? 'OTH-OTHERS';
  const decimalPlaces = unit.decimalPlaces ?? meta?.decimalPlaces ?? 2;

  return [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <UNIT NAME="${escapeXml(unit.name)}" ACTION="Create">`,
    `            <NAME>${escapeXml(unit.name)}</NAME>`,
    `            <ORIGINALNAME>${escapeXml(originalName)}</ORIGINALNAME>`,
    `            <GSTREPUOM>${escapeXml(uqc)}</GSTREPUOM>`,
    `            <DECIMALPLACES>${decimalPlaces}</DECIMALPLACES>`,
    '            <ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>',
    '          </UNIT>',
    '        </TALLYMESSAGE>',
  ].join('\n');
}

function renderStandardLedger(params: {
  name: string;
  parent: string;
  taxType?: 'GST';
  gstDutyHead?: 'CGST' | 'SGST/UTGST' | 'IGST';
  rateOfTax?: number;
  gstApplicable?: boolean;
  isRoundOff?: boolean;
}): string {
  const lines = [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <LEDGER NAME="${escapeXml(params.name)}" ACTION="Create">`,
    `            <NAME>${escapeXml(params.name)}</NAME>`,
    `            <PARENT>${escapeXml(params.parent)}</PARENT>`,
  ];

  if (params.gstApplicable) {
    lines.push('            <GSTAPPLICABLE>Applicable</GSTAPPLICABLE>');
    lines.push('            <GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>');
  }

  if (params.taxType === 'GST') {
    lines.push('            <TAXTYPE>GST</TAXTYPE>');
    if (params.gstDutyHead) {
      lines.push(`            <GSTDUTYHEAD>${escapeXml(params.gstDutyHead)}</GSTDUTYHEAD>`);
    }
    if (params.rateOfTax !== undefined) {
      lines.push(
        `            <RATEOFTAXCALCULATION>${formatRateLabel(params.rateOfTax)}</RATEOFTAXCALCULATION>`,
      );
    }
  }

  if (params.isRoundOff) {
    lines.push('            <ROUNDINGMETHOD>Normal Rounding</ROUNDINGMETHOD>');
    lines.push('            <ROUNDINGLIMIT>1</ROUNDINGLIMIT>');
  }

  lines.push('          </LEDGER>');
  lines.push('        </TALLYMESSAGE>');
  return lines.join('\n');
}

function renderStockItemMaster(
  item: StockItem,
  shop: Shop,
  applicableFromTally: string,
): string {
  const guid =
    item.tallyGuid || deterministicTallyGuid(`stock-item:${shop.id}:${item.id}`);
  const halfRate = item.gstSlab / 2;
  const isTaxable = item.gstSlab > 0;
  const taxability = isTaxable ? 'Taxable' : 'Exempt';

  const primaryAlt = item.alternateUnits?.[0];
  const altUnitName = primaryAlt?.tallyUnitName ?? primaryAlt?.unit;

  const lines = [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <STOCKITEM NAME="${escapeXml(item.tallyName)}" ACTION="Create">`,
    `            <GUID>${escapeXml(guid)}</GUID>`,
    `            <NAME>${escapeXml(item.tallyName)}</NAME>`,
    '            <PARENT>Primary</PARENT>',
    `            <BASEUNITS>${escapeXml(item.baseUnit)}</BASEUNITS>`,
  ];

  if (primaryAlt && altUnitName && primaryAlt.conversionFactor > 0) {
    lines.push(
      `            <ADDITIONALUNITS>${escapeXml(altUnitName)}</ADDITIONALUNITS>`,
    );
    lines.push('            <DENOMINATOR>1</DENOMINATOR>');
    lines.push(
      `            <CONVERSION>${formatTallyQty(primaryAlt.conversionFactor)}</CONVERSION>`,
    );
  }

  lines.push('            <GSTAPPLICABLE>Applicable</GSTAPPLICABLE>');
  lines.push('            <GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>');

  if (item.openingStock > 0) {
    const openingBalStr =
      primaryAlt && altUnitName && primaryAlt.conversionFactor > 0
        ? `${formatTallyQty(item.openingStock)} ${escapeXml(item.baseUnit)} = ${formatTallyQty(item.openingStock / primaryAlt.conversionFactor)} ${escapeXml(altUnitName)}`
        : `${formatTallyQty(item.openingStock)} ${escapeXml(item.baseUnit)}`;
    lines.push(`            <OPENINGBALANCE>${openingBalStr}</OPENINGBALANCE>`);
    if (item.openingRate !== undefined && item.openingRate > 0) {
      const openingValue = round2(-(item.openingStock * item.openingRate));
      lines.push(
        `            <OPENINGRATE>${formatTallyAmount(item.openingRate)}/${escapeXml(item.baseUnit)}</OPENINGRATE>`,
      );
      lines.push(
        `            <OPENINGVALUE>${formatTallyAmount(openingValue)}</OPENINGVALUE>`,
      );
    }
  }

  if (item.mrp !== undefined && item.mrp > 0) {
    lines.push('            <MRPDETAILS.LIST>');
    lines.push(`              <FROMDATE>${applicableFromTally}</FROMDATE>`);
    lines.push('              <MRPRATEDETAILS.LIST>');
    lines.push('                <STATENAME>Any</STATENAME>');
    lines.push(
      `                <MRPRATE>${formatTallyAmount(item.mrp)}/${escapeXml(item.baseUnit)}</MRPRATE>`,
    );
    lines.push('              </MRPRATEDETAILS.LIST>');
    lines.push('            </MRPDETAILS.LIST>');
  }

  if (item.hsnCode) {
    lines.push('            <HSNDETAILS.LIST>');
    lines.push(`              <APPLICABLEFROM>${applicableFromTally}</APPLICABLEFROM>`);
    lines.push(`              <HSNCODE>${escapeXml(item.hsnCode)}</HSNCODE>`);
    lines.push('              <SRCOFHSNDETAILS>Specify Details Here</SRCOFHSNDETAILS>');
    lines.push('            </HSNDETAILS.LIST>');
  }

  lines.push('            <GSTDETAILS.LIST>');
  lines.push(`              <APPLICABLEFROM>${applicableFromTally}</APPLICABLEFROM>`);
  if (item.hsnCode) {
    lines.push(`              <HSNCODE>${escapeXml(item.hsnCode)}</HSNCODE>`);
  }
  lines.push(`              <TAXABILITY>${taxability}</TAXABILITY>`);
  lines.push('              <SRCOFGSTDETAILS>Specify Details Here</SRCOFGSTDETAILS>');
  lines.push('              <STATEWISEDETAILS.LIST>');
  lines.push('                <STATENAME>Any</STATENAME>');
  lines.push('                <RATEDETAILS.LIST>');
  lines.push('                  <GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD>');
  lines.push(`                  <GSTRATE>${formatRateLabel(halfRate)}</GSTRATE>`);
  lines.push('                </RATEDETAILS.LIST>');
  lines.push('                <RATEDETAILS.LIST>');
  lines.push('                  <GSTRATEDUTYHEAD>SGST/UTGST</GSTRATEDUTYHEAD>');
  lines.push(`                  <GSTRATE>${formatRateLabel(halfRate)}</GSTRATE>`);
  lines.push('                </RATEDETAILS.LIST>');
  lines.push('                <RATEDETAILS.LIST>');
  lines.push('                  <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>');
  lines.push(`                  <GSTRATE>${formatRateLabel(item.gstSlab)}</GSTRATE>`);
  lines.push('                </RATEDETAILS.LIST>');
  lines.push('              </STATEWISEDETAILS.LIST>');
  lines.push('            </GSTDETAILS.LIST>');

  lines.push('          </STOCKITEM>');
  lines.push('        </TALLYMESSAGE>');
  return lines.join('\n');
}

function renderPartyLedgerMaster(
  party: Party,
  shop: Shop,
  applicableFromTally: string,
): string {
  const guid =
    party.tallyGuid || deterministicTallyGuid(`party:${shop.id}:${party.id}`);
  const parentGroup =
    party.role === 'SUPPLIER' ? 'Sundry Creditors' : 'Sundry Debtors';
  const gstRegType = party.gstin ? 'Regular' : 'Unregistered/Consumer';
  const stateName = resolvePartyStateName(
    shop,
    party.gstin,
    party.stateCode,
    party.stateName,
  );
  const tallyOpening = partyBalanceToTallyOpeningBalance(party.openingBalance);

  const lines = [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <LEDGER NAME="${escapeXml(party.tallyName)}" ACTION="Create">`,
    `            <GUID>${escapeXml(guid)}</GUID>`,
    `            <NAME>${escapeXml(party.tallyName)}</NAME>`,
    `            <PARENT>${escapeXml(parentGroup)}</PARENT>`,
    '            <ISBILLWISEON>Yes</ISBILLWISEON>',
    '            <COUNTRYNAME>India</COUNTRYNAME>',
    '            <COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>',
    `            <LEDSTATENAME>${escapeXml(stateName)}</LEDSTATENAME>`,
    `            <GSTREGISTRATIONTYPE>${escapeXml(gstRegType)}</GSTREGISTRATIONTYPE>`,
  ];

  if (party.phone) {
    lines.push(`            <LEDGERMOBILE>${escapeXml(party.phone)}</LEDGERMOBILE>`);
  }
  if (party.gstin) {
    lines.push(`            <PARTYGSTIN>${escapeXml(party.gstin)}</PARTYGSTIN>`);
  }
  if (tallyOpening !== 0) {
    lines.push(
      `            <OPENINGBALANCE>${formatTallyAmount(tallyOpening)}</OPENINGBALANCE>`,
    );
  }

  lines.push('            <LEDGSTREGDETAILS.LIST>');
  lines.push(`              <APPLICABLEFROM>${applicableFromTally}</APPLICABLEFROM>`);
  lines.push(
    `              <GSTREGISTRATIONTYPE>${escapeXml(gstRegType)}</GSTREGISTRATIONTYPE>`,
  );
  lines.push(`              <STATE>${escapeXml(stateName)}</STATE>`);
  if (party.gstin) {
    lines.push(`              <GSTIN>${escapeXml(party.gstin)}</GSTIN>`);
  }
  lines.push('            </LEDGSTREGDETAILS.LIST>');

  lines.push('          </LEDGER>');
  lines.push('        </TALLYMESSAGE>');
  return lines.join('\n');
}

/**
 * Generates a TallyPrime-importable `<ENVELOPE>` XML containing Units, Standard Ledgers
 * (Cash, Bank Account, Sales/Purchase @ 0–40%, CGST/SGST/IGST duty ledgers, Round Off),
 * StockItem masters, and Party Ledgers.
 */
export function exportMastersToTallyXml(options: ExportMastersOptions): string {
  const {
    shop,
    items = [],
    parties = [],
    units = [],
    includeStandardLedgers = true,
    applicableFromDate = '2026-04-01',
    defaultCashLedger = 'Cash',
    defaultBankLedger = 'Bank Account',
  } = options;

  const applicableFromTally = toTallyDate(applicableFromDate);
  const blocks: string[] = [];

  // 1. Units (deduplicated case-insensitively)
  const unitMap = new Map<string, TallyUnitInput>();
  for (const u of units) {
    const key = u.name.trim().toLowerCase();
    if (key && !unitMap.has(key)) {
      unitMap.set(key, u);
    }
  }
  for (const item of items) {
    const key = item.baseUnit.trim().toLowerCase();
    if (key && !unitMap.has(key)) {
      unitMap.set(key, { name: item.baseUnit });
    }
    for (const alt of item.alternateUnits ?? []) {
      const altName = alt.tallyUnitName ?? alt.unit;
      const altKey = altName.trim().toLowerCase();
      if (altKey && !unitMap.has(altKey)) {
        unitMap.set(altKey, { name: altName });
      }
    }
  }
  for (const u of unitMap.values()) {
    blocks.push(renderUnitMaster(u));
  }

  // 2. Standard accounting & GST ledgers
  const emittedLedgers = new Set<string>();
  const addLedgerOnce = (name: string, block: string) => {
    const key = name.trim().toLowerCase();
    if (!emittedLedgers.has(key)) {
      emittedLedgers.add(key);
      blocks.push(block);
    }
  };

  if (includeStandardLedgers) {
    addLedgerOnce(
      defaultCashLedger,
      renderStandardLedger({ name: defaultCashLedger, parent: 'Cash-in-Hand' }),
    );
    addLedgerOnce(
      defaultBankLedger,
      renderStandardLedger({ name: defaultBankLedger, parent: 'Bank Accounts' }),
    );

    for (const slab of GST_SLABS) {
      const salesName = `Sales @ ${formatRateLabel(slab)}%`;
      addLedgerOnce(
        salesName,
        renderStandardLedger({
          name: salesName,
          parent: 'Sales Accounts',
          gstApplicable: true,
        }),
      );
      const purchaseName = `Purchase @ ${formatRateLabel(slab)}%`;
      addLedgerOnce(
        purchaseName,
        renderStandardLedger({
          name: purchaseName,
          parent: 'Purchase Accounts',
          gstApplicable: true,
        }),
      );
    }

    for (const slab of GST_SLABS) {
      if (slab === 0) continue;
      const half = slab / 2;
      const cgstName = gstDutyLedgerName('CGST', half);
      addLedgerOnce(
        cgstName,
        renderStandardLedger({
          name: cgstName,
          parent: 'Duties & Taxes',
          taxType: 'GST',
          gstDutyHead: 'CGST',
          rateOfTax: half,
        }),
      );
      const sgstName = gstDutyLedgerName('SGST', half);
      addLedgerOnce(
        sgstName,
        renderStandardLedger({
          name: sgstName,
          parent: 'Duties & Taxes',
          taxType: 'GST',
          gstDutyHead: 'SGST/UTGST',
          rateOfTax: half,
        }),
      );
      const igstName = gstDutyLedgerName('IGST', slab);
      addLedgerOnce(
        igstName,
        renderStandardLedger({
          name: igstName,
          parent: 'Duties & Taxes',
          taxType: 'GST',
          gstDutyHead: 'IGST',
          rateOfTax: slab,
        }),
      );
    }

    addLedgerOnce(
      'Round Off',
      renderStandardLedger({
        name: 'Round Off',
        parent: 'Indirect Expenses',
        isRoundOff: true,
      }),
    );
  }

  // 3. Stock Items
  const emittedItems = new Set<string>();
  for (const item of items) {
    const key = item.tallyName.trim().toLowerCase();
    if (emittedItems.has(key)) continue;
    emittedItems.add(key);
    blocks.push(renderStockItemMaster(item, shop, applicableFromTally));
  }

  // 4. Party Ledgers
  for (const party of parties) {
    const key = party.tallyName.trim().toLowerCase();
    if (emittedLedgers.has(key)) continue;
    emittedLedgers.add(key);
    blocks.push(renderPartyLedgerMaster(party, shop, applicableFromTally));
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER>',
    '    <TALLYREQUEST>Import Data</TALLYREQUEST>',
    '  </HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    '      <REQUESTDESC>',
    '        <REPORTNAME>All Masters</REPORTNAME>',
    '        <STATICVARIABLES>',
    `          <SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY>`,
    '        </STATICVARIABLES>',
    '      </REQUESTDESC>',
    '      <REQUESTDATA>',
    ...blocks,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\n');
}

interface AggregatedTaxEntry {
  head: 'CGST' | 'SGST' | 'IGST';
  rate: number;
  ledgerName: string;
  amountPaise: number;
}

interface InventoryLineForVoucher {
  tallyItemName: string;
  unit: string;
  baseUnit?: string;
  conversionFactor?: number;
  baseQty?: number;
  gstSlab: GstSlab;
  qty: number;
  taxablePaise: number;
}

function collectTaxEntriesFromLines(lines: InvoiceLineItem[]): AggregatedTaxEntry[] {
  const map = new Map<string, AggregatedTaxEntry>();

  const addTax = (head: 'CGST' | 'SGST' | 'IGST', rate: number, amount: number) => {
    const paise = toPaise(amount);
    if (paise <= 0) return;
    const key = `${head}:${formatRateLabel(rate)}`;
    const existing = map.get(key);
    if (existing) {
      existing.amountPaise += paise;
    } else {
      map.set(key, {
        head,
        rate,
        ledgerName: gstDutyLedgerName(head, rate),
        amountPaise: paise,
      });
    }
  };

  for (const line of lines) {
    addTax('CGST', line.cgstRate, line.cgstAmount);
    addTax('SGST', line.sgstRate, line.sgstAmount);
    addTax('IGST', line.igstRate, line.igstAmount);
  }

  const headOrder: Record<'CGST' | 'SGST' | 'IGST', number> = {
    CGST: 0,
    SGST: 1,
    IGST: 2,
  };

  return [...map.values()].sort((a, b) => {
    const ho = headOrder[a.head] - headOrder[b.head];
    return ho !== 0 ? ho : a.rate - b.rate;
  });
}

function renderInvoiceVoucher(params: {
  shop: Shop;
  voucherType: 'Sales' | 'Purchase';
  voucherNumber: string;
  voucherDate: string;
  guid: string;
  partyLedgerName: string;
  buyerOrSupplierName: string;
  partyGstin?: string;
  partyStateName: string;
  isCreditOrBillwise: boolean;
  narration?: string;
  grandTotalPaise: number;
  roundOffPaise: number;
  taxEntries: AggregatedTaxEntry[];
  inventoryLines: InventoryLineForVoucher[];
  godownName: string;
  /** Shop profile for a sales voucher: its names replace the built-in ones. */
  profile?: ShopTallyProfile;
  /** Invoice number (or range) used in errors. Defaults to `voucherNumber`. */
  invoiceLabel?: string;
}): string {
  const isSales = params.voucherType === 'Sales';
  const salesProfile = isSales ? params.profile : undefined;
  const vchTypeName = salesProfile
    ? salesProfile.salesVoucherTypeForExport
    : params.voucherType;
  const tallyDate = toTallyDate(params.voucherDate);
  const gstRegType = params.partyGstin ? 'Regular' : 'Unregistered/Consumer';

  // Exact Tally double-entry sign conventions:
  // Sales:    Party Dr (-grandTotal, Yes), Sales/Inventory Cr (+taxable, No), GST Cr (+tax, No), RoundOff (+roundOff)
  // Purchase: Party Cr (+grandTotal, No),  Purchase/Inventory Dr (-taxable, Yes), GST Dr (-tax, Yes), RoundOff (-roundOff)
  const partyAmount = fromPaise(
    isSales ? -params.grandTotalPaise : params.grandTotalPaise,
  );
  const partyDeemedPositive = partyAmount < 0 ? 'Yes' : 'No';

  const lines: string[] = [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <VOUCHER REMOTEID="${escapeXml(params.guid)}" VCHTYPE="${escapeXml(vchTypeName)}" ACTION="Create" OBJVIEW="Invoice Voucher View">`,
    `            <DATE>${tallyDate}</DATE>`,
    `            <EFFECTIVEDATE>${tallyDate}</EFFECTIVEDATE>`,
    `            <GUID>${escapeXml(params.guid)}</GUID>`,
    `            <REMOTEID>${escapeXml(params.guid)}</REMOTEID>`,
    `            <VOUCHERTYPENAME>${escapeXml(vchTypeName)}</VOUCHERTYPENAME>`,
    // With a profile Tally numbers the voucher itself.
    ...(salesProfile
      ? []
      : [`            <VOUCHERNUMBER>${escapeXml(params.voucherNumber)}</VOUCHERNUMBER>`]),
    ...(isSales
      ? []
      : [`            <REFERENCE>${escapeXml(params.voucherNumber)}</REFERENCE>`]),
    `            <PARTYLEDGERNAME>${escapeXml(params.partyLedgerName)}</PARTYLEDGERNAME>`,
    `            <PARTYNAME>${escapeXml(params.buyerOrSupplierName)}</PARTYNAME>`,
    ...(isSales
      ? [`            <BASICBUYERNAME>${escapeXml(params.buyerOrSupplierName)}</BASICBUYERNAME>`]
      : []),
    `            <STATENAME>${escapeXml(params.partyStateName)}</STATENAME>`,
    `            <PLACEOFSUPPLY>${escapeXml(params.partyStateName)}</PLACEOFSUPPLY>`,
    '            <COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>',
    `            <GSTREGISTRATIONTYPE>${escapeXml(gstRegType)}</GSTREGISTRATIONTYPE>`,
  ];

  if (params.partyGstin) {
    lines.push(`            <PARTYGSTIN>${escapeXml(params.partyGstin)}</PARTYGSTIN>`);
  }

  lines.push('            <ISINVOICE>Yes</ISINVOICE>');
  lines.push('            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>');

  if (params.narration) {
    lines.push(`            <NARRATION>${escapeXml(params.narration)}</NARRATION>`);
  }

  // 1. Party / Cash Ledger Entry
  lines.push('            <LEDGERENTRIES.LIST>');
  lines.push(`              <LEDGERNAME>${escapeXml(params.partyLedgerName)}</LEDGERNAME>`);
  lines.push(`              <ISDEEMEDPOSITIVE>${partyDeemedPositive}</ISDEEMEDPOSITIVE>`);
  lines.push('              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>');
  lines.push(`              <AMOUNT>${formatTallyAmount(partyAmount)}</AMOUNT>`);
  if (params.isCreditOrBillwise) {
    lines.push('              <BILLALLOCATIONS.LIST>');
    lines.push(`                <NAME>${escapeXml(params.voucherNumber)}</NAME>`);
    lines.push('                <BILLTYPE>New Ref</BILLTYPE>');
    lines.push(`                <AMOUNT>${formatTallyAmount(partyAmount)}</AMOUNT>`);
    lines.push('              </BILLALLOCATIONS.LIST>');
  }
  lines.push('            </LEDGERENTRIES.LIST>');

  // 2. GST Tax Duty Ledger Entries
  for (const tax of params.taxEntries) {
    if (tax.amountPaise === 0) continue;
    const taxAmount = fromPaise(isSales ? tax.amountPaise : -tax.amountPaise);
    const deemedPositive = taxAmount < 0 ? 'Yes' : 'No';
    lines.push('            <LEDGERENTRIES.LIST>');
    lines.push(`              <LEDGERNAME>${escapeXml(tax.ledgerName)}</LEDGERNAME>`);
    lines.push(`              <ISDEEMEDPOSITIVE>${deemedPositive}</ISDEEMEDPOSITIVE>`);
    lines.push('              <ISPARTYLEDGER>No</ISPARTYLEDGER>');
    lines.push(`              <AMOUNT>${formatTallyAmount(taxAmount)}</AMOUNT>`);
    lines.push('            </LEDGERENTRIES.LIST>');
  }

  // 3. Round Off Ledger Entry (only if non-zero)
  if (params.roundOffPaise !== 0) {
    const roundOffLedgerName = salesProfile
      ? requireProfileLedger(
          salesProfile,
          'roundOffLedger',
          params.invoiceLabel ?? params.voucherNumber,
        )
      : 'Round Off';
    const signedRoundOff = fromPaise(
      isSales ? params.roundOffPaise : -params.roundOffPaise,
    );
    const deemedPositive = signedRoundOff < 0 ? 'Yes' : 'No';
    lines.push('            <LEDGERENTRIES.LIST>');
    lines.push(`              <LEDGERNAME>${escapeXml(roundOffLedgerName)}</LEDGERNAME>`);
    lines.push(`              <ISDEEMEDPOSITIVE>${deemedPositive}</ISDEEMEDPOSITIVE>`);
    lines.push('              <ISPARTYLEDGER>No</ISPARTYLEDGER>');
    lines.push(`              <AMOUNT>${formatTallyAmount(signedRoundOff)}</AMOUNT>`);
    lines.push('            </LEDGERENTRIES.LIST>');
  }

  // 4. Inventory Entries + Accounting Allocations (Sales/Purchase ledger credits/debits)
  for (const invLine of params.inventoryLines) {
    const signedTaxable = fromPaise(
      isSales ? invLine.taxablePaise : -invLine.taxablePaise,
    );
    const deemedPositive = signedTaxable < 0 ? 'Yes' : 'No';
    const absTaxable = fromPaise(invLine.taxablePaise);
    const taxableUnitRate =
      invLine.qty > 0 ? round2(absTaxable / invLine.qty) : 0;
    const isAlternatePack =
      invLine.conversionFactor !== undefined &&
      invLine.conversionFactor !== 1 &&
      Boolean(invLine.baseUnit) &&
      invLine.baseUnit!.trim().toLowerCase() !== invLine.unit.trim().toLowerCase();
    const resolvedBaseQty = isAlternatePack
      ? invLine.baseQty ??
        Math.round(invLine.qty * invLine.conversionFactor! * 1000) / 1000
      : invLine.qty;
    // A bill unit that is a synonym of the item's base unit ("Bag" vs Tally's "Beg") prints the
    // item's own Tally spelling. Alternate-pack lines keep the line's unit as before.
    const tallyUnit =
      !isAlternatePack && invLine.baseUnit && sameUnit(invLine.unit, invLine.baseUnit)
        ? invLine.baseUnit
        : invLine.unit;
    const qtyStr = isAlternatePack
      ? `${formatTallyQty(resolvedBaseQty)} ${escapeXml(invLine.baseUnit!)} = ${formatTallyQty(invLine.qty)} ${escapeXml(invLine.unit)}`
      : `${formatTallyQty(invLine.qty)} ${escapeXml(tallyUnit)}`;
    const rateStr = `${formatTallyAmount(taxableUnitRate)}/${escapeXml(tallyUnit)}`;
    const accountingLedger = isSales
      ? salesProfile
        ? salesProfile.salesLedger
        : salesLedgerName(invLine.gstSlab, params.shop.gstMode)
      : purchaseLedgerName(invLine.gstSlab, params.shop.gstMode);

    lines.push('            <ALLINVENTORYENTRIES.LIST>');
    lines.push(
      `              <STOCKITEMNAME>${escapeXml(invLine.tallyItemName)}</STOCKITEMNAME>`,
    );
    lines.push(`              <ISDEEMEDPOSITIVE>${deemedPositive}</ISDEEMEDPOSITIVE>`);
    lines.push(`              <RATE>${rateStr}</RATE>`);
    lines.push(`              <AMOUNT>${formatTallyAmount(signedTaxable)}</AMOUNT>`);
    lines.push(`              <ACTUALQTY>${qtyStr}</ACTUALQTY>`);
    lines.push(`              <BILLEDQTY>${qtyStr}</BILLEDQTY>`);
    lines.push('              <BATCHALLOCATIONS.LIST>');
    lines.push(`                <GODOWNNAME>${escapeXml(params.godownName)}</GODOWNNAME>`);
    lines.push('                <BATCHNAME>Primary Batch</BATCHNAME>');
    lines.push(`                <AMOUNT>${formatTallyAmount(signedTaxable)}</AMOUNT>`);
    lines.push(`                <ACTUALQTY>${qtyStr}</ACTUALQTY>`);
    lines.push(`                <BILLEDQTY>${qtyStr}</BILLEDQTY>`);
    lines.push('              </BATCHALLOCATIONS.LIST>');
    lines.push('              <ACCOUNTINGALLOCATIONS.LIST>');
    lines.push(`                <LEDGERNAME>${escapeXml(accountingLedger)}</LEDGERNAME>`);
    lines.push(`                <ISDEEMEDPOSITIVE>${deemedPositive}</ISDEEMEDPOSITIVE>`);
    lines.push(`                <AMOUNT>${formatTallyAmount(signedTaxable)}</AMOUNT>`);
    lines.push('              </ACCOUNTINGALLOCATIONS.LIST>');
    lines.push('            </ALLINVENTORYENTRIES.LIST>');
  }

  lines.push('          </VOUCHER>');
  lines.push('        </TALLYMESSAGE>');
  return lines.join('\n');
}

function renderReceiptOrPaymentVoucher(params: {
  shop: Shop;
  receipt: ReceiptVoucher;
  defaultCashLedger: string;
  defaultBankLedger: string;
}): string {
  const { receipt } = params;
  const isReceipt = receipt.voucherType === 'RECEIPT';
  const vchType = isReceipt ? 'Receipt' : 'Payment';
  const tallyDate = toTallyDate(receipt.voucherDate);
  const guid =
    receipt.tallyGuid ||
    deterministicTallyGuid(
      `${receipt.voucherType.toLowerCase()}:${params.shop.id}:${receipt.clientEventId}`,
    );

  const counterLedger =
    receipt.paymentMode === 'CASH'
      ? receipt.bankLedgerName || params.defaultCashLedger
      : receipt.bankLedgerName || params.defaultBankLedger;

  // Receipt (money in from customer): Customer Credit (+amount, No), Cash/Bank Debit (-amount, Yes)
  // Payment (money out to supplier):  Supplier Debit (-amount, Yes), Cash/Bank Credit (+amount, No)
  const partyAmount = isReceipt ? round2(receipt.amount) : round2(-receipt.amount);
  const partyDeemedPositive = partyAmount < 0 ? 'Yes' : 'No';
  const counterAmount = round2(-partyAmount);
  const counterDeemedPositive = counterAmount < 0 ? 'Yes' : 'No';

  const lines: string[] = [
    '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `          <VOUCHER REMOTEID="${escapeXml(guid)}" VCHTYPE="${vchType}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
    `            <DATE>${tallyDate}</DATE>`,
    `            <EFFECTIVEDATE>${tallyDate}</EFFECTIVEDATE>`,
    `            <GUID>${escapeXml(guid)}</GUID>`,
    `            <REMOTEID>${escapeXml(guid)}</REMOTEID>`,
    `            <VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME>`,
    `            <VOUCHERNUMBER>${escapeXml(receipt.voucherNumber)}</VOUCHERNUMBER>`,
    `            <PARTYLEDGERNAME>${escapeXml(receipt.tallyPartyName)}</PARTYLEDGERNAME>`,
    '            <ISINVOICE>No</ISINVOICE>',
    '            <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
  ];

  if (receipt.narration) {
    lines.push(`            <NARRATION>${escapeXml(receipt.narration)}</NARRATION>`);
  }

  // Party Ledger Entry
  lines.push('            <ALLLEDGERENTRIES.LIST>');
  lines.push(`              <LEDGERNAME>${escapeXml(receipt.tallyPartyName)}</LEDGERNAME>`);
  lines.push(`              <ISDEEMEDPOSITIVE>${partyDeemedPositive}</ISDEEMEDPOSITIVE>`);
  lines.push('              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>');
  lines.push(`              <AMOUNT>${formatTallyAmount(partyAmount)}</AMOUNT>`);
  lines.push('            </ALLLEDGERENTRIES.LIST>');

  // Cash / Bank Counter Ledger Entry
  lines.push('            <ALLLEDGERENTRIES.LIST>');
  lines.push(`              <LEDGERNAME>${escapeXml(counterLedger)}</LEDGERNAME>`);
  lines.push(`              <ISDEEMEDPOSITIVE>${counterDeemedPositive}</ISDEEMEDPOSITIVE>`);
  lines.push('              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>');
  lines.push(`              <AMOUNT>${formatTallyAmount(counterAmount)}</AMOUNT>`);
  lines.push('            </ALLLEDGERENTRIES.LIST>');

  lines.push('          </VOUCHER>');
  lines.push('        </TALLYMESSAGE>');
  return lines.join('\n');
}

function buildDailyCashSummaryVoucher(params: {
  shop: Shop;
  date: string;
  invoices: FinalizedInvoice[];
  defaultCashLedger: string;
  godownName: string;
  profile?: ShopTallyProfile;
}): string {
  const sorted = [...params.invoices].sort((a, b) =>
    a.invoiceNumber.localeCompare(b.invoiceNumber),
  );
  const firstNo = sorted[0]!.invoiceNumber;
  const lastNo = sorted[sorted.length - 1]!.invoiceNumber;
  const count = sorted.length;
  const summaryNarration =
    count === 1
      ? `Daily Cash Summary: ${firstNo} (1 bill)`
      : `Daily Cash Summary: ${firstNo} to ${lastNo} (${count} bills)`;
  const invoiceLabel = count === 1 ? firstNo : `${firstNo} to ${lastNo}`;
  const narration = params.profile
    ? kiranNarration(invoiceLabel, summaryNarration)
    : summaryNarration;
  const cashLedgerName = params.profile
    ? params.profile.cashLedger
    : params.defaultCashLedger;

  const tallyDate = toTallyDate(params.date);
  const voucherNumber = `CS-${tallyDate}`;
  const guid = deterministicTallyGuid(
    `daily-cash-summary:${params.shop.id}:${params.date}`,
  );

  // Aggregate inventory lines by item + unit + slab + billing rate so Tally stock deducts accurately
  const invMap = new Map<string, InventoryLineForVoucher>();
  const allLines: InvoiceLineItem[] = [];
  let grandTotalPaise = 0;
  let roundOffPaise = 0;

  for (const inv of sorted) {
    grandTotalPaise += toPaise(inv.grandTotal);
    roundOffPaise += toPaise(inv.roundOff);
    for (const line of inv.lines) {
      allLines.push(line);
      const cf = line.conversionFactor ?? 1;
      const baseUnit = line.baseUnit ?? line.unit;
      const lineBaseQty =
        line.baseQty ?? Math.round(line.qty * cf * 1000) / 1000;
      const key = `${line.tallyItemName}::${line.unit}::${baseUnit}::${cf}::${line.gstSlab}::${line.isTaxInclusive ? 'INC' : 'EXC'}::${formatTallyAmount(line.rate)}`;
      const existing = invMap.get(key);
      if (existing) {
        existing.qty = Math.round((existing.qty + line.qty) * 1000) / 1000;
        existing.baseQty =
          Math.round(((existing.baseQty ?? 0) + lineBaseQty) * 1000) / 1000;
        existing.taxablePaise += toPaise(line.taxableValue);
      } else {
        invMap.set(key, {
          tallyItemName: line.tallyItemName,
          unit: line.unit,
          ...(line.baseUnit ? { baseUnit: line.baseUnit } : {}),
          ...(line.conversionFactor !== undefined
            ? { conversionFactor: line.conversionFactor }
            : {}),
          baseQty: lineBaseQty,
          gstSlab: line.gstSlab,
          qty: line.qty,
          taxablePaise: toPaise(line.taxableValue),
        });
      }
    }
  }

  const collectedTaxEntries = collectTaxEntriesFromLines(allLines);
  const taxEntries = params.profile
    ? applyProfileTaxLedgers(collectedTaxEntries, params.profile, invoiceLabel)
    : collectedTaxEntries;
  const inventoryLines = [...invMap.values()];

  return renderInvoiceVoucher({
    shop: params.shop,
    voucherType: 'Sales',
    voucherNumber,
    voucherDate: params.date,
    guid,
    partyLedgerName: cashLedgerName,
    buyerOrSupplierName: cashLedgerName,
    partyStateName: params.shop.stateName,
    isCreditOrBillwise: false,
    narration,
    grandTotalPaise,
    roundOffPaise,
    taxEntries,
    inventoryLines,
    godownName: params.godownName,
    ...(params.profile ? { profile: params.profile, invoiceLabel } : {}),
  });
}

function requireProfileLedger(
  profile: ShopTallyProfile,
  role: TallyProfileLedgerRole,
  invoiceNumber: string,
): string {
  const name = profile[role];
  if (!name) {
    throw new TallyProfileMissingLedgerError({ invoiceNumber, ledgerRole: role });
  }
  return name;
}

/** Party ledger for a sales invoice under a profile. Never Cash for a credit bill, never an invented ledger. */
function resolveProfilePartyLedger(
  invoice: FinalizedInvoice,
  profile: ShopTallyProfile,
  tallyPartyIds: ReadonlySet<string> | undefined,
): string {
  if (invoice.partyId && tallyPartyIds?.has(invoice.partyId)) {
    return invoice.tallyPartyName;
  }
  if (invoice.paymentMode === 'CASH' || invoice.paymentMode === 'UPI') {
    return requireProfileLedger(profile, 'cashLedger', invoice.invoiceNumber);
  }
  return requireProfileLedger(profile, 'genericCreditLedger', invoice.invoiceNumber);
}

/** Points each CGST/SGST/IGST entry at the profile's ledger for that head. */
function applyProfileTaxLedgers(
  entries: AggregatedTaxEntry[],
  profile: ShopTallyProfile,
  invoiceLabel: string,
): AggregatedTaxEntry[] {
  return entries.map((entry) => {
    const role =
      entry.head === 'CGST'
        ? 'cgstLedger'
        : entry.head === 'SGST'
          ? 'sgstLedger'
          : 'igstLedger';
    return {
      ...entry,
      ledgerName: requireProfileLedger(profile, role, invoiceLabel),
    };
  });
}

/** Narration that starts with the Kiran invoice number, so Tally shows which bill a voucher came from. */
function kiranNarration(invoiceLabel: string, narration?: string): string {
  return narration ? `Kiran ${invoiceLabel} | ${narration}` : `Kiran ${invoiceLabel}`;
}

function isIntraStateWalkInCashB2cSales(
  invoice: FinalizedInvoice,
  shop: Shop,
): boolean {
  if (
    invoice.voucherType !== 'SALES' ||
    invoice.paymentMode !== 'CASH' ||
    Boolean(invoice.partyGstin)
  ) {
    return false;
  }
  if (toPaise(invoice.totalIgst) > 0) {
    return false;
  }
  const resolvedState = resolvePartyStateCode(
    shop,
    invoice.partyGstin,
    invoice.partyStateCode,
  );
  return resolvedState === shop.stateCode.trim();
}

/**
 * Generates a TallyPrime-importable `<ENVELOPE>` XML for Sales, Purchase, Receipt, and Payment vouchers.
 * Supports `DAILY_SUMMARY` mode (consolidating intra-state walk-in B2C Cash sales by date while exporting B2B,
 * inter-state B2C, Credit, UPI/Mixed, and Purchase bills individually). Automatically asserts exact `0.00`
 * double-entry balance on every generated voucher before returning XML.
 */
export function exportVouchersToTallyXml(options: ExportVouchersOptions): string {
  const {
    shop,
    invoices = [],
    receipts = [],
    cashMode = shop.tallyCashMode,
    defaultCashLedger = 'Cash',
    defaultBankLedger = 'Bank Account',
    defaultGodownName = 'Main Location',
  } = options;

  const individualInvoices: FinalizedInvoice[] = [];
  const dailyCashBuckets = new Map<string, FinalizedInvoice[]>();

  for (const inv of invoices) {
    if (
      cashMode === 'DAILY_SUMMARY' &&
      isIntraStateWalkInCashB2cSales(inv, shop)
    ) {
      const bucket = dailyCashBuckets.get(inv.invoiceDate) ?? [];
      bucket.push(inv);
      dailyCashBuckets.set(inv.invoiceDate, bucket);
    } else {
      individualInvoices.push(inv);
    }
  }

  const datedVoucherBlocks: Array<{ sortKey: string; xml: string }> = [];

  for (const inv of individualInvoices) {
    const isSales = inv.voucherType === 'SALES';
    const guid =
      inv.tallyGuid ||
      deterministicTallyGuid(`invoice:${shop.id}:${inv.clientEventId}`);
    const partyStateName = resolvePartyStateName(
      shop,
      inv.partyGstin,
      inv.partyStateCode,
    );
    const salesProfile = isSales ? options.profile : undefined;
    const partyLedgerName = salesProfile
      ? resolveProfilePartyLedger(inv, salesProfile, options.tallyPartyIds)
      : inv.tallyPartyName || defaultCashLedger;
    const isCreditOrBillwise =
      inv.paymentMode === 'CREDIT' ||
      (!isSales && partyLedgerName.toLowerCase() !== defaultCashLedger.toLowerCase());

    const collectedTaxEntries = collectTaxEntriesFromLines(inv.lines);
    const taxEntries = salesProfile
      ? applyProfileTaxLedgers(collectedTaxEntries, salesProfile, inv.invoiceNumber)
      : collectedTaxEntries;
    const inventoryLines: InventoryLineForVoucher[] = inv.lines.map((line) => ({
      tallyItemName: line.tallyItemName,
      unit: line.unit,
      ...(line.baseUnit ? { baseUnit: line.baseUnit } : {}),
      ...(line.conversionFactor !== undefined
        ? { conversionFactor: line.conversionFactor }
        : {}),
      ...(line.baseQty !== undefined ? { baseQty: line.baseQty } : {}),
      gstSlab: line.gstSlab,
      qty: line.qty,
      taxablePaise: toPaise(line.taxableValue),
    }));

    const xml = renderInvoiceVoucher({
      shop,
      voucherType: isSales ? 'Sales' : 'Purchase',
      voucherNumber: inv.invoiceNumber,
      voucherDate: inv.invoiceDate,
      guid,
      partyLedgerName,
      buyerOrSupplierName: inv.partyName || partyLedgerName,
      partyGstin: inv.partyGstin,
      partyStateName,
      isCreditOrBillwise,
      narration: salesProfile
        ? kiranNarration(inv.invoiceNumber, inv.narration)
        : inv.narration,
      grandTotalPaise: toPaise(inv.grandTotal),
      roundOffPaise: toPaise(inv.roundOff),
      taxEntries,
      inventoryLines,
      godownName: defaultGodownName,
      ...(salesProfile
        ? { profile: salesProfile, invoiceLabel: inv.invoiceNumber }
        : {}),
    });

    datedVoucherBlocks.push({
      sortKey: `${inv.invoiceDate}:1:${inv.invoiceNumber}`,
      xml,
    });
  }

  for (const [date, dayInvoices] of dailyCashBuckets.entries()) {
    const xml = buildDailyCashSummaryVoucher({
      shop,
      date,
      invoices: dayInvoices,
      defaultCashLedger,
      godownName: defaultGodownName,
      ...(options.profile ? { profile: options.profile } : {}),
    });
    datedVoucherBlocks.push({
      sortKey: `${date}:2:CS-${toTallyDate(date)}`,
      xml,
    });
  }

  for (const receipt of receipts) {
    const xml = renderReceiptOrPaymentVoucher({
      shop,
      receipt,
      defaultCashLedger,
      defaultBankLedger,
    });
    datedVoucherBlocks.push({
      sortKey: `${receipt.voucherDate}:3:${receipt.voucherNumber}`,
      xml,
    });
  }

  datedVoucherBlocks.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER>',
    '    <TALLYREQUEST>Import Data</TALLYREQUEST>',
    '  </HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    '      <REQUESTDESC>',
    '        <REPORTNAME>Vouchers</REPORTNAME>',
    '        <STATICVARIABLES>',
    `          <SVCURRENTCOMPANY>${escapeXml(shop.tallyCompanyName)}</SVCURRENTCOMPANY>`,
    '        </STATICVARIABLES>',
    '      </REQUESTDESC>',
    '      <REQUESTDATA>',
    ...datedVoucherBlocks.map((b) => b.xml),
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\n');

  if (datedVoucherBlocks.length > 0) {
    validateTallyVoucherBalance(xml);
  }

  return xml;
}

type XmlNode = Record<string, unknown>;

function validateStructuredVoucher(
  voucher: VoucherForValidation,
): VoucherBalanceSummary {
  const voucherNumber = voucher.voucherNumber ?? 'UNKNOWN';
  const voucherType = voucher.voucherType ?? 'UNKNOWN';

  if (voucher.entries.length < 2) {
    throw new TallyVoucherBalanceError(
      `Voucher ${voucherNumber} (${voucherType}) must contain at least 2 double-entry ledger lines, got ${voucher.entries.length}`,
      { voucherNumber, voucherType, netBalance: 0 },
    );
  }

  let sumPaise = 0;
  let debitPaise = 0;
  let creditPaise = 0;

  for (const entry of voucher.entries) {
    const paise = toPaise(entry.amount);
    if (entry.isDeemedPositive !== undefined) {
      if (paise < 0 && !entry.isDeemedPositive) {
        throw new TallyVoucherBalanceError(
          `Voucher ${voucherNumber} (${voucherType}) ledger "${entry.ledgerName}" has negative amount ${formatTallyAmount(entry.amount)} but ISDEEMEDPOSITIVE is not Yes`,
          { voucherNumber, voucherType, netBalance: fromPaise(paise) },
        );
      }
      if (paise > 0 && entry.isDeemedPositive) {
        throw new TallyVoucherBalanceError(
          `Voucher ${voucherNumber} (${voucherType}) ledger "${entry.ledgerName}" has positive amount ${formatTallyAmount(entry.amount)} but ISDEEMEDPOSITIVE is Yes`,
          { voucherNumber, voucherType, netBalance: fromPaise(paise) },
        );
      }
    }
    sumPaise += paise;
    if (paise < 0) {
      debitPaise += Math.abs(paise);
    } else {
      creditPaise += paise;
    }
  }

  if (sumPaise !== 0) {
    const netBalance = fromPaise(sumPaise);
    throw new TallyVoucherBalanceError(
      `Voucher ${voucherNumber} (${voucherType}) is unbalanced by ${formatTallyAmount(netBalance)} (Debits=${formatTallyAmount(fromPaise(debitPaise))}, Credits=${formatTallyAmount(fromPaise(creditPaise))})`,
      { voucherNumber, voucherType, netBalance },
    );
  }

  return {
    voucherNumber,
    voucherType,
    entryCount: voucher.entries.length,
    debitTotal: fromPaise(debitPaise),
    creditTotal: fromPaise(creditPaise),
    netBalance: 0,
  };
}

function parseDeemedPositive(raw: unknown): boolean | undefined {
  const val = cleanTallyText(raw).toLowerCase();
  if (val === 'yes') return true;
  if (val === 'no') return false;
  return undefined;
}

function extractVoucherNodesFromXml(xml: string): XmlNode[] {
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    throw new TallyVoucherBalanceError(
      `Malformed Tally voucher XML at line ${validation.err.line}, col ${validation.err.col}: ${validation.err.msg}`,
      { voucherNumber: 'XML', voucherType: 'PARSE', netBalance: 0 },
    );
  }

  const parsed = validationXmlParser.parse(xml) as XmlNode;
  const vouchers: XmlNode[] = [];

  if (parsed['VOUCHER']) {
    vouchers.push(
      ...asArray<XmlNode>(parsed['VOUCHER'] as XmlNode | XmlNode[] | undefined),
    );
  }

  const envelope = parsed['ENVELOPE'] as XmlNode | undefined;
  const body = envelope?.['BODY'] as XmlNode | undefined;
  const containers = [
    body?.['IMPORTDATA'] as XmlNode | undefined,
    body?.['EXPORTDATA'] as XmlNode | undefined,
  ];

  for (const container of containers) {
    const reqData = container?.['REQUESTDATA'] as XmlNode | undefined;
    const msgs = asArray<XmlNode>(
      reqData?.['TALLYMESSAGE'] as XmlNode | XmlNode[] | undefined,
    );
    for (const msg of msgs) {
      vouchers.push(
        ...asArray<XmlNode>(msg['VOUCHER'] as XmlNode | XmlNode[] | undefined),
      );
    }
  }

  return vouchers;
}

/**
 * Runtime double-entry assertion verifying that every Tally `<VOUCHER>` (in XML or structured form)
 * balances to exact `0.00`, obeys Tally `ISDEEMEDPOSITIVE` sign conventions, and has matching
 * inventory/accounting/batch allocations.
 */
export function validateTallyVoucherBalance(
  xmlOrVoucher: string | VoucherForValidation | VoucherForValidation[],
): VoucherBalanceValidationResult {
  if (typeof xmlOrVoucher !== 'string') {
    const list = Array.isArray(xmlOrVoucher) ? xmlOrVoucher : [xmlOrVoucher];
    return {
      valid: true,
      vouchers: list.map(validateStructuredVoucher),
    };
  }

  const voucherNodes = extractVoucherNodesFromXml(xmlOrVoucher);
  if (voucherNodes.length === 0) {
    throw new TallyVoucherBalanceError(
      'No <VOUCHER> elements found in XML to validate',
      { voucherNumber: 'NONE', voucherType: 'NONE', netBalance: 0 },
    );
  }

  const summaries: VoucherBalanceSummary[] = [];

  for (const vNode of voucherNodes) {
    const voucherNumber =
      cleanTallyText(vNode['VOUCHERNUMBER']) || 'UNKNOWN';
    const voucherType =
      cleanTallyText(vNode['VOUCHERTYPENAME'] ?? vNode['@_VCHTYPE']) ||
      'UNKNOWN';

    const allLedgerEntries = asArray<XmlNode>(
      vNode['ALLLEDGERENTRIES.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    const ledgerEntries = asArray<XmlNode>(
      vNode['LEDGERENTRIES.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    const inventoryEntries = asArray<XmlNode>(
      vNode['ALLINVENTORYENTRIES.LIST'] as XmlNode | XmlNode[] | undefined,
    );

    const entries: VoucherLedgerEntryForValidation[] = [];

    if (allLedgerEntries.length > 0) {
      for (const le of allLedgerEntries) {
        entries.push({
          ledgerName: cleanTallyText(le['LEDGERNAME']),
          amount: parseTallyAmount(le['AMOUNT']),
          isDeemedPositive: parseDeemedPositive(le['ISDEEMEDPOSITIVE']),
        });
      }
    } else {
      for (const le of ledgerEntries) {
        entries.push({
          ledgerName: cleanTallyText(le['LEDGERNAME']),
          amount: parseTallyAmount(le['AMOUNT']),
          isDeemedPositive: parseDeemedPositive(le['ISDEEMEDPOSITIVE']),
        });
      }

      for (const inv of inventoryEntries) {
        const itemName = cleanTallyText(inv['STOCKITEMNAME']);
        const invAmountPaise = toPaise(parseTallyAmount(inv['AMOUNT']));

        const acctAllocs = asArray<XmlNode>(
          inv['ACCOUNTINGALLOCATIONS.LIST'] as XmlNode | XmlNode[] | undefined,
        );
        let allocSumPaise = 0;
        for (const alloc of acctAllocs) {
          const amt = parseTallyAmount(alloc['AMOUNT']);
          allocSumPaise += toPaise(amt);
          entries.push({
            ledgerName: cleanTallyText(alloc['LEDGERNAME']),
            amount: amt,
            isDeemedPositive: parseDeemedPositive(alloc['ISDEEMEDPOSITIVE']),
          });
        }

        if (acctAllocs.length > 0 && allocSumPaise !== invAmountPaise) {
          const diff = fromPaise(allocSumPaise - invAmountPaise);
          throw new TallyVoucherBalanceError(
            `Voucher ${voucherNumber} (${voucherType}) inventory "${itemName}" amount mismatch between line (${formatTallyAmount(fromPaise(invAmountPaise))}) and accounting allocations (${formatTallyAmount(fromPaise(allocSumPaise))})`,
            { voucherNumber, voucherType, netBalance: diff },
          );
        }

        const batchAllocs = asArray<XmlNode>(
          inv['BATCHALLOCATIONS.LIST'] as XmlNode | XmlNode[] | undefined,
        );
        if (batchAllocs.length > 0) {
          let batchSumPaise = 0;
          for (const batch of batchAllocs) {
            batchSumPaise += toPaise(parseTallyAmount(batch['AMOUNT']));
          }
          if (batchSumPaise !== invAmountPaise) {
            const diff = fromPaise(batchSumPaise - invAmountPaise);
            throw new TallyVoucherBalanceError(
              `Voucher ${voucherNumber} (${voucherType}) inventory "${itemName}" batch allocation mismatch`,
              { voucherNumber, voucherType, netBalance: diff },
            );
          }
        }
      }
    }

    summaries.push(
      validateStructuredVoucher({
        voucherNumber,
        voucherType,
        entries,
      }),
    );
  }

  return {
    valid: true,
    vouchers: summaries,
  };
}
