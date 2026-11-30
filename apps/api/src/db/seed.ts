import type { GlobalPriceBenchmark, Party, StockItem } from '@kirana/shared';
import type { ShopRecord, UserRecord } from '../types.js';
import type { KiranRepository } from './repository.js';
import { TallyService } from '../services/tally.js';
import {
  MockTallyMasterSource,
  type TallyMasterSource,
} from '../services/tallyMasterSource.js';

export const DEMO_SHOP_ID = 'shop-demo-rajasthan';
export const DEMO_OWNER_PHONE = '+919829012345';

/**
 * Seeds a realistic Rajasthani Kirana shop (Udaipur, Rajasthan, stateCode `08`)
 * with common Hindi/Mewari aliases, loose rupee-billing goods, multi-pack Box/Pcs items,
 * B2B/B2C customers, and an inter-state supplier so local dev & mobile Expo Go testing
 * work out of the box with zero configuration.
 */
export async function seedDemoKiranaShop(repo: KiranRepository): Promise<ShopRecord> {
  const existing = await repo.getShop(DEMO_SHOP_ID);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();

  const shop: ShopRecord = {
    id: DEMO_SHOP_ID,
    name: 'Shree Ganesh Kirana & General Store',
    tallyCompanyName: 'Shree Ganesh Kirana Store',
    gstin: '08ABCDE1234F1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'INDIVIDUAL',
    // The demo shop is not in practice: its bills go to the outbox as PENDING.
    tallySendEnabled: true,
    phone: DEMO_OWNER_PHONE,
    address: 'Bapu Bazar, Udaipur, Rajasthan 313001',
    authorizedWhatsappPhones: [DEMO_OWNER_PHONE],
    createdAt: now,
    updatedAt: now,
  };
  await repo.createShop(shop);

  const owner: UserRecord = {
    id: 'user-demo-owner',
    phone: DEMO_OWNER_PHONE,
    name: 'Mahesh Agarwal',
    createdAt: now,
    updatedAt: now,
  };
  await repo.upsertUser(owner);
  await repo.upsertUserShop({
    userId: owner.id,
    shopId: shop.id,
    role: 'PRIMARY_COUNTER',
    createdAt: now,
  });

  const demoItems: StockItem[] = [
    {
      id: 'item-atta-10kg',
      shopId: shop.id,
      name: 'Aashirvaad Shudh Chakki Atta 10Kg',
      tallyName: 'Aashirvaad Atta 10Kg',
      hsnCode: '1101',
      gstSlab: 5,
      baseUnit: 'Bag',
      mrp: 450,
      sellingPrice: 420,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      barcode: '8901725121112',
      aliases: ['atta', 'aata', 'aashirvaad', '10kg atta', 'आटा'],
      openingStock: 40,
      openingRate: 375,
      priceStats: {
        shopAvgSellingPrice: 420,
        shopLastSellingPrice: 420,
        sampleCount: 18,
      },
    },
    {
      id: 'item-cheeni-loose',
      shopId: shop.id,
      name: 'Sugar (Loose Cheeni)',
      tallyName: 'Sugar Loose',
      hsnCode: '1701',
      gstSlab: 5,
      baseUnit: 'Kg',
      sellingPrice: 44,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: true,
      aliases: ['cheeni', 'chini', 'shakkar', 'sugar', 'चीनी', 'शक्कर'],
      openingStock: 120,
      openingRate: 39,
      priceStats: {
        shopAvgSellingPrice: 44,
        shopLastSellingPrice: 44,
        sampleCount: 65,
      },
    },
    {
      id: 'item-fortune-oil-1l',
      shopId: shop.id,
      name: 'Fortune Refined Soyabean Oil 1L',
      tallyName: 'Fortune Soyabean Oil 1L',
      hsnCode: '1507',
      gstSlab: 5,
      baseUnit: 'Ltr',
      mrp: 155,
      sellingPrice: 145,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      barcode: '8906007280115',
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 16,
          sellingPrice: 2240,
          mrp: 2480,
          barcode: '8906007280115-BOX',
          aliases: ['peti', 'carton', 'पेटी'],
        },
      ],
      aliases: ['forchun tel', 'fortune tel', 'fortune oil', 'tel', 'फॉर्च्यून तेल'],
      openingStock: 80,
      openingRate: 132,
      priceStats: {
        shopAvgSellingPrice: 145,
        shopLastSellingPrice: 145,
        sampleCount: 40,
      },
    },
    {
      id: 'item-lux-soap',
      shopId: shop.id,
      name: 'Lux International Soap 100g',
      tallyName: 'Lux Soap 100g',
      hsnCode: '3401',
      gstSlab: 5,
      baseUnit: 'Pcs',
      mrp: 22,
      sellingPrice: 20,
      isTaxInclusive: true,
      isQuickItem: false,
      isLooseItem: false,
      barcode: '8901030890123',
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 220,
          mrp: 264,
          barcode: '8901030890123-BOX',
          aliases: ['dabba', 'peti', 'darjan', 'डब्बा'],
        },
      ],
      aliases: ['lux sabun', 'lux', 'sabun', 'लक्स साबुन'],
      openingStock: 144,
      openingRate: 16.5,
      priceStats: {
        shopAvgSellingPrice: 20,
        shopLastSellingPrice: 20,
        sampleCount: 52,
      },
    },
    {
      id: 'item-maggi-70g',
      shopId: shop.id,
      name: 'Maggi 2-Minute Noodles 70g',
      tallyName: 'Maggi Noodles 70g',
      hsnCode: '1902',
      gstSlab: 5,
      baseUnit: 'Pkt',
      mrp: 14,
      sellingPrice: 14,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      barcode: '8901058851434',
      alternateUnits: [
        {
          unit: 'Box',
          tallyUnitName: 'Box',
          conversionFactor: 12,
          sellingPrice: 160,
          mrp: 168,
          aliases: ['peti', 'dabba'],
        },
      ],
      aliases: ['magi', 'maggi', 'noodles', 'मैगी'],
      openingStock: 96,
      openingRate: 11.8,
      priceStats: {
        shopAvgSellingPrice: 14,
        shopLastSellingPrice: 14,
        sampleCount: 70,
      },
    },
    {
      id: 'item-tata-salt-1kg',
      shopId: shop.id,
      name: 'Tata Iodized Salt 1Kg',
      tallyName: 'Tata Salt 1Kg',
      hsnCode: '2501',
      gstSlab: 0,
      baseUnit: 'Pkt',
      mrp: 28,
      sellingPrice: 28,
      isTaxInclusive: true,
      isQuickItem: true,
      isLooseItem: false,
      barcode: '8904043901015',
      aliases: ['namak', 'tata namak', 'salt', 'नमक'],
      openingStock: 60,
      openingRate: 23,
    },
    {
      id: 'item-saras-ghee-500ml',
      shopId: shop.id,
      name: 'Saras Desi Ghee 500ml',
      tallyName: 'Saras Desi Ghee 500ml',
      hsnCode: '0405',
      gstSlab: 5,
      baseUnit: 'Pkt',
      mrp: 405,
      sellingPrice: 390,
      isTaxInclusive: true,
      isQuickItem: false,
      isLooseItem: false,
      aliases: ['ghee', 'saras ghee', 'desi ghee', 'item a', 'घी'],
      openingStock: 35,
      openingRate: 355,
      priceStats: {
        shopAvgSellingPrice: 390,
        shopLastSellingPrice: 390,
        sampleCount: 25,
      },
    },
  ];

  for (const item of demoItems) {
    await repo.upsertStockItem(item);
  }

  const demoParties: Party[] = [
    {
      id: 'party-ramesh-sharma',
      shopId: shop.id,
      name: 'Ramesh Sharma',
      tallyName: 'Ramesh Sharma',
      role: 'CUSTOMER',
      phone: '+919829055501',
      gstin: '08AABCR1234C1Z2',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['ramesh ji', 'ramesh bhaiya', 'रमेश शर्मा'],
      openingBalance: 1250,
    },
    {
      id: 'party-suresh-sharma',
      shopId: shop.id,
      name: 'Suresh Sharma',
      tallyName: 'Suresh Sharma Kirana',
      role: 'CUSTOMER',
      phone: '+919829055502',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['suresh ji', 'suresh kirana', 'सुरेश शर्मा'],
      openingBalance: 640,
    },
    {
      id: 'party-maheshwari-traders',
      shopId: shop.id,
      name: 'Maheshwari Wholesale Traders',
      tallyName: 'Maheshwari Wholesale Traders',
      role: 'SUPPLIER',
      phone: '+919825011122',
      gstin: '24AABCM5678D1Z8',
      stateCode: '24',
      stateName: 'Gujarat',
      aliases: ['maheshwari', 'ahmedabad dealer'],
      openingBalance: -8500,
    },
  ];

  for (const party of demoParties) {
    await repo.upsertParty(party);
  }

  const demoBenchmarks: GlobalPriceBenchmark[] = [
    {
      id: 'bench-lux-soap-pcs',
      barcode: '8901030890123',
      canonicalKey: 'lks sbn 100g',
      hsnCode: '3401',
      unit: 'Pcs',
      avgSellingPrice: 20,
      minPrice: 18,
      maxPrice: 22,
      shopCount: 12,
      sampleCount: 140,
      updatedAt: now,
    },
    {
      id: 'bench-saras-ghee-pkt',
      canonicalKey: 'srs ds g 500ml',
      hsnCode: '0405',
      unit: 'Pkt',
      avgSellingPrice: 390,
      minPrice: 375,
      maxPrice: 405,
      shopCount: 8,
      sampleCount: 92,
      updatedAt: now,
    },
  ];

  for (const bench of demoBenchmarks) {
    await repo.upsertGlobalPriceBenchmark(bench);
  }

  await importTallyMasters(repo, shop, new MockTallyMasterSource());

  return shop;
}

/**
 * Pulls the shop's Tally masters through the real XML importer. The demo uses a mock export;
 * the Phase 2 connector passes a live TallyPrime source instead.
 */
export async function importTallyMasters(
  repo: KiranRepository,
  shop: ShopRecord,
  source: TallyMasterSource,
): Promise<void> {
  const xml = await source.fetchMastersXml(shop);
  await new TallyService(repo).importMastersXml(shop.id, xml);

  // Tally has no "sold loose by rupee amount" flag; Kiran infers it from the name.
  for (const item of await repo.listStockItems(shop.id)) {
    if (!item.isLooseItem && /\bloose\b/i.test(item.name) && /^(kg|ltr)$/i.test(item.baseUnit)) {
      await repo.upsertStockItem({ ...item, isLooseItem: true });
    }
  }
}
