import { describe, expect, it } from 'vitest';
import {
  CURRENT_GST_SLABS,
  KIRANA_HSN_GST_TABLE,
  reconcileKachaBillLines,
  suggestKiranaHsnGst,
  type StockItem,
} from '../src/index.js';

describe('Indian Kirana HSN & GST Reference Table (suggestKiranaHsnGst)', () => {
  it('exposes a non-empty deterministic reference table covering 0%, 5%, 18%, and 40% slabs', () => {
    expect(KIRANA_HSN_GST_TABLE.length).toBeGreaterThanOrEqual(20);
    const slabs = new Set<number>();
    for (const entry of KIRANA_HSN_GST_TABLE) {
      slabs.add(entry.gstSlab);
      if (entry.looseGstSlab !== undefined) slabs.add(entry.looseGstSlab);
      expect(entry.hsnCode).toMatch(/^\d{4,8}$/);
      expect(entry.keywords.length).toBeGreaterThan(0);
    }
    expect(slabs.has(0)).toBe(true);
    expect(slabs.has(5)).toBe(true);
    expect(slabs.has(40)).toBe(true);
    expect(slabs.has(18)).toBe(true);
  });

  it('distinguishes loose (0%) vs packaged/branded (5%) staples for atta, dal, rice, and besan', () => {
    // Explicit isLoose flag
    expect(suggestKiranaHsnGst('Atta', { isLoose: true })).toMatchObject({
      hsnCode: '1101',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Atta', { isLoose: false })).toMatchObject({
      hsnCode: '1101',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    expect(suggestKiranaHsnGst('Moong Dal', { isLoose: true })).toMatchObject({
      hsnCode: '0713',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Moong Dal', { isLoose: false })).toMatchObject({
      hsnCode: '0713',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    expect(suggestKiranaHsnGst('Basmati Chawal', { isLoose: true })).toMatchObject({
      hsnCode: '1006',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Basmati Chawal', { isLoose: false })).toMatchObject({
      hsnCode: '1006',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    expect(suggestKiranaHsnGst('Besan', { isLoose: true })).toMatchObject({
      hsnCode: '1106',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Besan', { isLoose: false })).toMatchObject({
      hsnCode: '1106',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    // Inferred from name cues when options.isLoose is omitted
    expect(suggestKiranaHsnGst('Loose Moong Dal')).toMatchObject({
      hsnCode: '0713',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('खुला आटा')).toMatchObject({
      hsnCode: '1101',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Aashirvaad Shudh Chakki Atta 10Kg')).toMatchObject({
      hsnCode: '1101',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Tata Sampann Toor Dal 1Kg')).toMatchObject({
      hsnCode: '0713',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Daawat Basmati Rice 5Kg')).toMatchObject({
      hsnCode: '1006',
      gstSlab: 5,
      confidence: 'HIGH',
    });
  });

  it('keeps sugar (cheeni) at 5% even when loose, and edible salt/milk/sabzi at 0%', () => {
    const looseSugar = suggestKiranaHsnGst('Loose Cheeni', { isLoose: true });
    expect(looseSugar).toMatchObject({
      hsnCode: '1701',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(looseSugar?.category.toLowerCase()).toContain('loose');

    expect(suggestKiranaHsnGst('चीनी')).toMatchObject({
      hsnCode: '1701',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Shakkar 1Kg')).toMatchObject({
      hsnCode: '1701',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    // Edible salt is always 0% even when branded
    expect(suggestKiranaHsnGst('Tata Salt 1Kg', { isLoose: false })).toMatchObject({
      hsnCode: '2501',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('सेंधा नमक')).toMatchObject({
      hsnCode: '2501',
      gstSlab: 0,
      confidence: 'HIGH',
    });

    // Fresh milk & vegetables are 0%
    expect(suggestKiranaHsnGst('Saras Milk 500ml')).toMatchObject({
      hsnCode: '0401',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('दूध')).toMatchObject({
      hsnCode: '0401',
      gstSlab: 0,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Sabzi Aloo Pyaz')).toMatchObject({
      hsnCode: '0709',
      gstSlab: 0,
      confidence: 'HIGH',
    });
  });

  it('suggests 5% for edible oils, spices, tea, coffee, poha, and suji (English + Hindi/Mewari)', () => {
    expect(suggestKiranaHsnGst('Fortune Soyabean Oil 1L')).toMatchObject({
      hsnCode: '1507',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('forchun tel')).toMatchObject({
      hsnCode: '1507',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('सरसों का तेल')).toMatchObject({
      hsnCode: '1507',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Mustard Oil Tin 2L')).toMatchObject({
      hsnCode: '1507',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    // Generic bare "tel" still suggests edible oil at MEDIUM confidence
    expect(suggestKiranaHsnGst('tel')).toMatchObject({
      hsnCode: '1507',
      gstSlab: 5,
      confidence: 'MEDIUM',
    });

    expect(suggestKiranaHsnGst('MDH Garam Masala 100g')).toMatchObject({
      hsnCode: '0910',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('हल्दी पाउडर')).toMatchObject({
      hsnCode: '0910',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Lal Mirch')).toMatchObject({
      hsnCode: '0910',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Jeera 200g')).toMatchObject({
      hsnCode: '0910',
      gstSlab: 5,
      confidence: 'HIGH',
    });

    expect(suggestKiranaHsnGst('Wagh Bakri Chai Patti')).toMatchObject({
      hsnCode: '0902',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Tata Tea Gold 500g')).toMatchObject({
      hsnCode: '0902',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Nescafe Coffee 50g')).toMatchObject({
      hsnCode: '0901',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Poha 500g')).toMatchObject({
      hsnCode: '1104',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Suji 1Kg')).toMatchObject({
      hsnCode: '1104',
      gstSlab: 5,
      confidence: 'HIGH',
    });
  });

  it('suggests 5% (GST 2.0) for ghee, butter, noodles, pasta, namkeen/bhujia, juice, and pickle', () => {
    expect(suggestKiranaHsnGst('Saras Desi Ghee 500ml')).toMatchObject({
      hsnCode: '0405',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Amul Butter 100g')).toMatchObject({
      hsnCode: '0405',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Maggi Masala 70g')).toMatchObject({
      hsnCode: '1902',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('मैगी')).toMatchObject({
      hsnCode: '1902',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Pasta 500g')).toMatchObject({
      hsnCode: '1902',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Bikaneri Bhujia 200g')).toMatchObject({
      hsnCode: '2106',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Moong Dal Namkeen')).toMatchObject({
      hsnCode: '2106',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Real Mango Juice 1L')).toMatchObject({
      hsnCode: '2009',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Aam Achaar 500g')).toMatchObject({
      hsnCode: '2106',
      gstSlab: 5,
      confidence: 'HIGH',
    });
  });

  it('suggests 5% for biscuits, soap, shampoo, toothpaste, hair oil, chocolates, chips; 18% detergent; 40% aerated drinks', () => {
    expect(suggestKiranaHsnGst('Parle-G Gold 100g')).toMatchObject({
      hsnCode: '1905',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Oreo Biscuit')).toMatchObject({
      hsnCode: '1905',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Marie Gold')).toMatchObject({
      hsnCode: '1905',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('लक्स साबुन')).toMatchObject({
      hsnCode: '3401',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Dettol Soap 125g')).toMatchObject({
      hsnCode: '3401',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Surf Excel 1Kg')).toMatchObject({
      hsnCode: '3402',
      gstSlab: 18,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Saraf 500g')).toMatchObject({
      hsnCode: '3402',
      gstSlab: 18,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Rin Bar')).toMatchObject({
      hsnCode: '3402',
      gstSlab: 18,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Tide Detergent')).toMatchObject({
      hsnCode: '3402',
      gstSlab: 18,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Clinic Plus Shampoo')).toMatchObject({
      hsnCode: '3305',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Colgate Strong Teeth 100g')).toMatchObject({
      hsnCode: '3306',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Dabur Red Manjan')).toMatchObject({
      hsnCode: '3306',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    // Hair oil must beat generic cooking oil / tel
    expect(suggestKiranaHsnGst('Parachute Hair Oil 200ml')).toMatchObject({
      hsnCode: '3305',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Dabur Amla Tel')).toMatchObject({
      hsnCode: '3305',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Dairy Milk Chocolate')).toMatchObject({
      hsnCode: '1806',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Lays Chips 20rs')).toMatchObject({
      hsnCode: '2106',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Haldiram Namkeen Pack')).toMatchObject({
      hsnCode: '2106',
      gstSlab: 5,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Thums Up 750ml')).toMatchObject({
      hsnCode: '2202',
      gstSlab: 40,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Coke 2L')).toMatchObject({
      hsnCode: '2202',
      gstSlab: 40,
      confidence: 'HIGH',
    });
    expect(suggestKiranaHsnGst('Pepsi 500ml')).toMatchObject({
      hsnCode: '2202',
      gstSlab: 40,
      confidence: 'HIGH',
    });
  });

  it('returns null for unknown, non-grocery, or empty inputs without false substring matches', () => {
    expect(suggestKiranaHsnGst('')).toBeNull();
    expect(suggestKiranaHsnGst('   ')).toBeNull();
    expect(suggestKiranaHsnGst('12345')).toBeNull();
    expect(suggestKiranaHsnGst('Mystery Gadget XYZ')).toBeNull();
    expect(suggestKiranaHsnGst('Plastic Bucket 20L')).toBeNull();
    expect(suggestKiranaHsnGst('Aluminium Foil Roll')).toBeNull(); // must not match "oil"
    expect(suggestKiranaHsnGst('Paint Brush 2 inch')).toBeNull(); // must not match "bru"
    expect(suggestKiranaHsnGst('Steel Spring')).toBeNull(); // must not match "rin"
  });

  it('attaches non-binding suggestedGstSlab & suggestedHsnCode on UNKNOWN_ITEM kacha bill lines', () => {
    const emptyCatalog: StockItem[] = [];
    const result = reconcileKachaBillLines(
      [
        { rawText: 'colgate 65', amount: 65 },
        { rawText: 'mystery gadget 300', amount: 300 },
      ],
      emptyCatalog,
    );

    expect(result.isGstReady).toBe(false);
    expect(result.unknownItemCount).toBe(2);
    expect(result.lines[0]).toMatchObject({
      status: 'UNKNOWN_ITEM',
      suggestedGstSlab: 5,
      suggestedHsnCode: '3306',
    });
    expect(result.lines[1].status).toBe('UNKNOWN_ITEM');
    expect(result.lines[1].suggestedGstSlab).toBeUndefined();
    expect(result.lines[1].suggestedHsnCode).toBeUndefined();
  });
});

describe('GST 2.0 slab coverage (22-Sep-2025)', () => {
  it('every table slab is a current GST 2.0 slab (0/5/18/40); no entry uses retired 12% or 28%', () => {
    for (const entry of KIRANA_HSN_GST_TABLE) {
      expect(CURRENT_GST_SLABS).toContain(entry.gstSlab);
      if (entry.looseGstSlab !== undefined) {
        expect(CURRENT_GST_SLABS).toContain(entry.looseGstSlab);
      }
    }
  });

  it('suggests 40% for aerated drinks, energy drinks, pan masala and tobacco', () => {
    expect(suggestKiranaHsnGst('Coca-Cola 1.25L')).toMatchObject({ gstSlab: 40 });
    expect(suggestKiranaHsnGst('Red Bull 250ml')).toMatchObject({ gstSlab: 40, hsnCode: '2202' });
    expect(suggestKiranaHsnGst('Pan Masala 5g')).toMatchObject({ gstSlab: 40 });
    expect(suggestKiranaHsnGst('Gutka pouch')).toMatchObject({ gstSlab: 40 });
  });

  it('keeps packaged water bottles at 18% and 20 L jars at 5%', () => {
    expect(suggestKiranaHsnGst('Bisleri 1L bottle')).toMatchObject({ gstSlab: 18, hsnCode: '2201' });
    expect(suggestKiranaHsnGst('Water jar 20 litre')).toMatchObject({ gstSlab: 5, hsnCode: '2201' });
  });

  it('suggests 0% for eggs and khakhra', () => {
    expect(suggestKiranaHsnGst('Eggs 12 pcs')).toMatchObject({ gstSlab: 0 });
    expect(suggestKiranaHsnGst('Khakhra 200g')).toMatchObject({ gstSlab: 0 });
  });

  it('suggests 5% for dry fruits, cornflakes, agarbatti, feeding bottles, talcum and cheese', () => {
    expect(suggestKiranaHsnGst('Kaju 250g')).toMatchObject({ gstSlab: 5 });
    expect(suggestKiranaHsnGst('Kellogg Corn Flakes 500g')).toMatchObject({ gstSlab: 5 });
    expect(suggestKiranaHsnGst('Agarbatti 20 pack')).toMatchObject({ gstSlab: 5 });
    expect(suggestKiranaHsnGst('Feeding bottle 250ml')).toMatchObject({ gstSlab: 5 });
    expect(suggestKiranaHsnGst('Cinthol talcum powder')).toMatchObject({ gstSlab: 5 });
    expect(suggestKiranaHsnGst('Amul Cheese Slice')).toMatchObject({ gstSlab: 5 });
  });

  it('suggests 18% for insecticides, batteries and bulbs', () => {
    expect(suggestKiranaHsnGst('Good Knight refill')).toMatchObject({ gstSlab: 18 });
    expect(suggestKiranaHsnGst('Eveready Battery AA')).toMatchObject({ gstSlab: 18 });
    expect(suggestKiranaHsnGst('LED Bulb 9W')).toMatchObject({ gstSlab: 18 });
  });
});
