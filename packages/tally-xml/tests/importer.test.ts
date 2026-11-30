import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PartySchema, StockItemSchema } from '@kirana/shared';
import {
  parseTallyMastersXml,
  toSharedParties,
  toSharedStockItems,
} from '../src/importer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const sampleMastersPath = resolve(__dirname, '../samples/sample-tally-masters.xml');

describe('parseTallyMastersXml', () => {
  it('parses the realistic Rajasthan kirana store UTF-8 master export cleanly', () => {
    const raw = readFileSync(sampleMastersPath);
    const result = parseTallyMastersXml(raw);

    expect(result.encoding).toBe('utf-8');
    expect(result.warnings).toEqual([]);
    expect(result.company).toEqual({
      name: 'Shree Laxmi Kirana Store',
      tallyGuid: 'c7b1e3a0-41d2-4f90-8a11-080027a1b2c3',
      gstin: '08AABCS1429B1Z5',
      stateCode: '08',
      stateName: 'Rajasthan',
      phone: '9829001122',
    });

    // Units
    expect(result.units).toHaveLength(5);
    expect(result.units.find((u) => u.name === 'Kg')).toEqual({
      name: 'Kg',
      originalName: 'Kilograms',
      decimalPlaces: 3,
      uqc: 'KGS-KILOGRAMS',
      isSimpleUnit: true,
    });
    expect(result.units.find((u) => u.name === 'Box')).toEqual({
      name: 'Box',
      originalName: 'Boxes',
      decimalPlaces: 0,
      uqc: 'BOX-BOX',
      isSimpleUnit: true,
    });

    // Stock groups (&#4; Primary cleaned!)
    const groceries = result.stockGroups.find((g) => g.name === 'Groceries');
    expect(groceries?.parent).toBe('Primary');
    expect(result.stockGroups.find((g) => g.name === 'Atta & Grains')?.parent).toBe(
      'Groceries',
    );

    // Stock items across TallyPrime 2.x/ERP 9 and 3.0+/4.0+ schemas
    expect(result.stockItems).toHaveLength(6);

    const atta = result.stockItems.find((i) => i.tallyName === 'Chakki Atta');
    expect(atta).toMatchObject({
      hsnCode: '1101',
      gstSlab: 0,
      baseUnit: 'Kg',
      openingStock: 250,
      openingRate: 32,
      mrp: 38,
    });

    const cheeni = result.stockItems.find((i) => i.tallyName === 'Loose Cheeni');
    expect(cheeni).toMatchObject({
      hsnCode: '17019990',
      gstSlab: 5,
      baseUnit: 'Kg',
      openingStock: 180,
      openingRate: 39,
      mrp: 44,
    });

    const parleg = result.stockItems.find((i) => i.tallyName === 'Parle-G Gold 100g');
    expect(parleg).toMatchObject({
      hsnCode: '19053100',
      gstSlab: 5,
      baseUnit: 'Pkt',
      openingStock: 200,
      openingRate: 8.2,
      mrp: 10,
    });

    const maggi = result.stockItems.find(
      (i) => i.tallyName === 'Maggi 2-Min Masala 70g',
    );
    expect(maggi).toMatchObject({
      hsnCode: '19023010',
      gstSlab: 5,
      baseUnit: 'Pkt',
      openingStock: 150,
      openingRate: 11.5,
      mrp: 14,
    });

    const lux = result.stockItems.find((i) => i.tallyName === 'Lux Soap 100g');
    expect(lux).toMatchObject({
      hsnCode: '34011190',
      gstSlab: 5,
      baseUnit: 'Pcs',
      openingStock: 120,
      openingRate: 29,
      mrp: 35,
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 420,
          mrp: 420,
          aliases: [],
        },
      ],
    });

    // Parties (nested debtor/creditor groups resolved, Cash & Sales/GST excluded!)
    expect(result.parties).toHaveLength(3);

    const ramesh = result.parties.find(
      (p) => p.tallyName === 'Ramesh Sharma Enterprises',
    );
    expect(ramesh).toMatchObject({
      role: 'CUSTOMER',
      gstin: '08AAACR5055K1Z8',
      stateCode: '08',
      stateName: 'Rajasthan',
      phone: '9829012345',
      openingBalance: 12500, // Tally -12500 Dr -> +12500 Receivable
    });

    const mohan = result.parties.find((p) => p.tallyName === 'Mohan Lal Verma');
    expect(mohan).toMatchObject({
      role: 'CUSTOMER',
      parentGroup: 'Local Kirana Debtors',
      phone: '9414054321',
      openingBalance: 3200,
    });

    const mahadev = result.parties.find(
      (p) => p.tallyName === 'Mahadev Agro Distributors',
    );
    expect(mahadev).toMatchObject({
      role: 'SUPPLIER',
      parentGroup: 'Jaipur Wholesale Suppliers',
      gstin: '08AABCM9876D1Z2',
      openingBalance: -24500, // Tally +24500 Cr -> -24500 Payable
    });

    // Converted records strictly satisfy @kirana/shared Zod schemas
    const sharedItems = toSharedStockItems(result.stockItems, 'shop-1');
    const sharedParties = toSharedParties(result.parties, 'shop-1');
    for (const item of sharedItems) {
      expect(() => StockItemSchema.parse(item)).not.toThrow();
    }
    for (const party of sharedParties) {
      expect(() => PartySchema.parse(party)).not.toThrow();
    }
  });

  it('decodes UTF-16LE with BOM (TallyPrime Windows export default)', () => {
    const utf8Text = readFileSync(sampleMastersPath, 'utf8');
    const utf16leWithBom = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(utf8Text, 'utf16le'),
    ]);

    const result = parseTallyMastersXml(utf16leWithBom);
    expect(result.encoding).toBe('utf-16le');
    expect(result.stockItems).toHaveLength(6);
    expect(result.parties).toHaveLength(3);
    expect(result.company?.name).toBe('Shree Laxmi Kirana Store');
  });

  it('supports <IMPORTDATA> envelope, deep nested groups, direct RATEDETAILS, and Alternate Units', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>Mewar Kirana Mart</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <GROUP NAME="Zone A Debtors"><PARENT>Sundry Debtors</PARENT></GROUP>
          <GROUP NAME="VIP Credit"><PARENT>Zone A Debtors</PARENT></GROUP>
          <STOCKITEM NAME="Cold Drink 2L">
            <PARENT>&#4; Primary</PARENT>
            <BASEUNITS>Pcs</BASEUNITS>
            <ADDITIONALUNITS>Box</ADDITIONALUNITS>
            <DENOMINATOR>1</DENOMINATOR>
            <CONVERSION>12</CONVERSION>
            <HSNDETAILS.LIST>
              <APPLICABLEFROM>20240401</APPLICABLEFROM>
              <HSNCODE>22021010</HSNCODE>
            </HSNDETAILS.LIST>
            <HSNDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <HSNCODE>22021090</HSNCODE>
            </HSNDETAILS.LIST>
            <GSTDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <TAXABILITY>Taxable</TAXABILITY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD>
                <GSTRATE>14</GSTRATE>
              </RATEDETAILS.LIST>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>SGST</GSTRATEDUTYHEAD>
                <GSTRATE>14</GSTRATE>
              </RATEDETAILS.LIST>
            </GSTDETAILS.LIST>
          </STOCKITEM>
          <LEDGER NAME="Sharma Hotel">
            <PARENT>VIP Credit</PARENT>
            <OPENINGBALANCE>4500.00 Dr</OPENINGBALANCE>
            <LEDGSTREGDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <STATE>Rajasthan</STATE>
              <GSTIN>08BBBBB1111B1Z5</GSTIN>
            </LEDGSTREGDETAILS.LIST>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    const result = parseTallyMastersXml(xml);
    expect(result.company?.name).toBe('Mewar Kirana Mart');
    expect(result.stockItems).toHaveLength(1);
    expect(result.stockItems[0]).toMatchObject({
      tallyName: 'Cold Drink 2L',
      hsnCode: '22021090', // latest APPLICABLEFROM picked!
      gstSlab: 28,
      baseUnit: 'Pcs',
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 0,
          aliases: [],
        },
      ],
    });

    expect(result.parties).toHaveLength(1);
    expect(result.parties[0]).toMatchObject({
      tallyName: 'Sharma Hotel',
      role: 'CUSTOMER',
      parentGroup: 'VIP Credit',
      gstin: '08BBBBB1111B1Z5',
      stateCode: '08',
      openingBalance: 4500,
    });
  });

  it('emits warnings instead of crashing on invalid GSTIN, non-standard GST rate, or cyclic groups', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <EXPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <GROUP NAME="LoopA"><PARENT>LoopB</PARENT></GROUP>
          <GROUP NAME="LoopB"><PARENT>LoopA</PARENT></GROUP>
          <LEDGER NAME="Cyclic Party"><PARENT>LoopA</PARENT></LEDGER>
          <LEDGER NAME="Bad GSTIN Party">
            <PARENT>Sundry Debtors</PARENT>
            <PARTYGSTIN>INVALID123</PARTYGSTIN>
          </LEDGER>
          <STOCKITEM NAME="Weird Tax Item">
            <GSTDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <TAXABILITY>Taxable</TAXABILITY>
              <RATEDETAILS.LIST>
                <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                <GSTRATE>3</GSTRATE>
              </RATEDETAILS.LIST>
            </GSTDETAILS.LIST>
          </STOCKITEM>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

    const result = parseTallyMastersXml(xml);
    expect(result.parties).toHaveLength(1);
    expect(result.parties[0]?.gstin).toBeUndefined();
    expect(result.stockItems[0]?.baseUnit).toBe('Pcs');
    expect(result.stockItems[0]?.gstSlab).toBe(5);
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('defaults omitted DENOMINATOR to 1 for Alternate Units and resolves state aliases via @kirana/shared', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <EXPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <STOCKITEM NAME="Biscuit Pack">
            <BASEUNITS>Pkt</BASEUNITS>
            <ADDITIONALUNITS>Box</ADDITIONALUNITS>
            <CONVERSION>24</CONVERSION>
            <OPENINGRATE>10.00/Pkt</OPENINGRATE>
          </STOCKITEM>
          <LEDGER NAME="Delhi Trader">
            <PARENT>Sundry Debtors</PARENT>
            <LEDSTATENAME>NCT of Delhi</LEDSTATENAME>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

    const result = parseTallyMastersXml(xml);
    expect(result.stockItems[0]?.alternateUnits).toEqual([
      {
        unit: 'Box',
        tallyUnitName: 'Box',
        conversionFactor: 24,
        sellingPrice: 240,
        aliases: [],
      },
    ]);
    expect(result.parties[0]?.stateCode).toBe('07');
  });
});

describe('GST 2.0 40% slab in Tally masters', () => {
  const stockItemXml = (rateLines: string) => `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <EXPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <STOCKITEM NAME="Thums Up 750ml">
            <BASEUNITS>Btl</BASEUNITS>
            <GSTDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <TAXABILITY>Taxable</TAXABILITY>
              ${rateLines}
            </GSTDETAILS.LIST>
          </STOCKITEM>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  it('reads CGST 20 + SGST 20 as a 40% slab without snapping to 28%', () => {
    const result = parseTallyMastersXml(
      stockItemXml(
        '<RATEDETAILS.LIST><GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD><GSTRATE>20</GSTRATE></RATEDETAILS.LIST>' +
          '<RATEDETAILS.LIST><GSTRATEDUTYHEAD>SGST/UTGST</GSTRATEDUTYHEAD><GSTRATE>20</GSTRATE></RATEDETAILS.LIST>',
      ),
    );
    expect(result.stockItems[0]?.gstSlab).toBe(40);
    expect(result.warnings.filter((w) => w.includes('snapped'))).toHaveLength(0);
  });

  it('reads IGST 40 as a 40% slab', () => {
    const result = parseTallyMastersXml(
      stockItemXml('<RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE>40</GSTRATE></RATEDETAILS.LIST>'),
    );
    expect(result.stockItems[0]?.gstSlab).toBe(40);
    expect(result.warnings.filter((w) => w.includes('snapped'))).toHaveLength(0);
  });

  it('still reads legacy 28% masters as 28% (old bills stay valid)', () => {
    const result = parseTallyMastersXml(
      stockItemXml('<RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE>28</GSTRATE></RATEDETAILS.LIST>'),
    );
    expect(result.stockItems[0]?.gstSlab).toBe(28);
  });
});

describe('party sub-groups under debtors and creditors', () => {
  const mastersXml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <IMPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <GROUP NAME="Sundry Debtors Dhariawad"><PARENT>Sundry Debtors</PARENT></GROUP>
          <GROUP NAME="Sundry Creditors Udaipur"><PARENT>Sundry Creditors</PARENT></GROUP>
          <GROUP NAME="Sales Accounts"><PARENT>Primary</PARENT></GROUP>
          <GROUP NAME="Duties &amp; Taxes"><PARENT>Primary</PARENT></GROUP>
          <LEDGER NAME="Test Kirana">
            <PARENT>Sundry Debtors Dhariawad</PARENT>
          </LEDGER>
          <LEDGER NAME="Test Wholesaler">
            <PARENT>Sundry Creditors Udaipur</PARENT>
          </LEDGER>
          <LEDGER NAME="Sales GST">
            <PARENT>Sales Accounts</PARENT>
          </LEDGER>
          <LEDGER NAME="CGST">
            <PARENT>Duties &amp; Taxes</PARENT>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

  it('keeps the direct parent group and resolves the role through the group chain', () => {
    const result = parseTallyMastersXml(mastersXml);

    expect(result.parties).toHaveLength(2);
    expect(result.parties[0]).toMatchObject({
      tallyName: 'Test Kirana',
      role: 'CUSTOMER',
      group: 'Sundry Debtors Dhariawad',
    });
    expect(result.parties[1]).toMatchObject({
      tallyName: 'Test Wholesaler',
      role: 'SUPPLIER',
      group: 'Sundry Creditors Udaipur',
    });

    const shared = toSharedParties(result.parties, 'shop-test');
    expect(shared[0]).toMatchObject({
      role: 'CUSTOMER',
      group: 'Sundry Debtors Dhariawad',
    });
    expect(PartySchema.parse(shared[0])).toMatchObject({ group: 'Sundry Debtors Dhariawad' });
  });

  it('does not treat sales or duty ledgers as parties', () => {
    const result = parseTallyMastersXml(mastersXml);
    const names = result.parties.map((p) => p.tallyName);
    expect(names).not.toContain('Sales GST');
    expect(names).not.toContain('CGST');
  });

  it('terminates on a cyclic group chain without crashing', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
  <GROUP NAME="Loop X"><PARENT>Loop Y</PARENT></GROUP>
  <GROUP NAME="Loop Y"><PARENT>Loop X</PARENT></GROUP>
  <LEDGER NAME="Stuck Ledger"><PARENT>Loop X</PARENT></LEDGER>
</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const result = parseTallyMastersXml(xml);
    expect(result.parties).toEqual([]);
    expect(result.warnings.some((w) => w.includes('Cyclic'))).toBe(true);
  });
});
