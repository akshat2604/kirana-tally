/**
 * Sales vouchers held by the mock TallyPrime company, and the "Voucher Register" Export Data reply
 * built from them. Vouchers imported by Kiran's own push are stored too, so a pull sees them the way
 * a real TallyPrime would.
 *
 * The seed (`generateDemoSales`) creates ~200 DEMO sales over the last 60 days across the demo catalog.
 * Deterministic: a fixed seed and a fixed anchor date, so tests and demos see the same numbers.
 * Loose goods (names containing "Loose") are never on these pakka vouchers: a shopkeeper sells them
 * over the counter as cash/kacha, which is what the knowledge base is meant to learn.
 */
import {
  cleanTallyText,
  deterministicTallyGuid,
  escapeXml,
  gstDutyLedgerName,
  parseTallyAmount,
  parseTallyQuantity,
  salesLedgerName,
  asArray,
} from '@kirana/tally-xml';
import { MOCK_TALLY_ITEMS, MOCK_TALLY_PARTIES } from '../services/tallyMasterSource.js';
import { slabFromSalesLedger } from './voucherRegister.js';

export const DEMO_SALES_SEED = 20261129;
export const DEMO_SALES_COUNT = 200;
export const DEMO_SALES_DAYS = 60;
/** Items the demo shop sells most: they get a higher chance of appearing on a voucher. */
const FREQUENT_KEYS = new Set([
  'parle-g', 'milk', 'bread', 'anda', 'yippee', 'lays-classic', 'thums-up', 'surf',
  'lifebuoy', 'tata-tea', 'dettol', 'machis', 'toor-dal', 'tata-sampann-toor', 'sprite', 'good-day',
]);

export interface MockSalesLine {
  stockItem: string;
  qty: number;
  unit: string;
  /** Taxable amount of the line, paise. */
  taxablePaise: number;
  /** Sales ledger the line posts to, e.g. "Sales @ 5%". */
  salesLedger: string;
}

export interface MockSalesVoucher {
  guid: string;
  /** YYYYMMDD, as Tally stores DATE. */
  date: string;
  number: string;
  party: string;
  narration?: string;
  lines: MockSalesLine[];
}

type Node = Record<string, unknown>;

/** Builds a sales voucher from a Tally VOUCHER node (used when Kiran pushes an invoice). Null for non-sales vouchers. */
export function salesVoucherFromNode(voucher: Node): MockSalesVoucher | null {
  const vtype = (cleanTallyText(voucher['VOUCHERTYPENAME']) || cleanTallyText(voucher['@_VCHTYPE'])).toLowerCase();
  if (vtype !== 'sales') return null;
  const guid =
    cleanTallyText(voucher['GUID']) || cleanTallyText(voucher['@_REMOTEID']) || cleanTallyText(voucher['REMOTEID']);
  const lines: MockSalesLine[] = asArray<Node>(voucher['ALLINVENTORYENTRIES.LIST'] as Node | Node[] | undefined).map(
    (inv) => {
      const { qty, unit } = parseTallyQuantity(inv['ACTUALQTY']);
      const alloc = asArray<Node>(inv['ACCOUNTINGALLOCATIONS.LIST'] as Node | Node[] | undefined)[0];
      return {
        stockItem: cleanTallyText(inv['STOCKITEMNAME']),
        qty,
        unit: unit ?? '',
        taxablePaise: Math.round(Math.abs(parseTallyAmount(inv['AMOUNT'])) * 100),
        salesLedger: cleanTallyText(alloc?.['LEDGERNAME']),
      };
    },
  );
  return {
    guid,
    date: cleanTallyText(voucher['DATE']),
    number: cleanTallyText(voucher['VOUCHERNUMBER']),
    party: cleanTallyText(voucher['PARTYLEDGERNAME']),
    narration: cleanTallyText(voucher['NARRATION']) || undefined,
    lines,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shiftDate(anchorIso: string, daysBack: number): string {
  const d = new Date(`${anchorIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysBack);
  return d.toISOString().slice(0, 10);
}

/**
 * DEMO sales: `count` sales vouchers spread over the last `days` days before the anchor (default: today,
 * so the demo always falls inside a fresh Tally pull). Items come from the demo catalog (no loose goods),
 * customers from the demo parties. Marked DEMO in the voucher number and narration.
 */
export function generateDemoSales(
  opts: { count?: number; days?: number; seed?: number; anchorIso?: string } = {},
): MockSalesVoucher[] {
  const count = opts.count ?? DEMO_SALES_COUNT;
  const days = opts.days ?? DEMO_SALES_DAYS;
  const rand = mulberry32(opts.seed ?? DEMO_SALES_SEED);
  const anchor = opts.anchorIso ?? new Date().toISOString().slice(0, 10);

  const items = MOCK_TALLY_ITEMS.filter((m) => !/\bLoose\b/i.test(m.tallyName));
  const weights = items.map((m) => (FREQUENT_KEYS.has(m.key) ? 5 : 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const customers = MOCK_TALLY_PARTIES.filter((p) => p.role === 'CUSTOMER');

  const pickItem = (): (typeof items)[number] => {
    let r = rand() * totalWeight;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i]!;
      if (r < 0) return items[i]!;
    }
    return items[items.length - 1]!;
  };

  const vouchers: MockSalesVoucher[] = [];
  for (let i = 1; i <= count; i++) {
    const isoDate = shiftDate(anchor, Math.floor(rand() * days));
    const party = customers[Math.floor(rand() * customers.length)]!;
    const lineCount = 1 + Math.floor(rand() * 4);
    const chosen = new Set<string>();
    const lines: MockSalesLine[] = [];
    while (lines.length < lineCount) {
      const item = pickItem();
      if (chosen.has(item.key)) continue;
      chosen.add(item.key);
      const bulk = item.baseUnit === 'Bag' || item.baseUnit === 'Ltr' || item.baseUnit === 'Carton';
      const qty = bulk ? 1 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 6);
      // Selling price per unit, tax-inclusive: MRP with a little day-to-day variation.
      const inclPaise = Math.round(item.mrp * 100 * (0.96 + rand() * 0.08));
      const grossPaise = inclPaise * qty;
      const taxablePaise = Math.round((grossPaise * 100) / (100 + item.gstSlab));
      lines.push({
        stockItem: item.tallyName,
        qty,
        unit: item.baseUnit,
        taxablePaise,
        salesLedger: salesLedgerName(item.gstSlab, 'REGULAR'),
      });
    }
    vouchers.push({
      guid: deterministicTallyGuid(`demo-sale:${i}`),
      date: isoDate.replace(/-/g, ''),
      number: `DEMO-S-${String(i).padStart(4, '0')}`,
      party: party.name,
      narration: 'DEMO sample sale',
      lines,
    });
  }
  return vouchers.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
}

function rupees(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}${(Math.abs(paise) / 100).toFixed(2)}`;
}

function renderVoucher(v: MockSalesVoucher): string {
  // GST per slab, split CGST/SGST (intra-state). Party is debited with the grand total so the voucher balances.
  const taxableBySlab = new Map<number, number>();
  for (const line of v.lines) {
    const slab = slabFromSalesLedger(line.salesLedger) ?? 0;
    taxableBySlab.set(slab, (taxableBySlab.get(slab) ?? 0) + line.taxablePaise);
  }
  const gstEntries: string[] = [];
  let totalTaxable = 0;
  let totalTax = 0;
  for (const [slab, taxable] of [...taxableBySlab.entries()].sort((a, b) => a[0] - b[0])) {
    totalTaxable += taxable;
    if (slab === 0) continue;
    const tax = Math.round((taxable * slab) / 100);
    const cgst = Math.floor(tax / 2);
    const sgst = tax - cgst;
    totalTax += tax;
    for (const [head, amount] of [['CGST', cgst], ['SGST', sgst]] as const) {
      gstEntries.push(
        '<LEDGERENTRIES.LIST>' +
          `<LEDGERNAME>${escapeXml(gstDutyLedgerName(head, slab / 2))}</LEDGERNAME>` +
          '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>No</ISPARTYLEDGER>' +
          `<AMOUNT>${rupees(amount)}</AMOUNT>` +
          '</LEDGERENTRIES.LIST>',
      );
    }
  }
  const inventory = v.lines.map((line) => {
    const qtyText = `${line.qty} ${line.unit}`;
    const rate = line.qty > 0 ? (line.taxablePaise / 100 / line.qty).toFixed(2) : '0.00';
    return (
      '<ALLINVENTORYENTRIES.LIST>' +
      `<STOCKITEMNAME>${escapeXml(line.stockItem)}</STOCKITEMNAME>` +
      '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
      `<RATE>${rate}/${escapeXml(line.unit)}</RATE>` +
      `<AMOUNT>${rupees(line.taxablePaise)}</AMOUNT>` +
      `<ACTUALQTY>${escapeXml(qtyText)}</ACTUALQTY>` +
      `<BILLEDQTY>${escapeXml(qtyText)}</BILLEDQTY>` +
      '<ACCOUNTINGALLOCATIONS.LIST>' +
      `<LEDGERNAME>${escapeXml(line.salesLedger)}</LEDGERNAME>` +
      '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
      `<AMOUNT>${rupees(line.taxablePaise)}</AMOUNT>` +
      '</ACCOUNTINGALLOCATIONS.LIST>' +
      '</ALLINVENTORYENTRIES.LIST>'
    );
  });
  const partyAmount = -(totalTaxable + totalTax);
  return (
    '<TALLYMESSAGE xmlns:UDF="TallyUDF">' +
    `<VOUCHER REMOTEID="${escapeXml(v.guid)}" VCHTYPE="Sales" ACTION="Create">` +
    `<DATE>${v.date}</DATE><GUID>${escapeXml(v.guid)}</GUID>` +
    `<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${escapeXml(v.number)}</VOUCHERNUMBER>` +
    `<PARTYLEDGERNAME>${escapeXml(v.party)}</PARTYLEDGERNAME>` +
    (v.narration ? `<NARRATION>${escapeXml(v.narration)}</NARRATION>` : '') +
    '<LEDGERENTRIES.LIST>' +
    `<LEDGERNAME>${escapeXml(v.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER>` +
    `<AMOUNT>${rupees(partyAmount)}</AMOUNT>` +
    '</LEDGERENTRIES.LIST>' +
    gstEntries.join('') +
    inventory.join('') +
    '</VOUCHER></TALLYMESSAGE>'
  );
}

/** "Voucher Register" export: the sales vouchers dated within [fromYmd, toYmd] (YYYYMMDD, inclusive). */
export function renderVoucherRegisterXml(vouchers: readonly MockSalesVoucher[], fromYmd: string, toYmd: string): string {
  const inRange = vouchers.filter((v) => v.date >= fromYmd && v.date <= toYmd);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>',
    '<BODY><DATA><COLLECTION>',
    ...inRange.map(renderVoucher),
    '</COLLECTION></DATA></BODY></ENVELOPE>',
  ].join('');
}
