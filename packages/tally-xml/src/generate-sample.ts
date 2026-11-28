import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calculateGstInvoice,
  nextInvoiceNumber,
  type FinalizedInvoice,
  type InvoiceLineInput,
  type ReceiptVoucher,
  type Shop,
} from '@kirana/shared';
import {
  exportMastersToTallyXml,
  exportVouchersToTallyXml,
  validateTallyVoucherBalance,
} from './exporter.js';
import {
  parseTallyMastersXml,
  toSharedParties,
  toSharedStockItems,
} from './importer.js';
import { deterministicTallyGuid } from './xml-utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const samplesDir = resolve(__dirname, '../samples');

function main(): void {
  const sampleMastersPath = resolve(samplesDir, 'sample-tally-masters.xml');
  const rawBuffer = readFileSync(sampleMastersPath);
  const imported = parseTallyMastersXml(rawBuffer);

  const shopId = 'shop-raj-01';
  const shop: Shop = {
    id: shopId,
    name: imported.company?.name ?? 'Shree Laxmi Kirana Store',
    tallyCompanyName: imported.company?.name ?? 'Shree Laxmi Kirana Store',
    tallyCompanyGuid: imported.company?.tallyGuid,
    gstin: imported.company?.gstin ?? '08AABCS1429B1Z5',
    stateCode: imported.company?.stateCode ?? '08',
    stateName: imported.company?.stateName ?? 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'DAILY_SUMMARY',
    phone: imported.company?.phone ?? '9829001122',
    address: 'Johari Bazar, Jaipur, Rajasthan',
  };

  const items = toSharedStockItems(imported.stockItems, shopId);
  const parties = toSharedParties(imported.parties, shopId);

  const byName = (name: string) => {
    const found = items.find((i) => i.tallyName === name);
    if (!found) {
      throw new Error(`Expected stock item "${name}" in sample-tally-masters.xml`);
    }
    return found;
  };
  const partyByName = (name: string) => {
    const found = parties.find((p) => p.tallyName === name);
    if (!found) {
      throw new Error(`Expected party "${name}" in sample-tally-masters.xml`);
    }
    return found;
  };

  const atta = byName('Chakki Atta');
  const cheeni = byName('Loose Cheeni');
  const oil = byName('Fortune Soyabean Oil 1L');
  const parleg = byName('Parle-G Gold 100g');
  const maggi = byName('Maggi 2-Min Masala 70g');
  const luxSoap = byName('Lux Soap 100g');
  const luxBoxAlt = luxSoap.alternateUnits?.[0];

  const rameshB2b = partyByName('Ramesh Sharma Enterprises');
  const mohanUdhaar = partyByName('Mohan Lal Verma');
  const mahadevSupplier = partyByName('Mahadev Agro Distributors');

  const invoiceDate = '2026-04-15';
  let counterSeq = 0;
  let whatsappSeq = 0;

  const buildInvoice = (params: {
    id: string;
    channel: 'COUNTER_APP' | 'WHATSAPP_BOT';
    voucherType: 'SALES' | 'PURCHASE';
    partyId?: string;
    partyName: string;
    tallyPartyName: string;
    partyGstin?: string;
    partyStateCode?: string;
    paymentMode: 'CASH' | 'UPI' | 'CREDIT' | 'MIXED';
    lineInputs: InvoiceLineInput[];
    narration: string;
    clientEventId: string;
  }): FinalizedInvoice => {
    const num =
      params.channel === 'COUNTER_APP'
        ? nextInvoiceNumber({
            date: invoiceDate,
            channel: 'COUNTER_APP',
            lastSequence: counterSeq++,
          })
        : nextInvoiceNumber({
            date: invoiceDate,
            channel: 'WHATSAPP_BOT',
            lastSequence: whatsappSeq++,
          });

    const calc = calculateGstInvoice(params.lineInputs, {
      gstMode: shop.gstMode,
      shopStateCode: shop.stateCode,
      partyStateCode: params.partyStateCode,
      partyGstin: params.partyGstin,
      enableRoundOff: true,
    });

    return {
      id: params.id,
      shopId: shop.id,
      channel: params.channel,
      invoiceSeries: num.invoiceSeries,
      invoiceNumber: num.invoiceNumber,
      financialYear: num.financialYear,
      voucherType: params.voucherType,
      invoiceDate,
      ...(params.partyId ? { partyId: params.partyId } : {}),
      partyName: params.partyName,
      tallyPartyName: params.tallyPartyName,
      ...(params.partyGstin ? { partyGstin: params.partyGstin } : {}),
      ...(params.partyStateCode ? { partyStateCode: params.partyStateCode } : {}),
      paymentMode: params.paymentMode,
      lines: calc.lines,
      gstSummary: calc.gstSummary,
      hsnSummary: calc.hsnSummary,
      totalTaxableValue: calc.totalTaxableValue,
      totalCgst: calc.totalCgst,
      totalSgst: calc.totalSgst,
      totalIgst: calc.totalIgst,
      roundOff: calc.roundOff,
      grandTotal: calc.grandTotal,
      narration: params.narration,
      clientEventId: params.clientEventId,
      tallyGuid: deterministicTallyGuid(`sample-inv:${params.clientEventId}`),
      createdAt: '2026-04-15T10:30:00.000Z',
    };
  };

  // 1. B2B GST Sales Invoice (Ramesh Sharma Enterprises, GSTIN 08..., multi-slab tax-exclusive)
  const b2bSale = buildInvoice({
    id: 'inv-b2b-1',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    partyId: rameshB2b.id,
    partyName: rameshB2b.name,
    tallyPartyName: rameshB2b.tallyName,
    partyGstin: rameshB2b.gstin,
    partyStateCode: rameshB2b.stateCode,
    paymentMode: 'CREDIT',
    lineInputs: [
      {
        itemId: atta.id,
        itemName: atta.name,
        tallyItemName: atta.tallyName,
        hsnCode: atta.hsnCode,
        qty: 50,
        unit: atta.baseUnit,
        rate: 35,
        isTaxInclusive: false,
        gstSlab: atta.gstSlab,
      },
      {
        itemId: oil.id,
        itemName: oil.name,
        tallyItemName: oil.tallyName,
        hsnCode: oil.hsnCode,
        qty: 12,
        unit: oil.baseUnit,
        rate: 128.5,
        isTaxInclusive: false,
        gstSlab: oil.gstSlab,
      },
      {
        itemId: maggi.id,
        itemName: maggi.name,
        tallyItemName: maggi.tallyName,
        hsnCode: maggi.hsnCode,
        qty: 24,
        unit: maggi.baseUnit,
        rate: 12.15,
        isTaxInclusive: false,
        gstSlab: maggi.gstSlab,
      },
      {
        itemId: parleg.id,
        itemName: parleg.name,
        tallyItemName: parleg.tallyName,
        hsnCode: parleg.hsnCode,
        qty: 40,
        unit: parleg.baseUnit,
        rate: 8.45,
        isTaxInclusive: false,
        gstSlab: parleg.gstSlab,
      },
      {
        itemId: luxSoap.id,
        itemName: luxSoap.name,
        tallyItemName: luxSoap.tallyName,
        hsnCode: luxSoap.hsnCode,
        qty: 5,
        unit: luxBoxAlt?.unit ?? 'Box',
        conversionFactor: luxBoxAlt?.conversionFactor ?? 12,
        baseUnit: luxSoap.baseUnit,
        baseQty: 5 * (luxBoxAlt?.conversionFactor ?? 12),
        rate: 390, // 5 Boxes @ Rs 390 = Rs 1950 (inclusive wholesale box price)
        isTaxInclusive: true,
        gstSlab: luxSoap.gstSlab,
      },
    ],
    narration: 'B2B wholesale kirana supply to Ramesh Sharma Enterprises',
    clientEventId: 'evt-sample-b2b-001',
  });

  // 2. Walk-in Cash Bills (consolidated into ONE Daily Cash Summary voucher)
  const cashBill1 = buildInvoice({
    id: 'inv-cash-1',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    partyName: 'Cash',
    tallyPartyName: 'Cash',
    paymentMode: 'CASH',
    lineInputs: [
      {
        itemId: cheeni.id,
        itemName: cheeni.name,
        tallyItemName: cheeni.tallyName,
        hsnCode: cheeni.hsnCode,
        qty: 2,
        unit: cheeni.baseUnit,
        rate: 44,
        isTaxInclusive: true,
        gstSlab: cheeni.gstSlab,
      },
      {
        itemId: parleg.id,
        itemName: parleg.name,
        tallyItemName: parleg.tallyName,
        hsnCode: parleg.hsnCode,
        qty: 3,
        unit: parleg.baseUnit,
        rate: 10,
        isTaxInclusive: true,
        gstSlab: parleg.gstSlab,
      },
    ],
    narration: 'Walk-in counter cash sale',
    clientEventId: 'evt-sample-cash-001',
  });

  const cashBill2 = buildInvoice({
    id: 'inv-cash-2',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    partyName: 'Cash',
    tallyPartyName: 'Cash',
    paymentMode: 'CASH',
    lineInputs: [
      {
        itemId: cheeni.id,
        itemName: cheeni.name,
        tallyItemName: cheeni.tallyName,
        hsnCode: cheeni.hsnCode,
        qty: 1.5,
        unit: cheeni.baseUnit,
        rate: 44,
        isTaxInclusive: true,
        gstSlab: cheeni.gstSlab,
      },
      {
        itemId: oil.id,
        itemName: oil.name,
        tallyItemName: oil.tallyName,
        hsnCode: oil.hsnCode,
        qty: 2,
        unit: oil.baseUnit,
        rate: 140,
        isTaxInclusive: true,
        gstSlab: oil.gstSlab,
      },
    ],
    narration: 'Walk-in counter cash sale',
    clientEventId: 'evt-sample-cash-002',
  });

  const cashBill3 = buildInvoice({
    id: 'inv-cash-3',
    channel: 'WHATSAPP_BOT',
    voucherType: 'SALES',
    partyName: 'Cash',
    tallyPartyName: 'Cash',
    paymentMode: 'CASH',
    lineInputs: [
      {
        itemId: maggi.id,
        itemName: maggi.name,
        tallyItemName: maggi.tallyName,
        hsnCode: maggi.hsnCode,
        qty: 4,
        unit: maggi.baseUnit,
        rate: 14,
        isTaxInclusive: true,
        gstSlab: maggi.gstSlab,
      },
      {
        itemId: parleg.id,
        itemName: parleg.name,
        tallyItemName: parleg.tallyName,
        hsnCode: parleg.hsnCode,
        qty: 2,
        unit: parleg.baseUnit,
        rate: 10,
        isTaxInclusive: true,
        gstSlab: parleg.gstSlab,
      },
      {
        itemId: luxSoap.id,
        itemName: luxSoap.name,
        tallyItemName: luxSoap.tallyName,
        hsnCode: luxSoap.hsnCode,
        qty: 2,
        unit: luxSoap.baseUnit,
        rate: 35,
        isTaxInclusive: true,
        gstSlab: luxSoap.gstSlab,
      },
    ],
    narration: 'WhatsApp voice cash order',
    clientEventId: 'evt-sample-cash-003',
  });

  // 3. Udhaar Credit Retail Bill (Mohan Lal Verma)
  const udhaarSale = buildInvoice({
    id: 'inv-udhaar-1',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    partyId: mohanUdhaar.id,
    partyName: mohanUdhaar.name,
    tallyPartyName: mohanUdhaar.tallyName,
    partyStateCode: mohanUdhaar.stateCode,
    paymentMode: 'CREDIT',
    lineInputs: [
      {
        itemId: atta.id,
        itemName: atta.name,
        tallyItemName: atta.tallyName,
        hsnCode: atta.hsnCode,
        qty: 10,
        unit: atta.baseUnit,
        rate: 38,
        isTaxInclusive: true,
        gstSlab: atta.gstSlab,
      },
      {
        itemId: cheeni.id,
        itemName: cheeni.name,
        tallyItemName: cheeni.tallyName,
        hsnCode: cheeni.hsnCode,
        qty: 2,
        unit: cheeni.baseUnit,
        rate: 44,
        isTaxInclusive: true,
        gstSlab: cheeni.gstSlab,
      },
      {
        itemId: oil.id,
        itemName: oil.name,
        tallyItemName: oil.tallyName,
        hsnCode: oil.hsnCode,
        qty: 1,
        unit: oil.baseUnit,
        rate: 140,
        isTaxInclusive: true,
        gstSlab: oil.gstSlab,
      },
    ],
    narration: 'Monthly household udhaar bill for Mohan Lal Verma',
    clientEventId: 'evt-sample-udhaar-001',
  });

  // 4. Purchase Restock Invoice (Mahadev Agro Distributors)
  const purchaseRestock = buildInvoice({
    id: 'inv-pur-1',
    channel: 'COUNTER_APP',
    voucherType: 'PURCHASE',
    partyId: mahadevSupplier.id,
    partyName: mahadevSupplier.name,
    tallyPartyName: mahadevSupplier.tallyName,
    partyGstin: mahadevSupplier.gstin,
    partyStateCode: mahadevSupplier.stateCode,
    paymentMode: 'CREDIT',
    lineInputs: [
      {
        itemId: atta.id,
        itemName: atta.name,
        tallyItemName: atta.tallyName,
        hsnCode: atta.hsnCode,
        qty: 100,
        unit: atta.baseUnit,
        rate: 31.5,
        isTaxInclusive: false,
        gstSlab: atta.gstSlab,
      },
      {
        itemId: cheeni.id,
        itemName: cheeni.name,
        tallyItemName: cheeni.tallyName,
        hsnCode: cheeni.hsnCode,
        qty: 50,
        unit: cheeni.baseUnit,
        rate: 38.2,
        isTaxInclusive: false,
        gstSlab: cheeni.gstSlab,
      },
      {
        itemId: oil.id,
        itemName: oil.name,
        tallyItemName: oil.tallyName,
        hsnCode: oil.hsnCode,
        qty: 48,
        unit: oil.baseUnit,
        rate: 116.75,
        isTaxInclusive: false,
        gstSlab: oil.gstSlab,
      },
      {
        itemId: parleg.id,
        itemName: parleg.name,
        tallyItemName: parleg.tallyName,
        hsnCode: parleg.hsnCode,
        qty: 100,
        unit: parleg.baseUnit,
        rate: 7.9,
        isTaxInclusive: false,
        gstSlab: parleg.gstSlab,
      },
    ],
    narration: 'Wholesale stock purchase from Mahadev Agro Distributors (Bill #MAD-402)',
    clientEventId: 'evt-sample-pur-001',
  });

  // 5. Receipt (Udhaar Payment Received) & Payment (Supplier Settlement)
  const receipts: ReceiptVoucher[] = [
    {
      id: 'rcpt-1',
      shopId: shop.id,
      voucherNumber: 'RCPT-0001',
      voucherDate: invoiceDate,
      voucherType: 'RECEIPT',
      partyId: mohanUdhaar.id,
      partyName: mohanUdhaar.name,
      tallyPartyName: mohanUdhaar.tallyName,
      amount: 2000,
      paymentMode: 'UPI',
      bankLedgerName: 'Bank Account',
      narration: 'Udhaar payment received via UPI from Mohan Lal Verma',
      clientEventId: 'evt-sample-rcpt-001',
      tallyGuid: deterministicTallyGuid('sample-rcpt:evt-sample-rcpt-001'),
    },
    {
      id: 'pymt-1',
      shopId: shop.id,
      voucherNumber: 'PYMT-0001',
      voucherDate: invoiceDate,
      voucherType: 'PAYMENT',
      partyId: mahadevSupplier.id,
      partyName: mahadevSupplier.name,
      tallyPartyName: mahadevSupplier.tallyName,
      amount: 15000,
      paymentMode: 'BANK',
      bankLedgerName: 'Bank Account',
      narration: 'NEFT part payment to Mahadev Agro Distributors',
      clientEventId: 'evt-sample-pymt-001',
      tallyGuid: deterministicTallyGuid('sample-pymt:evt-sample-pymt-001'),
    },
  ];

  const mastersXml = exportMastersToTallyXml({
    shop,
    items,
    parties,
    units: imported.units,
    includeStandardLedgers: true,
  });

  const vouchersXml = exportVouchersToTallyXml({
    shop,
    invoices: [b2bSale, cashBill1, cashBill2, cashBill3, udhaarSale, purchaseRestock],
    receipts,
    cashMode: 'DAILY_SUMMARY',
  });

  const validation = validateTallyVoucherBalance(vouchersXml);

  const outMastersPath = resolve(samplesDir, 'generated-kirana-masters.xml');
  const outVouchersPath = resolve(samplesDir, 'generated-kirana-vouchers.xml');
  writeFileSync(outMastersPath, mastersXml, 'utf8');
  writeFileSync(outVouchersPath, vouchersXml, 'utf8');

  console.log(`Parsed ${imported.stockItems.length} stock items & ${imported.parties.length} parties from ${sampleMastersPath}`);
  console.log(`Wrote TallyPrime Masters XML:  ${outMastersPath}`);
  console.log(`Wrote TallyPrime Vouchers XML: ${outVouchersPath}`);
  console.log(`Validated ${validation.vouchers.length} vouchers (all balanced to 0.00):`);
  for (const v of validation.vouchers) {
    console.log(
      `  - ${v.voucherType.padEnd(8)} ${v.voucherNumber.padEnd(14)} entries=${v.entryCount} Dr=${v.debitTotal.toFixed(2)} Cr=${v.creditTotal.toFixed(2)} net=${v.netBalance.toFixed(2)}`,
    );
  }
}

main();
