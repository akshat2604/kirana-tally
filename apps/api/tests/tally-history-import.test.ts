import { describe, expect, it } from 'vitest';
import type { ShopRecord } from '../src/types.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { importTallyHistory } from '../src/services/tallyHistoryImport.js';

const SHOP_ID = 'shop-history-test';

// Synthetic names only: no real customer or item data.
const MASTERS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <GROUP NAME="Sundry Debtors Dhariawad"><PARENT>Sundry Debtors</PARENT></GROUP>
          <GROUP NAME="Sundry Creditors Udaipur"><PARENT>Sundry Creditors</PARENT></GROUP>
          <LEDGER NAME="Test Shop Debtor">
            <PARENT>Sundry Debtors Dhariawad</PARENT>
          </LEDGER>
          <LEDGER NAME="Test Village Debtor">
            <PARENT>Sundry Debtors</PARENT>
          </LEDGER>
          <LEDGER NAME="Test Creditor Wholesaler">
            <PARENT>Sundry Creditors Udaipur</PARENT>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

interface LineSpec {
  name: string;
  hsn: string;
  unit: string;
  qty: number;
  rate: string;
  incl?: string;
  amount: string;
  slab: number;
  ledger?: string;
}

function inventoryLine(l: LineSpec): string {
  return `
            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>${l.name}</STOCKITEMNAME>
              <GSTHSNNAME>${l.hsn}</GSTHSNNAME>
              <RATE>${l.rate}/${l.unit}</RATE>
              ${l.incl !== undefined ? `<INCLVATRATE>${l.incl}/${l.unit}</INCLVATRATE>` : ''}
              <AMOUNT>${l.amount}</AMOUNT>
              <ACTUALQTY> ${l.qty} ${l.unit}</ACTUALQTY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                <GSTRATE> ${l.slab}</GSTRATE>
              </RATEDETAILS.LIST>
              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>${l.ledger ?? 'Sales GST'}</LEDGERNAME>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>`;
}

function voucher(opts: {
  type: 'Sales Gst All' | 'Purchases Gst All';
  guid: string;
  date: string;
  number: string;
  party: string;
  lines: LineSpec[];
}): string {
  return `
          <VOUCHER VCHTYPE="${opts.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${opts.date}</DATE>
            <VOUCHERTYPENAME>${opts.type}</VOUCHERTYPENAME>
            <GUID>${opts.guid}</GUID>
            <VOUCHERNUMBER>${opts.number}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${opts.party}</PARTYLEDGERNAME>
            <ISINVOICE>Yes</ISINVOICE>
            <ISOPTIONAL>No</ISOPTIONAL>
            <ISCANCELLED>No</ISCANCELLED>
            <ISDELETED>No</ISDELETED>
            ${opts.lines.map(inventoryLine).join('')}
          </VOUCHER>`;
}

const TRANSACTIONS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Export</TALLYREQUEST><ID>Voucher Register</ID></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          ${voucher({
            type: 'Sales Gst All',
            guid: 'sales-918-guid',
            date: '20261001',
            number: '918',
            party: 'Cash',
            lines: [
              {
                name: 'ZB POUCH SMALL MIX 5/-',
                hsn: '33074100',
                unit: 'Pkt',
                qty: 5,
                rate: '104.76',
                incl: '110.00',
                amount: '523.80',
                slab: 5,
              },
            ],
          })}
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          ${voucher({
            type: 'Sales Gst All',
            guid: 'sales-919-guid',
            date: '20261002',
            number: '919',
            party: 'Test Shop Debtor',
            lines: [
              // No INCLVATRATE: tax-inclusive rate is 100.00 + 18% = 118.00 (11800 paise).
              {
                name: 'TEST SOAP BAR',
                hsn: '34011190',
                unit: 'Pkt',
                qty: 2,
                rate: '100.00',
                amount: '200.00',
                slab: 18,
              },
              // Different unit from the item's base unit: kept on the voucher, no price observation.
              {
                name: 'TEST SOAP BAR',
                hsn: '34011190',
                unit: 'Box',
                qty: 1,
                rate: '1000.00',
                amount: '1000.00',
                slab: 18,
              },
            ],
          })}
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          ${voucher({
            type: 'Purchases Gst All',
            guid: 'purchase-1-guid',
            date: '20261001',
            number: 'P-1',
            party: 'Test Creditor Wholesaler',
            lines: [
              {
                name: 'TEST PRESET ITEM',
                hsn: '12345678',
                unit: 'Pkt',
                qty: 10,
                rate: '50.00',
                amount: '500.00',
                slab: 12,
                ledger: 'Purchase GST',
              },
            ],
          })}
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

function emptyShop(): ShopRecord {
  const now = '2026-11-30T00:00:00.000Z';
  return {
    id: SHOP_ID,
    name: 'Test Kirana',
    tallyCompanyName: 'Test Kirana',
    stateCode: '08',
    stateName: 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'INDIVIDUAL',
    phone: '+919800000000',
    authorizedWhatsappPhones: [],
    createdAt: now,
    updatedAt: now,
  };
}

async function freshRepo(): Promise<MemoryRepository> {
  const repo = new MemoryRepository();
  await repo.createShop(emptyShop());
  return repo;
}

const files = { mastersXml: MASTERS_XML, transactionsXml: TRANSACTIONS_XML };

describe('importTallyHistory', () => {
  it('creates parties, items and the shop profile from a fresh export', async () => {
    const repo = await freshRepo();
    const result = await importTallyHistory(repo, SHOP_ID, files);

    expect(result.parties).toEqual({ created: 3, updated: 0 });
    expect(result.items).toEqual({ created: 3, updated: 0 });
    expect(result.profile.salesLedger).toBe('Sales GST');

    const shop = await repo.getShop(SHOP_ID);
    expect(shop?.tallyProfile?.salesLedger).toBe('Sales GST');
    expect(shop?.tallySendEnabled).toBeUndefined();
    expect(await repo.listParties(SHOP_ID)).toHaveLength(3);
  });

  it('derives item fields from the sales and purchase lines', async () => {
    const repo = await freshRepo();
    await importTallyHistory(repo, SHOP_ID, files);

    const item = (await repo.listStockItems(SHOP_ID)).find(
      (i) => i.tallyName === 'ZB POUCH SMALL MIX 5/-',
    );
    expect(item).toMatchObject({
      baseUnit: 'Pkt',
      gstSlab: 5,
      hsnCode: '33074100',
      sellingPrice: 110,
      onPakkaBillByDefault: true,
      isTaxInclusive: true,
      gstPending: false,
    });
  });

  it('stores a tax-inclusive price observation, grossing up the rate when INCLVATRATE is absent', async () => {
    const repo = await freshRepo();
    await importTallyHistory(repo, SHOP_ID, files);

    const observations = await repo.listPriceObservations({ shopId: SHOP_ID });
    const soap = observations.find((o) => o.id === 'tally:sales-919-guid:0');
    expect(soap).toMatchObject({ ratePaise: 11800, source: 'TALLY_SALE', invoiceId: 'tally:sales-919-guid' });
    expect(soap?.partyId).toBeDefined();

    const cashSale = observations.find((o) => o.id === 'tally:sales-918-guid:0');
    expect(cashSale?.partyId).toBeUndefined();
    expect(observations.find((o) => o.id === 'tally:sales-919-guid:1')).toBeUndefined();
  });

  it('is idempotent: a second run on the same files creates nothing and adds no rows', async () => {
    const repo = await freshRepo();
    await importTallyHistory(repo, SHOP_ID, files);
    const observationsBefore = (await repo.listPriceObservations({ shopId: SHOP_ID })).length;
    const linesBefore = (await repo.listTallyVoucherLines(SHOP_ID)).length;

    const second = await importTallyHistory(repo, SHOP_ID, files);

    expect(second.parties.created).toBe(0);
    expect(second.items.created).toBe(0);
    expect(second.priceObservations).toBe(0);
    expect((await repo.listPriceObservations({ shopId: SHOP_ID })).length).toBe(observationsBefore);
    expect((await repo.listTallyVoucherLines(SHOP_ID)).length).toBe(linesBefore);
  });

  it('shows clean names (no accountant markers or stray dots) but keeps the exact Tally name', async () => {
    const repo = await freshRepo();
    const marked = MASTERS_XML.replace(
      '<LEDGER NAME="Test Village Debtor">',
      '<LEDGER NAME="X..Test Marked Debtor"><PARENT>Sundry Debtors</PARENT></LEDGER>\n          <LEDGER NAME="Test Village Debtor">',
    );
    // Item names with stray dots: a raw-named item is cleaned; an owner rename is kept.
    const dotted = TRANSACTIONS_XML.split('ZB POUCH SMALL MIX 5/-').join('ZB.POUCH SMALL MIX 5/-.');
    const base = {
      shopId: SHOP_ID, gstSlab: 5 as const, baseUnit: 'Pkt', sellingPrice: 10, isTaxInclusive: true,
      isQuickItem: false, aliases: [], openingStock: 0,
    };
    await repo.upsertStockItem({ ...base, id: 'item-renamed', name: 'My Soap', tallyName: 'TEST SOAP BAR' });
    await importTallyHistory(repo, SHOP_ID, { mastersXml: marked, transactionsXml: dotted });

    const party = (await repo.listParties(SHOP_ID)).find((p) => p.tallyName === 'X..Test Marked Debtor');
    expect(party?.name).toBe('Test Marked Debtor');
    const pouch = (await repo.listStockItems(SHOP_ID)).find((i) => i.tallyName === 'ZB.POUCH SMALL MIX 5/-.');
    expect(pouch?.name).toBe('ZB POUCH SMALL MIX 5/-');
    expect((await repo.getStockItem(SHOP_ID, 'item-renamed'))?.name).toBe('My Soap');

    // Re-import over a raw name left by an older import cleans it.
    await repo.upsertStockItem({ ...pouch!, name: pouch!.tallyName });
    await importTallyHistory(repo, SHOP_ID, { mastersXml: marked, transactionsXml: dotted });
    expect((await repo.getStockItem(SHOP_ID, pouch!.id))?.name).toBe('ZB POUCH SMALL MIX 5/-');
  });

  it('never overwrites an owner-set onPakkaBillByDefault of false', async () => {
    const repo = await freshRepo();
    await repo.upsertStockItem({
      id: 'item-preset',
      shopId: SHOP_ID,
      name: 'TEST PRESET ITEM',
      tallyName: 'TEST PRESET ITEM',
      gstSlab: 12,
      baseUnit: 'Pkt',
      sellingPrice: 60,
      isTaxInclusive: true,
      isQuickItem: false,
      onPakkaBillByDefault: false,
      aliases: [],
      openingStock: 0,
    });

    await importTallyHistory(repo, SHOP_ID, files);

    const item = await repo.getStockItem(SHOP_ID, 'item-preset');
    expect(item?.onPakkaBillByDefault).toBe(false);
  });
});
