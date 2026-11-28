import {
  getIndianFinancialYear,
  reconcileKachaBillLines,
  type Shop,
} from '@kirana/shared';
import type {
  AppPersistedSnapshot,
  MobileDraft,
  PartyWithLive,
  StockItemWithLive,
} from '../types';

export const DEMO_SHOP_ID = 'shop_demo_rj_01';

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createDemoShop(): Shop {
  return {
    id: DEMO_SHOP_ID,
    name: 'Shree Balaji Kirana Store',
    tallyCompanyName: 'Shree Balaji Kirana Store FY26-27',
    gstin: '08AABCS1429B1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'DAILY_SUMMARY',
    phone: '9829012345',
    address: 'Johari Bazar Road, Jaipur, Rajasthan 302003',
  };
}

export function createDemoItems(): StockItemWithLive[] {
  return [
    {
      id: 'item_cheeni',
      shopId: DEMO_SHOP_ID,
      name: 'Loose Sugar (Cheeni)',
      tallyName: 'Loose Sugar',
      hsnCode: '1701',
      gstSlab: 5,
      baseUnit: 'Kg',
      mrp: 48,
      sellingPrice: 44,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: true,
      aliases: ['cheeni', 'chini', 'shakkar', 'sugar', 'चीनी', 'शक्कर'],
      openingStock: 120,
      liveStock: 120,
      openingRate: 39,
    },
    {
      id: 'item_atta',
      shopId: DEMO_SHOP_ID,
      name: 'Aashirvaad Atta 10Kg',
      tallyName: 'Aashirvaad Shudh Chakki Atta 10Kg',
      barcode: '8901725111106',
      hsnCode: '1101',
      gstSlab: 5,
      baseUnit: 'Bag',
      mrp: 455,
      sellingPrice: 430,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      aliases: ['atta', 'aata', 'aashirvad', '10kg atta', 'आटा'],
      openingStock: 40,
      liveStock: 40,
      openingRate: 395,
    },
    {
      id: 'item_fortune_oil',
      shopId: DEMO_SHOP_ID,
      name: 'Fortune Soyabean Oil 1L',
      tallyName: 'Fortune Soyabean Oil 1 Ltr',
      barcode: '8906007280111',
      hsnCode: '1507',
      gstSlab: 5,
      baseUnit: 'Pkt',
      mrp: 155,
      sellingPrice: 145,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 10,
          sellingPrice: 1400,
          mrp: 1550,
          barcode: '8906007280197',
          aliases: ['peti', 'carton', 'dabba', 'पेटी'],
        },
      ],
      aliases: ['forchun tel', 'fortune tel', 'soyabin tel', 'tel', 'फॉर्च्यून तेल'],
      openingStock: 65,
      liveStock: 65,
      openingRate: 132,
    },
    {
      id: 'item_lux_soap',
      shopId: DEMO_SHOP_ID,
      name: 'Lux Soap 100g',
      tallyName: 'Lux International Soap 100g',
      barcode: '8901030800120',
      hsnCode: '3401',
      gstSlab: 18,
      baseUnit: 'Pcs',
      mrp: 22,
      sellingPrice: 20,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 220,
          mrp: 264,
          barcode: '8901030800129',
          aliases: ['dabba', 'peti', 'darjan', 'डब्बा'],
        },
      ],
      aliases: ['lux', 'lux sabun', 'laks', 'sabun', 'लक्स साबुन'],
      openingStock: 144,
      liveStock: 144,
      openingRate: 16.5,
    },
    {
      id: 'item_maggi',
      shopId: DEMO_SHOP_ID,
      name: 'Maggi Masala 70g',
      tallyName: 'Nestle Maggi Masala 70g',
      barcode: '8901058851458',
      hsnCode: '1902',
      gstSlab: 12,
      baseUnit: 'Pkt',
      mrp: 15,
      sellingPrice: 14,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 160,
          mrp: 180,
          barcode: '8901058851496',
          aliases: ['pack', 'carton', 'peti'],
        },
      ],
      aliases: ['maggi', 'megi', 'magi', 'मैगी'],
      openingStock: 96,
      liveStock: 96,
      openingRate: 11.8,
    },
    {
      id: 'item_moong_dal',
      shopId: DEMO_SHOP_ID,
      name: 'Loose Moong Dal',
      tallyName: 'Moong Dal Loose',
      hsnCode: '0713',
      gstSlab: 0,
      baseUnit: 'Kg',
      sellingPrice: 110,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: true,
      aliases: ['moong', 'mung dal', 'dal', 'मूंग दाल'],
      openingStock: 55,
      liveStock: 55,
      openingRate: 96,
    },
    {
      id: 'item_tata_salt',
      shopId: DEMO_SHOP_ID,
      name: 'Tata Salt 1Kg',
      tallyName: 'Tata Iodized Salt 1Kg',
      barcode: '8904043901015',
      hsnCode: '2501',
      gstSlab: 0,
      baseUnit: 'Pkt',
      mrp: 28,
      sellingPrice: 28,
      isTaxInclusive: true,
      isQuickItem: false,
      isLooseItem: false,
      aliases: ['namak', 'tata namak', 'salt', 'नमक'],
      openingStock: 80,
      liveStock: 80,
      openingRate: 24,
    },
    {
      id: 'item_parleg',
      shopId: DEMO_SHOP_ID,
      name: 'Parle-G Gold 100g',
      tallyName: 'Parle-G Gold Biscuit 100g',
      barcode: '8901719110016',
      hsnCode: '1905',
      gstSlab: 18,
      baseUnit: 'Pkt',
      mrp: 10,
      sellingPrice: 10,
      isTaxInclusive: true,
      isQuickItem: false,
      isLooseItem: false,
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 24,
          sellingPrice: 225,
          mrp: 240,
          aliases: ['peti', 'dabba'],
        },
      ],
      aliases: ['parle', 'parle g', 'biskut', 'पारले जी'],
      openingStock: 120,
      liveStock: 120,
      openingRate: 8.5,
    },
  ];
}

export function createDemoParties(): PartyWithLive[] {
  return [
    {
      id: 'party_ramesh',
      shopId: DEMO_SHOP_ID,
      name: 'Ramesh Sharma',
      tallyName: 'Ramesh Sharma Traders',
      role: 'CUSTOMER',
      phone: '9829011111',
      gstin: '08AAJPR2211C1Z2',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['ramesh bhaiya', 'ramesh ji', 'रमेश शर्मा'],
      openingBalance: 1450,
      liveBalance: 1450,
    },
    {
      id: 'party_suresh_sharma',
      shopId: DEMO_SHOP_ID,
      name: 'Suresh Sharma',
      tallyName: 'Suresh Sharma (Retail)',
      role: 'CUSTOMER',
      phone: '9829022222',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['suresh ji', 'सुरेश शर्मा'],
      openingBalance: 620,
      liveBalance: 620,
    },
    {
      id: 'party_suresh_kirana',
      shopId: DEMO_SHOP_ID,
      name: 'Suresh Kirana',
      tallyName: 'Suresh Kirana & General Store',
      role: 'BOTH',
      phone: '9829033333',
      gstin: '08AABCS8821K1Z9',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['suresh dukaan', 'suresh store', 'सुरेश किराना'],
      openingBalance: 3200,
      liveBalance: 3200,
    },
    {
      id: 'party_ganesh_wholesale',
      shopId: DEMO_SHOP_ID,
      name: 'Shree Ganesh Wholesale',
      tallyName: 'Shree Ganesh Wholesale Distributors',
      role: 'SUPPLIER',
      phone: '9829044444',
      gstin: '24AABCG5544M1Z1',
      stateCode: '24',
      stateName: 'Gujarat',
      aliases: ['ganesh traders', 'gujarat supplier', 'गणेश होलसेल'],
      openingBalance: -18500,
      liveBalance: -18500,
    },
  ];
}

export function createSampleKachaDraft(items: StockItemWithLive[]): MobileDraft {
  const now = new Date().toISOString();
  const today = getTodayIsoDate();

  const kachaBillResult = reconcileKachaBillLines(
    [
      { rawText: 'forchun tel 290', itemText: 'forchun tel', amount: 290 },
      { rawText: '220', amount: 220 },
      { rawText: 'cheeni 50', itemText: 'cheeni', amount: 50 },
    ],
    items,
  );

  const resolvedLines = kachaBillResult.lines
    .filter((l) => l.status === 'AUTO_RESOLVED' && l.matchedItemId)
    .map((l) => {
      const item = items.find((i) => i.id === l.matchedItemId)!;
      return {
        itemId: item.id,
        itemName: item.name,
        tallyItemName: item.tallyName,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        qty: l.qty ?? 1,
        unit: l.unit ?? item.baseUnit,
        conversionFactor: l.conversionFactor ?? 1,
        baseUnit: item.baseUnit,
        baseQty: l.baseQty ?? l.qty ?? 1,
        rate: l.effectiveRate ?? item.sellingPrice,
        isTaxInclusive: item.isTaxInclusive,
        gstSlab: item.gstSlab,
        ...(item.isLooseItem ? { overrideLineTotal: l.amount } : {}),
      };
    });

  return {
    id: `draft_kacha_${Date.now().toString(36)}`,
    shopId: DEMO_SHOP_ID,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: today,
    partyName: 'Walk-in Cash Customer',
    paymentMode: 'CASH',
    lines: resolvedLines,
    rawInputText: 'forchun tel 290\n220\ncheeni 50',
    narration: 'Kacha Parchi photo upload',
    status: kachaBillResult.isGstReady ? 'READY' : 'PENDING_CLARIFICATION',
    createdAt: now,
    updatedAt: now,
    kachaBillResult,
    sourceLabel: 'KACHA_PHOTO',
  };
}

export function createDemoDrafts(items: StockItemWithLive[]): MobileDraft[] {
  const now = new Date().toISOString();
  const today = getTodayIsoDate();
  const fortune = items.find((i) => i.id === 'item_fortune_oil')!;
  const lux = items.find((i) => i.id === 'item_lux_soap')!;

  const whatsappDraft: MobileDraft = {
    id: 'draft_wa_demo_01',
    shopId: DEMO_SHOP_ID,
    channel: 'WHATSAPP_BOT',
    voucherType: 'SALES',
    invoiceDate: today,
    partyName: 'Sharma ji (Clarify)',
    paymentMode: 'CREDIT',
    lines: [
      {
        itemId: fortune.id,
        itemName: fortune.name,
        tallyItemName: fortune.tallyName,
        hsnCode: fortune.hsnCode,
        qty: 2,
        unit: fortune.baseUnit,
        conversionFactor: 1,
        baseUnit: fortune.baseUnit,
        baseQty: 2,
        rate: fortune.sellingPrice,
        isTaxInclusive: fortune.isTaxInclusive,
        gstSlab: fortune.gstSlab,
      },
      {
        itemId: lux.id,
        itemName: lux.name,
        tallyItemName: lux.tallyName,
        hsnCode: lux.hsnCode,
        qty: 1,
        unit: 'Box',
        conversionFactor: 12,
        baseUnit: lux.baseUnit,
        baseQty: 12,
        rate: 220,
        isTaxInclusive: lux.isTaxInclusive,
        gstSlab: lux.gstSlab,
      },
    ],
    rawInputText: 'Sharma ji ke udhaar mein 2 forchun tel aur 1 box lux sabun',
    narration: 'WhatsApp voice note from shop owner',
    status: 'PENDING_CLARIFICATION',
    createdAt: now,
    updatedAt: now,
    partyClarificationQuery: 'Sharma ji',
    partyCandidateIds: ['party_ramesh', 'party_suresh_sharma'],
    sourceLabel: 'WHATSAPP_AUDIO',
  };

  const kachaDraft = createSampleKachaDraft(items);
  kachaDraft.id = 'draft_kacha_demo_01';

  return [whatsappDraft, kachaDraft];
}

export function createDemoSnapshot(
  role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER',
): AppPersistedSnapshot {
  const shop = createDemoShop();
  const items = createDemoItems();
  const parties = createDemoParties();
  const drafts = createDemoDrafts(items);
  const fy = getIndianFinancialYear(getTodayIsoDate());

  return {
    session: {
      token: 'demo_offline_jwt_token',
      userId: 'user_demo_owner',
      phone: shop.phone,
      deviceId: `dev_demo_${role.toLowerCase()}`,
      role,
      shopId: shop.id,
      isDemoMode: true,
      apiBaseUrl: 'http://localhost:3000',
    },
    language: 'hi',
    shop,
    items,
    parties,
    drafts,
    invoices: [],
    receipts: [],
    pendingInvoices: [],
    pendingReceipts: [],
    pendingAiQueue: [],
    counterSequence: {
      financialYear: fy,
      lastSequence: 0,
    },
    tallyOutbox: [],
  };
}
