import { escapeXml, exportMastersToTallyXml } from '@kirana/tally-xml';
import type { GstSlab, Party, Shop, StockItem } from '@kirana/shared';

/**
 * Where a shop's Tally masters (stock items + ledgers) come from.
 *
 * Phase 1 uses `MockTallyMasterSource`: a realistic kirana catalog rendered as a Tally
 * "All Masters" XML export. Phase 2 swaps in a connector that asks TallyPrime on
 * `localhost:9000` for the same export. Either way the XML goes through the real
 * `TallyService.importMastersXml`, so nothing downstream changes when the mock is replaced.
 */
export interface TallyMasterSource {
  readonly kind: 'MOCK' | 'TALLYPRIME_HTTP';
  fetchMastersXml(shop: Shop): Promise<string>;
}

interface MockTallyItem {
  key: string;
  tallyName: string;
  /** Extra names an accountant typed into Tally (NAME.LIST). Shop-specific aliases are learned later. */
  aliases: string[];
  baseUnit: string;
  hsnCode: string;
  gstSlab: GstSlab;
  mrp: number;
  openingStock: number;
  openingRate: number;
}

/** Common Rajasthan kirana stock as it typically appears in a shop's Tally company. */
export const MOCK_TALLY_ITEMS: readonly MockTallyItem[] = [
  { key: 'parle-g', tallyName: 'Parle-G Biscuit 100g', aliases: ['parle g', 'parle', 'पारले'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 18, mrp: 10, openingStock: 120, openingRate: 8.5 },
  { key: 'good-day', tallyName: 'Britannia Good Day 100g', aliases: ['good day'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 18, mrp: 30, openingStock: 48, openingRate: 25 },
  { key: 'bhujia', tallyName: 'Haldiram Bikaneri Bhujia 200g', aliases: ['bhujia', 'भुजिया'], baseUnit: 'Pkt', hsnCode: '2106', gstSlab: 12, mrp: 55, openingStock: 40, openingRate: 46 },
  { key: 'toor-dal', tallyName: 'Toor Dal Loose', aliases: ['toor dal', 'arhar dal', 'तुअर दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 150, openingStock: 80, openingRate: 128 },
  { key: 'moong-dal', tallyName: 'Moong Dal Loose', aliases: ['moong dal', 'मूंग दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 125, openingStock: 60, openingRate: 105 },
  { key: 'chana-dal', tallyName: 'Chana Dal Loose', aliases: ['chana dal', 'चना दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 95, openingStock: 70, openingRate: 80 },
  { key: 'chawal', tallyName: 'Basmati Rice Loose', aliases: ['chawal', 'basmati', 'चावल'], baseUnit: 'Kg', hsnCode: '1006', gstSlab: 0, mrp: 110, openingStock: 150, openingRate: 92 },
  { key: 'besan', tallyName: 'Rajdhani Besan 500g', aliases: ['besan', 'बेसन'], baseUnit: 'Pkt', hsnCode: '1106', gstSlab: 5, mrp: 65, openingStock: 36, openingRate: 55 },
  { key: 'sooji', tallyName: 'Sooji 500g', aliases: ['sooji', 'suji', 'rava', 'सूजी'], baseUnit: 'Pkt', hsnCode: '1103', gstSlab: 5, mrp: 30, openingStock: 30, openingRate: 24 },
  { key: 'mustard-oil', tallyName: 'Engine Kachi Ghani Mustard Oil 1L', aliases: ['sarson tel', 'kachi ghani', 'सरसों तेल'], baseUnit: 'Ltr', hsnCode: '1514', gstSlab: 5, mrp: 180, openingStock: 45, openingRate: 158 },
  { key: 'amul-butter', tallyName: 'Amul Butter 100g', aliases: ['butter', 'makhan', 'मक्खन'], baseUnit: 'Pcs', hsnCode: '0405', gstSlab: 12, mrp: 58, openingStock: 24, openingRate: 52 },
  { key: 'milk', tallyName: 'Saras Gold Milk 500ml', aliases: ['doodh', 'milk', 'दूध'], baseUnit: 'Pkt', hsnCode: '0401', gstSlab: 0, mrp: 34, openingStock: 60, openingRate: 31 },
  { key: 'tata-tea', tallyName: 'Tata Tea Premium 250g', aliases: ['chai patti', 'tata chai', 'चाय पत्ती'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 145, openingStock: 30, openingRate: 128 },
  { key: 'red-label', tallyName: 'Brooke Bond Red Label 250g', aliases: ['red label'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 150, openingStock: 20, openingRate: 132 },
  { key: 'nescafe', tallyName: 'Nescafe Classic 50g', aliases: ['coffee', 'nescafe', 'कॉफी'], baseUnit: 'Pcs', hsnCode: '2101', gstSlab: 18, mrp: 190, openingStock: 12, openingRate: 165 },
  { key: 'surf', tallyName: 'Surf Excel Easy Wash 1Kg', aliases: ['surf', 'surf excel', 'सर्फ'], baseUnit: 'Pkt', hsnCode: '3402', gstSlab: 18, mrp: 140, openingStock: 25, openingRate: 121 },
  { key: 'vim', tallyName: 'Vim Dishwash Bar 200g', aliases: ['vim', 'vim bar'], baseUnit: 'Pcs', hsnCode: '3402', gstSlab: 18, mrp: 20, openingStock: 60, openingRate: 16.5 },
  { key: 'colgate', tallyName: 'Colgate Strong Teeth 100g', aliases: ['colgate', 'manjan', 'toothpaste'], baseUnit: 'Pcs', hsnCode: '3306', gstSlab: 18, mrp: 60, openingStock: 36, openingRate: 51 },
  { key: 'clinic-plus', tallyName: 'Clinic Plus Shampoo Sachet', aliases: ['shampoo', 'clinic plus', 'शैम्पू'], baseUnit: 'Pcs', hsnCode: '3305', gstSlab: 18, mrp: 2, openingStock: 200, openingRate: 1.6 },
  { key: 'dettol', tallyName: 'Dettol Original Soap 75g', aliases: ['dettol'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 18, mrp: 40, openingStock: 30, openingRate: 34 },
  { key: 'haldi', tallyName: 'Everest Haldi Powder 100g', aliases: ['haldi', 'हल्दी'], baseUnit: 'Pkt', hsnCode: '0910', gstSlab: 5, mrp: 35, openingStock: 40, openingRate: 29 },
  { key: 'mirchi', tallyName: 'MDH Deggi Mirch 100g', aliases: ['lal mirch', 'mirchi', 'लाल मिर्च'], baseUnit: 'Pkt', hsnCode: '0904', gstSlab: 5, mrp: 45, openingStock: 40, openingRate: 38 },
  { key: 'dhaniya', tallyName: 'Everest Dhaniya Powder 100g', aliases: ['dhaniya', 'धनिया'], baseUnit: 'Pkt', hsnCode: '0909', gstSlab: 5, mrp: 30, openingStock: 40, openingRate: 25 },
  { key: 'jeera', tallyName: 'Jeera Loose', aliases: ['jeera', 'जीरा'], baseUnit: 'Kg', hsnCode: '0909', gstSlab: 5, mrp: 520, openingStock: 10, openingRate: 450 },
  { key: 'agarbatti', tallyName: 'Cycle Agarbatti 3-in-1', aliases: ['agarbatti', 'अगरबत्ती'], baseUnit: 'Pkt', hsnCode: '3307', gstSlab: 5, mrp: 50, openingStock: 30, openingRate: 41 },
  { key: 'machis', tallyName: 'Ship Matchbox', aliases: ['machis', 'maachis', 'माचिस'], baseUnit: 'Pcs', hsnCode: '3605', gstSlab: 12, mrp: 2, openingStock: 300, openingRate: 1.5 },
  { key: 'anda', tallyName: 'Eggs (Anda)', aliases: ['anda', 'ande', 'egg', 'अंडा'], baseUnit: 'Pcs', hsnCode: '0407', gstSlab: 0, mrp: 7, openingStock: 180, openingRate: 5.8 },
  { key: 'bread', tallyName: 'Britannia Bread 400g', aliases: ['bread', 'double roti', 'ब्रेड'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 0, mrp: 45, openingStock: 15, openingRate: 39 },
  { key: 'lizol', tallyName: 'Lizol Floor Cleaner 500ml', aliases: ['lizol', 'phenyl', 'pocha'], baseUnit: 'Pcs', hsnCode: '3808', gstSlab: 18, mrp: 110, openingStock: 18, openingRate: 94 },
  { key: 'good-knight', tallyName: 'Good Knight Gold Flash Refill', aliases: ['good knight', 'machhar', 'मच्छर'], baseUnit: 'Pcs', hsnCode: '3808', gstSlab: 18, mrp: 85, openingStock: 20, openingRate: 72 },
];

export const MOCK_TALLY_PARTIES = [
  { key: 'gupta-provision', name: 'Gupta Provision Store', role: 'CUSTOMER' as const, stateCode: '08', stateName: 'Rajasthan', openingBalance: 3200 },
  { key: 'rajasthan-dal-mill', name: 'Rajasthan Dal Mill', role: 'SUPPLIER' as const, stateCode: '08', stateName: 'Rajasthan', gstin: '08AAACR7788K1Z3', openingBalance: -12500 },
];

function toStockItem(shop: Shop, m: MockTallyItem): StockItem {
  return {
    id: `mock-tally-${m.key}`,
    shopId: shop.id,
    name: m.tallyName,
    tallyName: m.tallyName,
    hsnCode: m.hsnCode,
    gstSlab: m.gstSlab,
    baseUnit: m.baseUnit,
    mrp: m.mrp,
    sellingPrice: m.mrp,
    isTaxInclusive: true,
    isQuickItem: false,
    aliases: m.aliases,
    openingStock: m.openingStock,
    openingRate: m.openingRate,
  };
}

function toParty(shop: Shop, p: (typeof MOCK_TALLY_PARTIES)[number]): Party {
  return {
    id: `mock-tally-${p.key}`,
    shopId: shop.id,
    name: p.name,
    tallyName: p.name,
    role: p.role,
    stateCode: p.stateCode,
    stateName: p.stateName,
    ...('gstin' in p && p.gstin ? { gstin: p.gstin } : {}),
    aliases: [],
    openingBalance: p.openingBalance,
  };
}

/** Adds Tally's own alias list (LANGUAGENAME.LIST) to each exported STOCKITEM. */
function injectTallyAliases(xml: string, items: readonly MockTallyItem[]): string {
  let out = xml;
  for (const m of items) {
    const open = `<STOCKITEM NAME="${escapeXml(m.tallyName)}" ACTION="Create">`;
    const names = [m.tallyName, ...m.aliases]
      .map((n) => `<NAME>${escapeXml(n)}</NAME>`)
      .join('');
    out = out.replace(
      open,
      `${open}\n            <LANGUAGENAME.LIST><NAME.LIST TYPE="String">${names}</NAME.LIST><LANGUAGEID> 1033</LANGUAGEID></LANGUAGENAME.LIST>`,
    );
  }
  return out;
}

export class MockTallyMasterSource implements TallyMasterSource {
  readonly kind = 'MOCK' as const;

  async fetchMastersXml(shop: Shop): Promise<string> {
    const xml = exportMastersToTallyXml({
      shop,
      items: MOCK_TALLY_ITEMS.map((m) => toStockItem(shop, m)),
      parties: MOCK_TALLY_PARTIES.map((p) => toParty(shop, p)),
      includeStandardLedgers: false,
    });
    return injectTallyAliases(xml, MOCK_TALLY_ITEMS);
  }
}
