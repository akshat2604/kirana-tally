import { describe, expect, it } from 'vitest';
import {
  matchCatalogItem,
  matchParty,
  mergeParties,
  mergeStockItems,
  phoneticSkeleton,
} from '../src/matching.js';
import type { Party, StockItem } from '../src/schemas.js';

const sampleItems: StockItem[] = [
  {
    id: 'item_oil',
    shopId: 'shop_1',
    name: 'Fortune Refined Soyabean Oil 1L',
    tallyName: 'Fortune Oil 1L',
    sku: 'OIL-FORT-1L',
    barcode: '8901234567890',
    hsnCode: '1507',
    gstSlab: 5,
    baseUnit: 'Ltr',
    sellingPrice: 145,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['fortune tel', 'soya oil'],
    openingStock: 50,
  },
  {
    id: 'item_mustard',
    shopId: 'shop_1',
    name: 'Kachi Ghani Mustard Oil 1L',
    tallyName: 'Mustard Oil 1L',
    hsnCode: '1514',
    gstSlab: 5,
    baseUnit: 'Ltr',
    sellingPrice: 165,
    isTaxInclusive: true,
    isQuickItem: false,
    aliases: ['sarson ka tel'],
    openingStock: 30,
  },
  {
    id: 'item_surf_1kg',
    shopId: 'shop_1',
    name: 'Surf Excel Easy Wash 1kg',
    tallyName: 'Surf Excel 1Kg',
    hsnCode: '3402',
    gstSlab: 18,
    baseUnit: 'Pkt',
    sellingPrice: 140,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['surf excel', 'saraf'],
    openingStock: 25,
  },
  {
    id: 'item_cheeni',
    shopId: 'shop_1',
    name: 'Loose Sugar',
    tallyName: 'Sugar Loose',
    hsnCode: '1701',
    gstSlab: 5,
    baseUnit: 'Kg',
    sellingPrice: 44,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['cheeni', 'shakkar'],
    openingStock: 100,
  },
  {
    id: 'item_atta',
    shopId: 'shop_1',
    name: 'Aashirvaad Chakki Atta 10kg',
    tallyName: 'Aashirvaad Atta 10Kg',
    hsnCode: '1101',
    gstSlab: 0,
    baseUnit: 'Bag',
    sellingPrice: 420,
    isTaxInclusive: true,
    isQuickItem: true,
    aliases: ['aata', 'ashirwad atta'],
    openingStock: 20,
  },
];

const sampleParties: Party[] = [
  {
    id: 'p_ramesh',
    shopId: 'shop_1',
    name: 'Ramesh Sharma',
    tallyName: 'Ramesh Sharma',
    role: 'CUSTOMER',
    phone: '+91 98290 11111',
    gstin: '08AABCS1429B1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    aliases: ['ramesh ji', 'sharma kirana'],
    openingBalance: 1500,
  },
  {
    id: 'p_suresh',
    shopId: 'shop_1',
    name: 'Suresh Sharma',
    tallyName: 'Suresh Sharma',
    role: 'CUSTOMER',
    phone: '+91 98290 22222',
    aliases: ['suresh ji'],
    openingBalance: 600,
  },
  {
    id: 'p_mohan',
    shopId: 'shop_1',
    name: 'Mohan Lal Verma',
    tallyName: 'Mohan Lal Verma',
    role: 'SUPPLIER',
    phone: '9829033333',
    aliases: ['mohan seth', 'verma traders'],
    openingBalance: -12000,
  },
];

describe('phoneticSkeleton', () => {
  it('unifies Indian aspiration, consonant shifts, vowels, and repeated letters', () => {
    expect(phoneticSkeleton('bharat')).toBe(phoneticSkeleton('barat'));
    expect(phoneticSkeleton('khana')).toBe(phoneticSkeleton('kana'));
    expect(phoneticSkeleton('phool')).toBe(phoneticSkeleton('ful'));
    expect(phoneticSkeleton('thali')).toBe(phoneticSkeleton('tali'));
    expect(phoneticSkeleton('dhan')).toBe(phoneticSkeleton('dan'));
    expect(phoneticSkeleton('ghee')).toBe(phoneticSkeleton('gi'));
    expect(phoneticSkeleton('chhota')).toBe(phoneticSkeleton('chota'));
    expect(phoneticSkeleton('sharma')).toBe(phoneticSkeleton('shrma'));
    expect(phoneticSkeleton('vikas')).toBe(phoneticSkeleton('wikas'));
    expect(phoneticSkeleton('sabzi')).toBe(phoneticSkeleton('sabji'));
    expect(phoneticSkeleton('maggi')).toBe(phoneticSkeleton('magi'));
    expect(phoneticSkeleton('forchun')).toBe(phoneticSkeleton('fortune'));
    expect(phoneticSkeleton('saraf excel')).toBe(phoneticSkeleton('Surf Excel'));
  });

  it('maps Hinglish/Hindi kirana synonyms and Devanagari script to matching skeletons', () => {
    expect(phoneticSkeleton('tel')).toBe(phoneticSkeleton('oil'));
    expect(phoneticSkeleton('cheeni')).toBe(phoneticSkeleton('sugar'));
    expect(phoneticSkeleton('chini')).toBe(phoneticSkeleton('sugar'));
    expect(phoneticSkeleton('aata')).toBe(phoneticSkeleton('flour'));
    expect(phoneticSkeleton('namak')).toBe(phoneticSkeleton('salt'));
    expect(phoneticSkeleton('chawal')).toBe(phoneticSkeleton('rice'));
    expect(phoneticSkeleton('dal')).toBe(phoneticSkeleton('daal'));
    expect(phoneticSkeleton('sabun')).toBe(phoneticSkeleton('soap'));
    expect(phoneticSkeleton('chai')).toBe(phoneticSkeleton('tea'));
    expect(phoneticSkeleton('doodh')).toBe(phoneticSkeleton('milk'));

    // Devanagari transliteration including candra vowels/matras (ऑ/ॉ/ऍ/ॅ/ॲ) and nukta
    expect(phoneticSkeleton('चीनी')).toBe(phoneticSkeleton('sugar'));
    expect(phoneticSkeleton('तेल')).toBe(phoneticSkeleton('oil'));
    expect(phoneticSkeleton('आटा')).toBe(phoneticSkeleton('atta'));
    expect(phoneticSkeleton('शर्मा')).toBe(phoneticSkeleton('Sharma'));
    expect(phoneticSkeleton('ऑयल')).toBe(phoneticSkeleton('oil'));
    expect(phoneticSkeleton('फॉर्च्यून')).toBe(phoneticSkeleton('Fortune'));
    expect(phoneticSkeleton('फ़ॉर्च्यून ऑयल')).toBe(phoneticSkeleton('Fortune Oil'));
    expect(phoneticSkeleton('कॉलगेट')).toBe(phoneticSkeleton('Colgate'));
  });
});

describe('matchCatalogItem', () => {
  it('auto-matches Hindi/Mewari speech mispronunciations like "forchun tel" and "saraf excel"', () => {
    const oilMatch = matchCatalogItem('forchun tel', sampleItems);
    expect(oilMatch.decision).toBe('AUTO_MATCH');
    expect(oilMatch.bestMatch?.id).toBe('item_oil');

    const surfMatch = matchCatalogItem('saraf excel', sampleItems);
    expect(surfMatch.decision).toBe('AUTO_MATCH');
    expect(surfMatch.bestMatch?.id).toBe('item_surf_1kg');

    const sugarMatch = matchCatalogItem('cheeni', sampleItems);
    expect(sugarMatch.decision).toBe('AUTO_MATCH');
    expect(sugarMatch.bestMatch?.id).toBe('item_cheeni');

    const attaMatch = matchCatalogItem('ashirwad aata', sampleItems);
    expect(attaMatch.decision).toBe('AUTO_MATCH');
    expect(attaMatch.bestMatch?.id).toBe('item_atta');
  });

  it('auto-matches exact barcode, alternate-pack barcode, and SKU', () => {
    const byBarcode = matchCatalogItem('8901234567890', sampleItems);
    expect(byBarcode.decision).toBe('AUTO_MATCH');
    expect(byBarcode.bestMatch?.id).toBe('item_oil');
    expect(byBarcode.candidates[0].matchedOn).toBe('identifier');

    const bySku = matchCatalogItem('oil-fort-1l', sampleItems);
    expect(bySku.decision).toBe('AUTO_MATCH');
    expect(bySku.bestMatch?.id).toBe('item_oil');

    const itemsWithBoxBarcode: StockItem[] = [
      {
        ...sampleItems[0],
        alternateUnits: [
          {
            unit: 'Box',
            conversionFactor: 12,
            sellingPrice: 1680,
            barcode: '8901234567999',
            aliases: ['peti'],
          },
        ],
      },
      ...sampleItems.slice(1),
    ];
    const byAltBarcode = matchCatalogItem('8901234567999', itemsWithBoxBarcode);
    expect(byAltBarcode.decision).toBe('AUTO_MATCH');
    expect(byAltBarcode.bestMatch?.id).toBe('item_oil');
    expect(byAltBarcode.candidates[0].matchedOn).toBe('identifier');
    expect(byAltBarcode.candidates[0].matchedText).toBe('8901234567999');

    // Devanagari candra matra item query matches Fortune Oil
    const byDevanagari = matchCatalogItem('फॉर्च्यून ऑयल', sampleItems);
    expect(byDevanagari.decision).toBe('AUTO_MATCH');
    expect(byDevanagari.bestMatch?.id).toBe('item_oil');
  });

  it('asks for CLARIFY when multiple catalog variants are ambiguous', () => {
    const ambiguous = matchCatalogItem('tel', sampleItems);
    expect(ambiguous.decision).toBe('CLARIFY');
    const ids = ambiguous.candidates.map((c) => c.item.id);
    expect(ids).toContain('item_oil');
    expect(ids).toContain('item_mustard');
  });

  it('returns UNKNOWN for unrelated queries', () => {
    const unknown = matchCatalogItem('Samsung Galaxy Phone', sampleItems);
    expect(unknown.decision).toBe('UNKNOWN');
    expect(unknown.bestMatch).toBeUndefined();
    expect(unknown.candidates).toEqual([]);
  });
});

describe('matchParty', () => {
  it('returns CLARIFY for "shrma ji" when duplicate Sharma customers exist', () => {
    const res = matchParty('shrma ji', sampleParties);
    expect(res.decision).toBe('CLARIFY');
    const ids = res.candidates.map((c) => c.item.id);
    expect(ids).toContain('p_ramesh');
    expect(ids).toContain('p_suresh');
  });

  it('returns AUTO_MATCH for "shrma ji" when only one Sharma exists, or when first name disambiguates', () => {
    const singleSharma = matchParty('shrma ji', [sampleParties[0], sampleParties[2]]);
    expect(singleSharma.decision).toBe('AUTO_MATCH');
    expect(singleSharma.bestMatch?.id).toBe('p_ramesh');

    const fullQuery = matchParty('ramesh shrma ji', sampleParties);
    expect(fullQuery.decision).toBe('AUTO_MATCH');
    expect(fullQuery.bestMatch?.id).toBe('p_ramesh');
  });

  it('matches by phone number and alias', () => {
    const byPhone = matchParty('9829033333', sampleParties);
    expect(byPhone.decision).toBe('AUTO_MATCH');
    expect(byPhone.bestMatch?.id).toBe('p_mohan');

    const byAlias = matchParty('mohan seth', sampleParties);
    expect(byAlias.decision).toBe('AUTO_MATCH');
    expect(byAlias.bestMatch?.id).toBe('p_mohan');
  });
});

describe('mergeParties & mergeStockItems', () => {
  it('merges duplicate party aliases, combines opening balances, upgrades role to BOTH, and returns MergeRecord', () => {
    const primary: Party = {
      id: 'p_1',
      shopId: 'shop_1',
      name: 'Ramesh Sharma',
      tallyName: 'Ramesh Sharma',
      role: 'CUSTOMER',
      aliases: ['Sharma Ji'],
      openingBalance: 1000,
    };
    const duplicate: Party = {
      id: 'p_2',
      shopId: 'shop_1',
      name: 'Ramesh Ji Sharma',
      tallyName: 'Ramesh Sharma (Kirana)',
      tallyGuid: 'dup-guid-1',
      role: 'SUPPLIER',
      phone: '9829011111',
      gstin: '08AABCS1429B1Z5',
      stateCode: '08',
      stateName: 'Rajasthan',
      aliases: ['sharma ji', 'ramesh bhaiya'],
      openingBalance: -250.5,
    };

    const { merged, mergeRecord } = mergeParties(primary, duplicate, {
      reason: 'Duplicate WhatsApp contact',
      now: '2026-04-12T10:00:00Z',
    });

    expect(merged.id).toBe('p_1');
    expect(merged.role).toBe('BOTH');
    expect(merged.phone).toBe('9829011111');
    expect(merged.gstin).toBe('08AABCS1429B1Z5');
    expect(merged.tallyGuid).toBe('dup-guid-1');
    expect(merged.openingBalance).toBe(749.5);
    expect(merged.aliases).toEqual([
      'Sharma Ji',
      'Ramesh Ji Sharma',
      'Ramesh Sharma (Kirana)',
      'ramesh bhaiya',
    ]);

    expect(mergeRecord.entityType).toBe('PARTY');
    expect(mergeRecord.primaryId).toBe('p_1');
    expect(mergeRecord.duplicateId).toBe('p_2');
    expect(mergeRecord.mergedAliases).toEqual([
      'Ramesh Ji Sharma',
      'Ramesh Sharma (Kirana)',
      'ramesh bhaiya',
    ]);
    expect(mergeRecord.duplicateTallyGuid).toBe('dup-guid-1');
  });

  it('merges duplicate stock items, folds aliases, sums openingStock, and guards cross-shop/self merges', () => {
    const primary = sampleItems[0];
    const duplicate: StockItem = {
      id: 'item_oil_dup',
      shopId: 'shop_1',
      name: 'Forchun Tel 1 Ltr',
      tallyName: 'Fortune Soyabean 1L',
      hsnCode: '1507',
      gstSlab: 5,
      baseUnit: 'Ltr',
      mrp: 155,
      sellingPrice: 145,
      isTaxInclusive: true,
      isQuickItem: false,
      aliases: ['fortune tel', 'forchun oil'],
      openingStock: 12.5,
    };

    const { merged, mergeRecord } = mergeStockItems(primary, duplicate);
    expect(merged.id).toBe('item_oil');
    expect(merged.mrp).toBe(155);
    expect(merged.openingStock).toBe(62.5);
    expect(merged.aliases).toContain('Forchun Tel 1 Ltr');
    expect(merged.aliases).toContain('forchun oil');
    expect(mergeRecord.entityType).toBe('STOCK_ITEM');

    expect(() => mergeStockItems(primary, primary)).toThrow();
    expect(() =>
      mergeStockItems(primary, { ...duplicate, shopId: 'other_shop' }),
    ).toThrow();
  });
});

describe('phonetic shortcut needs spelling evidence for a lone word', () => {
  const mk = (id: string, name: string, aliases: string[] = []): StockItem =>
    ({
      id,
      shopId: 'shop_1',
      name,
      tallyName: name,
      hsnCode: '1507',
      gstSlab: 5,
      baseUnit: 'Pkt',
      sellingPrice: 100,
      isTaxInclusive: true,
      aliases,
    }) as StockItem;
  const ghee = mk('item_ghee', 'Saras Desi Ghee 500ml');
  const maggi = mk('item_maggi', 'Maggi 2-Minute Noodles 70g');

  it('"suresh" does not match the first word of "Saras Desi Ghee" by sound alone', () => {
    const res = matchCatalogItem('suresh', [ghee]);
    expect(res.decision).not.toBe('AUTO_MATCH');
    expect(res.candidates.every((c) => c.score < 0.7)).toBe(true);
  });

  it('keeps the phonetic match of a lone Hindi/Mewari word against a one-word item', () => {
    expect(matchCatalogItem('forchun', [mk('item_oil', 'Fortune Oil 1L')]).bestMatch?.id).toBe('item_oil');
  });

  it('keeps a multi-word Devanagari spelling matching its item', () => {
    const fortune = mk('item_oil', 'Fortune Refined Soyabean Oil 1L');
    expect(matchCatalogItem('फॉर्च्यून ऑयल', [fortune, maggi]).bestMatch?.id).toBe('item_oil');
  });

  it('"chai patti" is a generic phrase: Tata Tea is a checked best guess, not AUTO_MATCH', () => {
    const tea = mk('item_tea', 'Tata Tea Premium 250g', ['tata chai']);
    const res = matchCatalogItem('chai patti', [tea, maggi]);
    expect(res.decision).toBe('CLARIFY');
    expect(res.bestMatch?.id).toBe('item_tea');
  });

  it('a phrase the shop taught as an alias still wins outright', () => {
    const tea = mk('item_tea', 'Tata Tea Premium 250g', ['chai patti']);
    expect(matchCatalogItem('chai patti', [tea, maggi]).decision).toBe('AUTO_MATCH');
  });
});
