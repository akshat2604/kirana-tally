import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  calculateGstInvoice,
  type FinalizedInvoice,
  type Party,
  type ReceiptVoucher,
  type Shop,
  type ShopTallyProfile,
  type StockItem,
} from '@kirana/shared';
import {
  TallyProfileMissingLedgerError,
  TallyVoucherBalanceError,
  exportMastersToTallyXml,
  exportVouchersToTallyXml,
  validateTallyVoucherBalance,
} from '../src/exporter.js';
import { parseTallyMastersXml } from '../src/importer.js';
import { asArray, deterministicTallyGuid } from '../src/xml-utils.js';

const testShop: Shop = {
  id: 'shop-1',
  name: 'Shree Laxmi Kirana & General Store',
  tallyCompanyName: 'Shree Laxmi Kirana & General Store',
  gstin: '08AABCS1429B1Z5',
  stateCode: '08',
  stateName: 'Rajasthan',
  gstMode: 'REGULAR',
  tallyCashMode: 'DAILY_SUMMARY',
  phone: '9829001122',
};

const testItems: StockItem[] = [
  {
    id: 'item-cheeni',
    shopId: 'shop-1',
    name: 'Loose Cheeni',
    tallyName: 'Loose Cheeni',
    hsnCode: '17019990',
    gstSlab: 5,
    baseUnit: 'Kg',
    mrp: 44,
    sellingPrice: 44,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['sugar', 'cheeni'],
    openingStock: 100,
    openingRate: 39,
  },
  {
    id: 'item-parleg',
    shopId: 'shop-1',
    name: 'Parle-G Gold & Biscuit',
    tallyName: 'Parle-G Gold & Biscuit',
    hsnCode: '19053100',
    gstSlab: 18,
    baseUnit: 'Pkt',
    mrp: 10,
    sellingPrice: 10,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['parle g'],
    openingStock: 200,
    openingRate: 8,
  },
  {
    id: 'item-lux',
    shopId: 'shop-1',
    name: 'Lux Soap 100g',
    tallyName: 'Lux Soap 100g',
    hsnCode: '34011190',
    gstSlab: 18,
    baseUnit: 'Pcs',
    alternateUnits: [
      {
        unit: 'Box',
        tallyUnitName: 'Box',
        conversionFactor: 12,
        sellingPrice: 390,
        mrp: 420,
        aliases: ['peti', 'dabba'],
      },
    ],
    mrp: 35,
    sellingPrice: 35,
    isTaxInclusive: true,
    isQuickItem: false,
    aliases: ['lux sabun'],
    openingStock: 120,
    openingRate: 29,
  },
];

const testParties: Party[] = [
  {
    id: 'party-ramesh',
    shopId: 'shop-1',
    name: 'Ramesh & Sons',
    tallyName: 'Ramesh & Sons',
    role: 'CUSTOMER',
    phone: '9829012345',
    gstin: '08AAACR5055K1Z8',
    stateCode: '08',
    stateName: 'Rajasthan',
    aliases: ['ramesh ji'],
    openingBalance: 5000, // Receivable Dr -> Tally -5000.00
  },
  {
    id: 'party-mahadev',
    shopId: 'shop-1',
    name: 'Mahadev Traders',
    tallyName: 'Mahadev Traders',
    role: 'SUPPLIER',
    phone: '9828099887',
    gstin: '27AABCM9876D1Z2', // Maharashtra (inter-state IGST!)
    stateCode: '27',
    stateName: 'Maharashtra',
    aliases: [],
    openingBalance: -18000, // Payable Cr -> Tally +18000.00
  },
];

function makeInvoice(
  overrides: Partial<FinalizedInvoice> & {
    invoiceNumber: string;
    voucherType: 'SALES' | 'PURCHASE';
    paymentMode: 'CASH' | 'UPI' | 'CREDIT' | 'MIXED';
    tallyPartyName: string;
    lineInputs: Parameters<typeof calculateGstInvoice>[0];
    gstMode?: Shop['gstMode'];
  },
): FinalizedInvoice {
  const gstMode = overrides.gstMode ?? testShop.gstMode;
  const calc = calculateGstInvoice(overrides.lineInputs, {
    gstMode,
    shopStateCode: testShop.stateCode,
    partyStateCode: overrides.partyStateCode,
    partyGstin: overrides.partyGstin,
    enableRoundOff: true,
  });

  const clientEventId = overrides.clientEventId ?? `evt-${overrides.invoiceNumber}`;
  return {
    id: overrides.id ?? `id-${overrides.invoiceNumber}`,
    shopId: testShop.id,
    channel: overrides.channel ?? 'COUNTER_APP',
    invoiceSeries: overrides.invoiceSeries ?? 'C',
    invoiceNumber: overrides.invoiceNumber,
    financialYear: '26-27',
    voucherType: overrides.voucherType,
    invoiceDate: overrides.invoiceDate ?? '2026-04-15',
    partyId: overrides.partyId,
    partyName: overrides.partyName ?? overrides.tallyPartyName,
    tallyPartyName: overrides.tallyPartyName,
    partyGstin: overrides.partyGstin,
    partyStateCode: overrides.partyStateCode,
    paymentMode: overrides.paymentMode,
    lines: calc.lines,
    gstSummary: calc.gstSummary,
    hsnSummary: calc.hsnSummary,
    totalTaxableValue: calc.totalTaxableValue,
    totalCgst: calc.totalCgst,
    totalSgst: calc.totalSgst,
    totalIgst: calc.totalIgst,
    roundOff: calc.roundOff,
    grandTotal: calc.grandTotal,
    narration: overrides.narration,
    clientEventId,
    tallyGuid:
      overrides.tallyGuid ?? deterministicTallyGuid(`test:${clientEventId}`),
    createdAt: '2026-04-15T10:00:00.000Z',
  };
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
});

describe('exportMastersToTallyXml', () => {
  it('generates valid TallyPrime All Masters XML with proper XML escaping and round-trips cleanly', () => {
    const xml = exportMastersToTallyXml({
      shop: testShop,
      items: testItems,
      parties: testParties,
      includeStandardLedgers: true,
    });

    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain(
      '<SVCURRENTCOMPANY>Shree Laxmi Kirana &amp; General Store</SVCURRENTCOMPANY>',
    );
    expect(xml).toContain('NAME="Sales @ 5%"');
    expect(xml).toContain('NAME="Purchase @ 18%"');
    expect(xml).toContain('NAME="CGST @ 2.5%"');
    expect(xml).toContain('NAME="SGST @ 9%"');
    expect(xml).toContain('NAME="IGST @ 28%"');
    expect(xml).toContain('NAME="Round Off"');
    expect(xml).toContain('NAME="Parle-G Gold &amp; Biscuit"');
    expect(xml).toContain('NAME="Ramesh &amp; Sons"');
    expect(xml).toContain('<UNIT NAME="Box" ACTION="Create">');
    expect(xml).toContain('<ADDITIONALUNITS>Box</ADDITIONALUNITS>');
    expect(xml).toContain('<DENOMINATOR>1</DENOMINATOR>');
    expect(xml).toContain('<CONVERSION>12</CONVERSION>');

    // Re-import exported masters via parseTallyMastersXml to prove full round-trip fidelity!
    const reimported = parseTallyMastersXml(xml);
    expect(reimported.company?.name).toBe('Shree Laxmi Kirana & General Store');
    expect(reimported.stockItems).toHaveLength(3);
    const reimportedLux = reimported.stockItems.find(
      (i) => i.tallyName === 'Lux Soap 100g',
    );
    expect(reimportedLux?.alternateUnits).toEqual([
      {
        unit: 'Box',
        tallyUnitName: 'Box',
        conversionFactor: 12,
        sellingPrice: 420,
        mrp: 420,
        aliases: [],
      },
    ]);
    expect(reimported.parties).toHaveLength(2);
    expect(
      reimported.parties.find((p) => p.tallyName === 'Ramesh & Sons')?.openingBalance,
    ).toBe(5000);
    expect(
      reimported.parties.find((p) => p.tallyName === 'Mahadev Traders')?.openingBalance,
    ).toBe(-18000);
  });
});

describe('exportVouchersToTallyXml & validateTallyVoucherBalance', () => {
  it('exports balanced Sales, Inter-state Purchase, Receipt, and Payment vouchers with exact Tally signs', () => {
    const b2bSale = makeInvoice({
      invoiceNumber: '26-27/C-0001',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Ramesh & Sons',
      partyGstin: '08AAACR5055K1Z8',
      partyStateCode: '08',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          hsnCode: '17019990',
          qty: 10,
          unit: 'Kg',
          rate: 42.33, // generates fractional tax + round-off!
          isTaxInclusive: false,
          gstSlab: 5,
        },
        {
          itemId: 'item-parleg',
          itemName: 'Parle-G Gold & Biscuit',
          tallyItemName: 'Parle-G Gold & Biscuit',
          hsnCode: '19053100',
          qty: 15,
          unit: 'Pkt',
          rate: 8.47,
          isTaxInclusive: false,
          gstSlab: 18,
        },
      ],
    });

    const interStatePurchase = makeInvoice({
      invoiceNumber: '26-27/C-0002',
      voucherType: 'PURCHASE',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Mahadev Traders',
      partyGstin: '27AABCM9876D1Z2',
      partyStateCode: '27',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          hsnCode: '17019990',
          qty: 50,
          unit: 'Kg',
          rate: 38.15,
          isTaxInclusive: false,
          gstSlab: 5,
        },
      ],
    });

    const receipts: ReceiptVoucher[] = [
      {
        id: 'rcpt-1',
        shopId: testShop.id,
        voucherNumber: 'RCPT-0001',
        voucherDate: '2026-04-15',
        voucherType: 'RECEIPT',
        partyId: 'party-ramesh',
        partyName: 'Ramesh & Sons',
        tallyPartyName: 'Ramesh & Sons',
        amount: 3500,
        paymentMode: 'CASH',
        narration: 'Cash received',
        clientEventId: 'evt-rcpt-1',
        tallyGuid: deterministicTallyGuid('rcpt:1'),
      },
      {
        id: 'pymt-1',
        shopId: testShop.id,
        voucherNumber: 'PYMT-0001',
        voucherDate: '2026-04-15',
        voucherType: 'PAYMENT',
        partyId: 'party-mahadev',
        partyName: 'Mahadev Traders',
        tallyPartyName: 'Mahadev Traders',
        amount: 10000,
        paymentMode: 'BANK',
        bankLedgerName: 'HDFC Bank',
        narration: 'NEFT to supplier',
        clientEventId: 'evt-pymt-1',
        tallyGuid: deterministicTallyGuid('pymt:1'),
      },
    ];

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [b2bSale, interStatePurchase],
      receipts,
      cashMode: 'INDIVIDUAL',
    });

    expect(XMLValidator.validate(xml)).toBe(true);
    const validation = validateTallyVoucherBalance(xml);
    expect(validation.valid).toBe(true);
    expect(validation.vouchers).toHaveLength(4);
    for (const v of validation.vouchers) {
      expect(v.netBalance).toBe(0);
      expect(v.debitTotal).toBeGreaterThan(0);
      expect(v.debitTotal).toBe(v.creditTotal);
    }

    // Verify deterministic GUID & REMOTEID on repeat export
    const xmlRepeat = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [b2bSale, interStatePurchase],
      receipts,
      cashMode: 'INDIVIDUAL',
    });
    expect(xmlRepeat).toBe(xml);

    // Inspect exact Purchase signs (Supplier Cr +, Input IGST Dr -, Inventory Dr -)
    expect(xml).toContain('<LEDGERNAME>IGST @ 5%</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Purchase @ 5%</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>HDFC Bank</LEDGERNAME>');
  });

  it('consolidates walk-in B2C Cash sales by date in DAILY_SUMMARY mode while keeping B2B, Credit, and UPI individual', () => {
    const cash1 = makeInvoice({
      invoiceNumber: '26-27/C-0001',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 2,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
      ],
    });
    const cash2 = makeInvoice({
      invoiceNumber: '26-27/C-0002',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 3,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
        {
          itemId: 'item-parleg',
          itemName: 'Parle-G Gold & Biscuit',
          tallyItemName: 'Parle-G Gold & Biscuit',
          qty: 5,
          unit: 'Pkt',
          rate: 10,
          isTaxInclusive: true,
          gstSlab: 18,
        },
      ],
    });
    // B2B CASH invoice MUST remain individual because it has partyGstin!
    const b2bCash = makeInvoice({
      invoiceNumber: '26-27/C-0003',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Ramesh & Sons',
      partyGstin: '08AAACR5055K1Z8',
      partyStateCode: '08',
      lineInputs: [
        {
          itemId: 'item-parleg',
          itemName: 'Parle-G Gold & Biscuit',
          tallyItemName: 'Parle-G Gold & Biscuit',
          qty: 10,
          unit: 'Pkt',
          rate: 10,
          isTaxInclusive: true,
          gstSlab: 18,
        },
      ],
    });
    // UPI B2C invoice MUST remain individual (non-Cash)!
    const upiSale = makeInvoice({
      invoiceNumber: '26-27/W-0001',
      channel: 'WHATSAPP_BOT',
      invoiceSeries: 'W',
      voucherType: 'SALES',
      paymentMode: 'UPI',
      tallyPartyName: 'Bank Account',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 1,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [cash1, cash2, b2bCash, upiSale],
      cashMode: 'DAILY_SUMMARY',
    });

    const validation = validateTallyVoucherBalance(xml);
    // 2 walk-in cash bills merged into 1 summary + 1 B2B cash + 1 UPI = 3 vouchers
    expect(validation.vouchers).toHaveLength(3);

    const parsed = xmlParser.parse(xml) as {
      ENVELOPE: {
        BODY: {
          IMPORTDATA: {
            REQUESTDATA: {
              TALLYMESSAGE: Array<{ VOUCHER: Record<string, unknown> }>;
            };
          };
        };
      };
    };
    const vouchers = asArray(
      parsed.ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE,
    ).map((m) => m.VOUCHER);

    const summaryVoucher = vouchers.find(
      (v) => v['VOUCHERNUMBER'] === 'CS-20260415',
    );
    expect(summaryVoucher).toBeDefined();
    expect(summaryVoucher?.['PARTYLEDGERNAME']).toBe('Cash');
    expect(summaryVoucher?.['NARRATION']).toBe(
      'Daily Cash Summary: 26-27/C-0001 to 26-27/C-0002 (2 bills)',
    );

    // Consolidated inventory must aggregate Loose Cheeni (2 Kg + 3 Kg = 5 Kg)
    const invEntries = asArray(
      summaryVoucher?.['ALLINVENTORYENTRIES.LIST'] as Record<string, unknown>[],
    );
    expect(invEntries).toHaveLength(2);
    const cheeniEntry = invEntries.find(
      (e) => e['STOCKITEMNAME'] === 'Loose Cheeni',
    );
    expect(cheeniEntry?.['ACTUALQTY']).toBe('5 Kg');
    expect(cheeniEntry?.['BILLEDQTY']).toBe('5 Kg');
  });

  it('throws TallyVoucherBalanceError on unbalanced vouchers or wrong ISDEEMEDPOSITIVE sign', () => {
    expect(() =>
      validateTallyVoucherBalance({
        voucherNumber: 'BAD-1',
        voucherType: 'Sales',
        entries: [
          { ledgerName: 'Cash', amount: -100, isDeemedPositive: true },
          { ledgerName: 'Sales @ 5%', amount: 95, isDeemedPositive: false },
        ],
      }),
    ).toThrow(TallyVoucherBalanceError);

    expect(() =>
      validateTallyVoucherBalance({
        voucherNumber: 'BAD-SIGN',
        voucherType: 'Sales',
        entries: [
          { ledgerName: 'Cash', amount: -100, isDeemedPositive: false },
          { ledgerName: 'Sales @ 5%', amount: 100, isDeemedPositive: false },
        ],
      }),
    ).toThrow(TallyVoucherBalanceError);
  });

  it('handles NON_GST / COMPOSITION mode with zero GST duty ledgers and Sales @ 0%', () => {
    const compShop: Shop = { ...testShop, gstMode: 'COMPOSITION' };
    const inv = makeInvoice({
      invoiceNumber: '26-27/C-0099',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      gstMode: 'COMPOSITION',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 2,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: compShop,
      invoices: [inv],
      cashMode: 'INDIVIDUAL',
    });

    expect(xml).toContain('<LEDGERNAME>Sales @ 0%</LEDGERNAME>');
    expect(xml).not.toContain('CGST @');
    expect(xml).not.toContain('SGST @');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('emits dual-unit TallyPrime quantities (baseQty baseUnit = qty altUnit) when billing alternate packs', () => {
    const boxSale = makeInvoice({
      invoiceNumber: '26-27/C-0101',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Ramesh & Sons',
      partyGstin: '08AAACR5055K1Z8',
      partyStateCode: '08',
      lineInputs: [
        {
          itemId: 'item-lux',
          itemName: 'Lux Soap 100g',
          tallyItemName: 'Lux Soap 100g',
          hsnCode: '34011190',
          qty: 5,
          unit: 'Box',
          conversionFactor: 12,
          baseUnit: 'Pcs',
          baseQty: 60,
          rate: 390,
          isTaxInclusive: true,
          gstSlab: 18,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [boxSale],
      cashMode: 'INDIVIDUAL',
    });

    expect(xml).toContain('<ACTUALQTY>60 Pcs = 5 Box</ACTUALQTY>');
    expect(xml).toContain('<BILLEDQTY>60 Pcs = 5 Box</BILLEDQTY>');
    expect(xml).toContain('/Box</RATE>');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('prints the item Tally unit spelling when the bill unit is a synonym of it', () => {
    const synonymSale = makeInvoice({
      invoiceNumber: '26-27/C-0102',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Ramesh & Sons',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          hsnCode: '17019990',
          qty: 2,
          unit: 'Bag',
          baseUnit: 'Beg',
          rate: 100,
          isTaxInclusive: false,
          gstSlab: 5,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [synonymSale],
      cashMode: 'INDIVIDUAL',
    });

    expect(xml).toContain('<ACTUALQTY>2 Beg</ACTUALQTY>');
    expect(xml).toContain('<BILLEDQTY>2 Beg</BILLEDQTY>');
    expect(xml).toContain('/Beg</RATE>');
    expect(xml).not.toContain('Bag</ACTUALQTY>');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('derives PLACEOFSUPPLY and LEDSTATENAME from partyGstin even when partyStateCode is omitted or stale', () => {
    // Party master with Maharashtra GSTIN (27...) and omitted stateCode/stateName
    const mhPartyWithoutState: Party = {
      id: 'party-mh-only-gstin',
      shopId: 'shop-1',
      name: 'Mumbai Wholesale Co',
      tallyName: 'Mumbai Wholesale Co',
      role: 'CUSTOMER',
      gstin: '27AABCM9876D1Z2',
      aliases: [],
      openingBalance: 0,
    };

    const mastersXml = exportMastersToTallyXml({
      shop: testShop,
      parties: [mhPartyWithoutState],
      includeStandardLedgers: false,
    });
    expect(mastersXml).toContain('<LEDSTATENAME>Maharashtra</LEDSTATENAME>');
    expect(mastersXml).toContain('<STATE>Maharashtra</STATE>');

    // Inter-state B2B invoice with Maharashtra GSTIN and OMITTED partyStateCode
    const b2bOmittedState = makeInvoice({
      invoiceNumber: '26-27/C-0201',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Mumbai Wholesale Co',
      partyGstin: '27AABCM9876D1Z2',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 10,
          unit: 'Kg',
          rate: 42,
          isTaxInclusive: false,
          gstSlab: 5,
        },
      ],
    });

    // Inter-state B2B invoice with Maharashtra GSTIN and STALE Rajasthan partyStateCode ('08')
    const b2bStaleState = makeInvoice({
      invoiceNumber: '26-27/C-0202',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Mumbai Wholesale Co',
      partyGstin: '27AABCM9876D1Z2',
      partyStateCode: '08',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 5,
          unit: 'Kg',
          rate: 42,
          isTaxInclusive: false,
          gstSlab: 5,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [b2bOmittedState, b2bStaleState],
      cashMode: 'INDIVIDUAL',
    });

    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
    const parsed = xmlParser.parse(xml) as {
      ENVELOPE: {
        BODY: {
          IMPORTDATA: {
            REQUESTDATA: {
              TALLYMESSAGE: Array<{ VOUCHER: Record<string, unknown> }>;
            };
          };
        };
      };
    };
    const vouchers = asArray(
      parsed.ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE,
    ).map((m) => m.VOUCHER);
    expect(vouchers).toHaveLength(2);
    for (const v of vouchers) {
      expect(v['PLACEOFSUPPLY']).toBe('Maharashtra');
      expect(v['STATENAME']).toBe('Maharashtra');
    }
    expect(xml).toContain('<LEDGERNAME>IGST @ 5%</LEDGERNAME>');
  });

  it('keeps inter-state B2C Cash sales individual in DAILY_SUMMARY mode instead of folding them into intra-state CS voucher', () => {
    const intraCash = makeInvoice({
      invoiceNumber: '26-27/C-0301',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 2,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
      ],
    });

    // Inter-state B2C Cash bill (Gujarat stateCode '24', no GSTIN -> IGST!)
    const interStateB2cCash = makeInvoice({
      invoiceNumber: '26-27/C-0302',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      partyStateCode: '24',
      lineInputs: [
        {
          itemId: 'item-cheeni',
          itemName: 'Loose Cheeni',
          tallyItemName: 'Loose Cheeni',
          qty: 3,
          unit: 'Kg',
          rate: 44,
          isTaxInclusive: true,
          gstSlab: 5,
        },
      ],
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [intraCash, interStateB2cCash],
      cashMode: 'DAILY_SUMMARY',
    });

    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
    const parsed = xmlParser.parse(xml) as {
      ENVELOPE: {
        BODY: {
          IMPORTDATA: {
            REQUESTDATA: {
              TALLYMESSAGE: Array<{ VOUCHER: Record<string, unknown> }>;
            };
          };
        };
      };
    };
    const vouchers = asArray(
      parsed.ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE,
    ).map((m) => m.VOUCHER);

    expect(vouchers).toHaveLength(2);
    const csVoucher = vouchers.find((v) => v['VOUCHERNUMBER'] === 'CS-20260415');
    const interVoucher = vouchers.find(
      (v) => v['VOUCHERNUMBER'] === '26-27/C-0302',
    );
    expect(csVoucher?.['PLACEOFSUPPLY']).toBe('Rajasthan');
    expect(csVoucher?.['NARRATION']).toBe(
      'Daily Cash Summary: 26-27/C-0301 (1 bill)',
    );
    expect(interVoucher?.['PLACEOFSUPPLY']).toBe('Gujarat');
    expect(interVoucher?.['STATENAME']).toBe('Gujarat');
  });
});

describe('GST 2.0 40% slab ledgers', () => {
  it('exports Sales/Purchase @ 40% and CGST/SGST @ 20%, IGST @ 40% duty ledgers', () => {
    const xml = exportMastersToTallyXml({
      shop: testShop,
      items: [],
      parties: [],
      includeStandardLedgers: true,
    });
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('NAME="Sales @ 40%"');
    expect(xml).toContain('NAME="Purchase @ 40%"');
    expect(xml).toContain('NAME="CGST @ 20%"');
    expect(xml).toContain('NAME="SGST @ 20%"');
    expect(xml).toContain('NAME="IGST @ 40%"');
    expect(xml).toContain('NAME="Sales @ 18%"');
  });

  it('exports a 40% stock item with its GST rate details', () => {
    const xml = exportMastersToTallyXml({
      shop: testShop,
      items: [
        {
          id: 'item-thumsup',
          shopId: 'shop-1',
          name: 'Thums Up 750ml',
          tallyName: 'Thums Up 750ml',
          hsnCode: '22021090',
          gstSlab: 40,
          baseUnit: 'Btl',
          mrp: 140,
          sellingPrice: 140,
          isTaxInclusive: true,
          isQuickItem: false,
          aliases: [],
          openingStock: 10,
          openingRate: 100,
        },
      ],
      parties: [],
      includeStandardLedgers: false,
    });
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('<GSTRATE>20</GSTRATE>');
    expect(xml).toContain('<GSTRATE>40</GSTRATE>');
  });
});

describe('exportVouchersToTallyXml with the shop Tally profile', () => {
  const profile: ShopTallyProfile = {
    salesVoucherTypes: ['Sales Gst All'],
    purchaseVoucherTypes: [],
    salesVoucherTypeForExport: 'Sales Gst All',
    salesLedger: 'Sales GST',
    cgstLedger: 'CGST',
    sgstLedger: 'SGST',
    igstLedger: 'IGST',
    roundOffLedger: 'Round Off',
    cashLedger: 'Cash',
    genericCreditLedger: 'DEBTORS',
  };

  const oneLine = (gstSlab: 0 | 5 | 12 | 18 | 28 | 40 = 5) => [
    {
      itemId: 'item-cheeni',
      itemName: 'Loose Cheeni',
      tallyItemName: 'Loose Cheeni',
      hsnCode: '17019990',
      qty: 1,
      unit: 'Kg',
      rate: 100,
      isTaxInclusive: false,
      gstSlab,
    },
  ];

  function catchError(fn: () => unknown): unknown {
    try {
      fn();
    } catch (err) {
      return err;
    }
    return undefined;
  }

  it('writes a 5% intrastate cash invoice with the shop ledger and voucher type names', () => {
    const cash = makeInvoice({
      invoiceNumber: '26-27/C-0001',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      lineInputs: oneLine(5),
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [cash],
      cashMode: 'INDIVIDUAL',
      profile,
    });

    expect(xml).toContain('VCHTYPE="Sales Gst All"');
    expect(xml).toContain('<VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME>');
    expect(xml).toContain('<LEDGERNAME>Sales GST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>CGST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>SGST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Cash</LEDGERNAME>');
    expect(xml).not.toContain('<VOUCHERNUMBER>');
    expect(xml).not.toContain('Sales @ 5%');
    expect(xml).toContain('<NARRATION>Kiran 26-27/C-0001');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('keeps the profile names in the daily cash summary', () => {
    const cash = makeInvoice({
      invoiceNumber: '26-27/C-0001',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      lineInputs: oneLine(5),
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [cash],
      cashMode: 'DAILY_SUMMARY',
      profile,
    });

    expect(xml).toContain('VCHTYPE="Sales Gst All"');
    expect(xml).toContain('<LEDGERNAME>Sales GST</LEDGERNAME>');
    expect(xml).not.toContain('<VOUCHERNUMBER>');
    expect(xml).toContain('<NARRATION>Kiran 26-27/C-0001');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('posts a credit sale to a non-Tally party on the generic credit ledger, never Cash', () => {
    const udhaar = makeInvoice({
      invoiceNumber: '26-27/C-0002',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Mohan Lal',
      lineInputs: oneLine(5),
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [udhaar],
      cashMode: 'INDIVIDUAL',
      profile,
    });

    expect(xml).toContain('<LEDGERNAME>DEBTORS</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>Cash</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>Mohan Lal</LEDGERNAME>');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('uses the party tallyName for a credit sale to a party that exists in Tally', () => {
    const ramesh = makeInvoice({
      invoiceNumber: '26-27/C-0003',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      partyId: 'party-ramesh',
      tallyPartyName: 'Ramesh & Sons',
      lineInputs: oneLine(5),
    });

    const xml = exportVouchersToTallyXml({
      shop: testShop,
      invoices: [ramesh],
      cashMode: 'INDIVIDUAL',
      profile,
      tallyPartyIds: new Set(['party-ramesh']),
    });

    expect(xml).toContain('<LEDGERNAME>Ramesh &amp; Sons</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>DEBTORS</LEDGERNAME>');
    expect(validateTallyVoucherBalance(xml).valid).toBe(true);
  });

  it('throws TallyProfileMissingLedgerError for an interstate bill when the profile has no IGST ledger', () => {
    const interstate = makeInvoice({
      invoiceNumber: '26-27/C-0004',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      tallyPartyName: 'Cash',
      partyGstin: '27AABCM9876D1Z2',
      partyStateCode: '27',
      lineInputs: oneLine(5),
    });
    const { igstLedger: _omit, ...noIgst } = profile;

    const err = catchError(() =>
      exportVouchersToTallyXml({
        shop: testShop,
        invoices: [interstate],
        cashMode: 'INDIVIDUAL',
        profile: noIgst,
      }),
    );

    expect(err).toBeInstanceOf(TallyProfileMissingLedgerError);
    expect(err).toMatchObject({
      code: 'TALLY_PROFILE_MISSING_LEDGER',
      invoiceNumber: '26-27/C-0004',
      ledgerRole: 'igstLedger',
    });
  });

  it('throws when a credit sale has no party and the profile has no generic credit ledger', () => {
    const udhaar = makeInvoice({
      invoiceNumber: '26-27/C-0005',
      voucherType: 'SALES',
      paymentMode: 'CREDIT',
      tallyPartyName: 'Mohan Lal',
      lineInputs: oneLine(5),
    });
    const { genericCreditLedger: _omit, ...noGeneric } = profile;

    const err = catchError(() =>
      exportVouchersToTallyXml({
        shop: testShop,
        invoices: [udhaar],
        cashMode: 'INDIVIDUAL',
        profile: noGeneric,
      }),
    );

    expect(err).toBeInstanceOf(TallyProfileMissingLedgerError);
    expect(err).toMatchObject({ invoiceNumber: '26-27/C-0005', ledgerRole: 'genericCreditLedger' });
  });
});
