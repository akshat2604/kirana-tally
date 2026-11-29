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

/**
 * A pack / bag unit on an item (Tally ADDITIONALUNITS + CONVERSION).
 * DEMO data: pack sizes are typical for Udaipur wholesale, to be confirmed per shop.
 */
interface MockAlternateUnit {
  unit: string;
  /** Base units in one alternate unit (e.g. 1 Carton = 48 Pkt). */
  conversionFactor: number;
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
  alternateUnits?: readonly MockAlternateUnit[];
}

/**
 * DEMO DATA. Rates and HSN codes are plausible for a Rajasthan kirana and follow the GST
 * schedule as it stood before the Sept 2025 rate changes (the same schedule the original
 * mock used). The shop's CA must confirm every slab and HSN before the real import.
 * Loose prices are per base unit (Kg / Ltr) and move daily; pack sizes are DEMO.
 */
/** Common Rajasthan kirana stock as it typically appears in a shop's Tally company. */
export const MOCK_TALLY_ITEMS: readonly MockTallyItem[] = [
  // ---- Staples sold loose (base Kg) ----
  { key: 'sugar-m30-loose', tallyName: 'Safed Daana M-30 Loose', aliases: ['safed daana', 'सफेद दाना'], baseUnit: 'Kg', hsnCode: '1701', gstSlab: 5, mrp: 44, openingStock: 500, openingRate: 39, alternateUnits: [{ unit: 'Bag', conversionFactor: 50 }] /* DEMO: 50 Kg bag */ },
  { key: 'sona-masoori-loose', tallyName: 'Sona Masoori Rice Loose', aliases: ['sona masoori', 'सोना मसूरी'], baseUnit: 'Kg', hsnCode: '1006', gstSlab: 0, mrp: 62, openingStock: 400, openingRate: 52, alternateUnits: [{ unit: 'Bag', conversionFactor: 25 }] /* DEMO: 25 Kg bag */ },
  { key: 'maida-loose', tallyName: 'Maida Loose', aliases: ['maida', 'मैदा'], baseUnit: 'Kg', hsnCode: '1101', gstSlab: 0, mrp: 40, openingStock: 80, openingRate: 32 },
  { key: 'poha-loose', tallyName: 'Poha Loose', aliases: ['poha', 'पोहा'], baseUnit: 'Kg', hsnCode: '1904', gstSlab: 0, mrp: 55, openingStock: 40, openingRate: 44 },
  { key: 'sendha-namak-loose', tallyName: 'Sendha Namak Loose', aliases: ['sendha namak', 'सेंधा नमक'], baseUnit: 'Kg', hsnCode: '2501', gstSlab: 0, mrp: 30, openingStock: 60, openingRate: 22 },
  { key: 'gud-loose', tallyName: 'Gud Jaggery Loose', aliases: ['gud', 'gur', 'गुड़'], baseUnit: 'Kg', hsnCode: '1701', gstSlab: 0, mrp: 60, openingStock: 80, openingRate: 48 },
  { key: 'moongfali-loose', tallyName: 'Moongfali Peanut Loose', aliases: ['moongfali', 'peanuts', 'मूंगफली'], baseUnit: 'Kg', hsnCode: '1202', gstSlab: 5, mrp: 120, openingStock: 50, openingRate: 98 },
  { key: 'saunf-loose', tallyName: 'Saunf Loose', aliases: ['saunf', 'सौंफ'], baseUnit: 'Kg', hsnCode: '0909', gstSlab: 5, mrp: 180, openingStock: 15, openingRate: 150 },
  { key: 'sabut-dhaniya-loose', tallyName: 'Sabut Dhaniya Loose', aliases: ['sabut dhaniya', 'साबुत धनिया'], baseUnit: 'Kg', hsnCode: '0909', gstSlab: 5, mrp: 120, openingStock: 20, openingRate: 92 },
  { key: 'kali-mirch-loose', tallyName: 'Kali Mirch Loose', aliases: ['kali mirch', 'काली मिर्च'], baseUnit: 'Kg', hsnCode: '0904', gstSlab: 5, mrp: 700, openingStock: 5, openingRate: 600 },
  { key: 'kishmish-loose', tallyName: 'Kishmish Raisin Loose', aliases: ['kishmish', 'किशमिश'], baseUnit: 'Kg', hsnCode: '0806', gstSlab: 5, mrp: 280, openingStock: 10, openingRate: 240 },
  { key: 'badam-loose', tallyName: 'Badam Almond Loose', aliases: ['badam', 'बादाम'], baseUnit: 'Kg', hsnCode: '0802', gstSlab: 5, mrp: 750, openingStock: 5, openingRate: 680 },

  // ---- Loose staples carried over from the first catalog ----
  { key: 'toor-dal', tallyName: 'Toor Dal Loose', aliases: ['toor dal', 'arhar dal', 'तुअर दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 150, openingStock: 80, openingRate: 128, alternateUnits: [{ unit: 'Bag', conversionFactor: 30 }] /* DEMO: 30 Kg bag */ },
  { key: 'moong-dal', tallyName: 'Moong Dal Loose', aliases: ['moong dal', 'मूंग दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 125, openingStock: 60, openingRate: 105 },
  { key: 'chana-dal', tallyName: 'Chana Dal Loose', aliases: ['chana dal', 'चना दाल'], baseUnit: 'Kg', hsnCode: '0713', gstSlab: 0, mrp: 95, openingStock: 70, openingRate: 80 },
  { key: 'chawal', tallyName: 'Basmati Rice Loose', aliases: ['chawal', 'basmati', 'चावल'], baseUnit: 'Kg', hsnCode: '1006', gstSlab: 0, mrp: 110, openingStock: 150, openingRate: 92 },
  { key: 'jeera', tallyName: 'Jeera Loose', aliases: ['jeera', 'जीरा'], baseUnit: 'Kg', hsnCode: '0909', gstSlab: 5, mrp: 520, openingStock: 10, openingRate: 450 },

  // ---- Packed staples ----
  { key: 'sharbati-atta-50kg', tallyName: 'Sharbati Gehu Chakki 50Kg', aliases: ['gehu chakki 50kg', 'आटा 50 किलो'], baseUnit: 'Bag', hsnCode: '1101', gstSlab: 5, mrp: 2050, openingStock: 10, openingRate: 1800 },
  { key: 'besan', tallyName: 'Rajdhani Besan 500g', aliases: ['besan', 'बेसन'], baseUnit: 'Pkt', hsnCode: '1106', gstSlab: 5, mrp: 65, openingStock: 36, openingRate: 55 },
  { key: 'sooji', tallyName: 'Sooji 500g', aliases: ['sooji', 'suji', 'rava', 'सूजी'], baseUnit: 'Pkt', hsnCode: '1103', gstSlab: 5, mrp: 30, openingStock: 30, openingRate: 24 },
  { key: 'tata-sampann-toor', tallyName: 'Tata Sampann Toor Dal 1Kg', aliases: ['sampann', 'tata sampann dal', 'सम्पन्न दाल'], baseUnit: 'Pkt', hsnCode: '0713', gstSlab: 5, mrp: 175, openingStock: 24, openingRate: 150 },
  { key: 'kohinoor-basmati', tallyName: 'Kohinoor Basmati Rice 5Kg', aliases: ['kohinoor', 'kohinoor basmati'], baseUnit: 'Pkt', hsnCode: '1006', gstSlab: 5, mrp: 460, openingStock: 12, openingRate: 398 },
  { key: 'annapurna-salt', tallyName: 'Annapurna Iodised Salt 1Kg', aliases: ['annapurna namak', 'annapurna salt'], baseUnit: 'Pkt', hsnCode: '2501', gstSlab: 0, mrp: 22, openingStock: 60, openingRate: 17 },
  { key: 'mustard-oil', tallyName: 'Engine Kachi Ghani Mustard Oil 1L', aliases: ['sarson tel', 'kachi ghani', 'सरसों तेल'], baseUnit: 'Ltr', hsnCode: '1514', gstSlab: 5, mrp: 180, openingStock: 45, openingRate: 158, alternateUnits: [{ unit: 'Box', conversionFactor: 12 }] /* DEMO: 12 x 1 L */ },
  { key: 'fortune-kachi-ghani', tallyName: 'Fortune Kachi Ghani Mustard Oil 1L', aliases: ['kachi ghani oil', 'सरसों का तेल'], baseUnit: 'Ltr', hsnCode: '1514', gstSlab: 5, mrp: 185, openingStock: 36, openingRate: 162, alternateUnits: [{ unit: 'Box', conversionFactor: 16 }] /* DEMO: 16 x 1 L */ },
  { key: 'gemini-sunflower', tallyName: 'Gemini Sunflower Oil 1L', aliases: ['suraj mukhi tel', 'sunflower oil'], baseUnit: 'Ltr', hsnCode: '1512', gstSlab: 5, mrp: 165, openingStock: 30, openingRate: 146 },
  { key: 'amul-ghee', tallyName: 'Amul Cow Ghee 1L', aliases: ['amul ghee', 'cow ghee', 'गाय का घी'], baseUnit: 'Pcs', hsnCode: '0405', gstSlab: 5, mrp: 700, openingStock: 12, openingRate: 630 },
  { key: 'parachute', tallyName: 'Parachute Coconut Oil 200ml', aliases: ['parachute', 'nariyal tel', 'नारियल तेल'], baseUnit: 'Pcs', hsnCode: '1513', gstSlab: 5, mrp: 115, openingStock: 40, openingRate: 98 },
  { key: 'dalda', tallyName: 'Dalda Vanaspati 1Kg', aliases: ['dalda', 'vanaspati', 'वनस्पति'], baseUnit: 'Pkt', hsnCode: '1516', gstSlab: 5, mrp: 150, openingStock: 20, openingRate: 128 },

  // ---- Biscuits and snacks ----
  { key: 'parle-g', tallyName: 'Parle-G Biscuit 100g', aliases: ['parle g', 'parle', 'पारले'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 10, openingStock: 120, openingRate: 8.5, alternateUnits: [{ unit: 'Carton', conversionFactor: 48 }] /* DEMO: 1 carton = 48 Pkt */ },
  { key: 'good-day', tallyName: 'Britannia Good Day 100g', aliases: ['good day'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 30, openingStock: 48, openingRate: 25 },
  { key: 'bhujia', tallyName: 'Haldiram Bikaneri Bhujia 200g', aliases: ['bhujia', 'भुजिया'], baseUnit: 'Pkt', hsnCode: '2106', gstSlab: 5, mrp: 55, openingStock: 40, openingRate: 46 },
  { key: 'marie-gold', tallyName: 'Britannia Marie Gold 250g', aliases: ['marie', 'marie gold', 'मैरी'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 35, openingStock: 30, openingRate: 28 },
  { key: 'dark-fantasy', tallyName: 'Sunfeast Dark Fantasy Cashew Cookies 75g', aliases: ['dark fantasy', 'डार्क फैंटसी'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 40, openingStock: 24, openingRate: 32 },
  { key: 'monaco', tallyName: 'Monaco Salted Biscuit 200g', aliases: ['monaco'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 30, openingStock: 30, openingRate: 24 },
  { key: 'krackjack', tallyName: 'Krackjack Sweet and Salty 200g', aliases: ['krackjack'],baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 30, openingStock: 30, openingRate: 24 },
  { key: 'milk-bikis', tallyName: 'Britannia Milk Bikis 150g', aliases: ['milk bikis', 'bikis'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 30, openingStock: 24, openingRate: 24 },
  { key: 'oreo', tallyName: 'Cadbury Oreo Vanilla 120g', aliases: ['oreo'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 35, openingStock: 18, openingRate: 28 },
  { key: 'yippee', tallyName: 'Yippee Noodles Magic Masala 70g', aliases: ['yippee'], baseUnit: 'Pkt', hsnCode: '1902', gstSlab: 5, mrp: 15, openingStock: 72, openingRate: 12.5 },
  { key: 'lays-classic', tallyName: 'Lays Classic Salted 52g', aliases: ['lays', 'lays chips', 'chips'], baseUnit: 'Pkt', hsnCode: '2005', gstSlab: 5, mrp: 20, openingStock: 40, openingRate: 16 },
  { key: 'bingo', tallyName: 'Bingo Mad Angles Achaari Masti 90g', aliases: ['bingo'], baseUnit: 'Pkt', hsnCode: '2106', gstSlab: 5, mrp: 20, openingStock: 40, openingRate: 16 },
  { key: 'moong-namkeen', tallyName: 'Haldiram Moong Dal Namkeen 150g', aliases: ['moong namkeen', 'मूंग दाल नमकीन'], baseUnit: 'Pkt', hsnCode: '2106', gstSlab: 5, mrp: 45, openingStock: 24, openingRate: 37 },
  { key: 'aloo-bhujia-400', tallyName: 'Bikaji Aloo Bhujia 400g', aliases: ['aloo bhujia', 'आलू भुजिया'], baseUnit: 'Pkt', hsnCode: '2106', gstSlab: 5, mrp: 110, openingStock: 20, openingRate: 92 },
  { key: 'papad', tallyName: 'Lijjat Masala Papad 200g', aliases: ['papad', 'papadam', 'पापड़'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 60, openingStock: 20, openingRate: 48 },
  { key: 'rusk', tallyName: 'Britannia Toast Rusk 300g', aliases: ['rusk', 'toast', 'टोस्ट'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 5, mrp: 60, openingStock: 18, openingRate: 49 },

  // ---- Tea, coffee, dairy, bakery ----
  { key: 'tata-tea', tallyName: 'Tata Tea Premium 250g', aliases: ['chai patti', 'tata chai', 'चाय पत्ती'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 145, openingStock: 30, openingRate: 128 },
  { key: 'red-label', tallyName: 'Brooke Bond Red Label 250g', aliases: ['red label'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 150, openingStock: 20, openingRate: 132 },
  { key: 'wagh-bakri', tallyName: 'Wagh Bakri Premium Tea 250g', aliases: ['bakri chai', 'wagh bakri'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 165, openingStock: 24, openingRate: 146 },
  { key: 'taj-mahal', tallyName: 'Taj Mahal Tea 250g', aliases: ['taj mahal'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 165, openingStock: 18, openingRate: 146 },
  { key: 'lipton', tallyName: 'Lipton Yellow Label Tea 250g', aliases: ['lipton'], baseUnit: 'Pkt', hsnCode: '0902', gstSlab: 5, mrp: 160, openingStock: 18, openingRate: 142 },
  { key: 'nescafe', tallyName: 'Nescafe Classic 50g', aliases: ['coffee', 'nescafe', 'कॉफी'], baseUnit: 'Pcs', hsnCode: '2101', gstSlab: 5, mrp: 190, openingStock: 12, openingRate: 165 },
  { key: 'bru', tallyName: 'Bru Instant Coffee 50g', aliases: ['bru', 'bru coffee'], baseUnit: 'Pcs', hsnCode: '2101', gstSlab: 5, mrp: 175, openingStock: 10, openingRate: 152 },
  { key: 'amul-butter', tallyName: 'Amul Butter 100g', aliases: ['butter', 'makhan', 'मक्खन'], baseUnit: 'Pcs', hsnCode: '0405', gstSlab: 5, mrp: 58, openingStock: 24, openingRate: 52 },
  { key: 'amul-paneer', tallyName: 'Amul Paneer 200g', aliases: ['paneer', 'पनीर'], baseUnit: 'Pkt', hsnCode: '0406', gstSlab: 5, mrp: 95, openingStock: 12, openingRate: 82 },
  { key: 'milk', tallyName: 'Saras Gold Milk 500ml', aliases: ['doodh', 'milk', 'दूध'], baseUnit: 'Pkt', hsnCode: '0401', gstSlab: 0, mrp: 34, openingStock: 60, openingRate: 31 },
  { key: 'anda', tallyName: 'Eggs (Anda)', aliases: ['anda', 'ande', 'egg', 'अंडा'], baseUnit: 'Pcs', hsnCode: '0407', gstSlab: 0, mrp: 7, openingStock: 180, openingRate: 5.8 },
  { key: 'bread', tallyName: 'Britannia Bread 400g', aliases: ['bread', 'double roti', 'ब्रेड'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 0, mrp: 45, openingStock: 15, openingRate: 39 },
  { key: 'modern-bread', tallyName: 'Modern Bread 400g', aliases: ['modern bread', 'मॉडर्न ब्रेड'], baseUnit: 'Pkt', hsnCode: '1905', gstSlab: 0, mrp: 42, openingStock: 12, openingRate: 36 },

  // ---- Masala, pickles, sauces ----
  { key: 'haldi', tallyName: 'Everest Haldi Powder 100g', aliases: ['haldi', 'हल्दी'], baseUnit: 'Pkt', hsnCode: '0910', gstSlab: 5, mrp: 35, openingStock: 40, openingRate: 29 },
  { key: 'mirchi', tallyName: 'MDH Deggi Mirch 100g', aliases: ['lal mirch', 'mirchi', 'लाल मिर्च'], baseUnit: 'Pkt', hsnCode: '0904', gstSlab: 5, mrp: 45, openingStock: 40, openingRate: 38 },
  { key: 'dhaniya', tallyName: 'Everest Dhaniya Powder 100g', aliases: ['dhaniya', 'धनिया'], baseUnit: 'Pkt', hsnCode: '0909', gstSlab: 5, mrp: 30, openingStock: 40, openingRate: 25 },
  { key: 'garam-masala', tallyName: 'Everest Garam Masala 100g', aliases: ['garam masala', 'गरम मसाला'], baseUnit: 'Pkt', hsnCode: '0910', gstSlab: 5, mrp: 85, openingStock: 24, openingRate: 70 },
  { key: 'chaat-masala', tallyName: 'Everest Chaat Masala 100g', aliases: ['chaat masala', 'चाट मसाला'], baseUnit: 'Pkt', hsnCode: '0910', gstSlab: 5, mrp: 60, openingStock: 20, openingRate: 49 },
  { key: 'kasuri-methi', tallyName: 'Catch Kasuri Methi 25g', aliases: ['kasuri methi', 'कसूरी मेथी'], baseUnit: 'Pkt', hsnCode: '0910', gstSlab: 5, mrp: 30, openingStock: 20, openingRate: 22 },
  { key: 'mango-pickle', tallyName: "Mother's Recipe Mango Pickle 500g", aliases: ['aam ka achar', 'achar', 'pickle', 'अचार'], baseUnit: 'Pkt', hsnCode: '2001', gstSlab: 5, mrp: 145, openingStock: 12, openingRate: 118 },
  { key: 'ketchup', tallyName: 'Kissan Tomato Ketchup 500g', aliases: ['kissan ketchup', 'ketchup', 'केचप'], baseUnit: 'Pkt', hsnCode: '2103', gstSlab: 5, mrp: 105, openingStock: 18, openingRate: 88 },
  { key: 'amul-dahi-tub', tallyName: 'Lassi and Dahi Cup 200g', aliases: ['lassi'], baseUnit: 'Pcs', hsnCode: '0403', gstSlab: 5, mrp: 25, openingStock: 30, openingRate: 19 },

  // ---- Cold drinks and water (aerated 40%, packaged water 18%, fruit drinks 5%) ----
  { key: 'thums-up', tallyName: 'Thums Up 750ml', aliases: ['thums up', 'thumbs up', 'थम्स अप'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 40, mrp: 40, openingStock: 48, openingRate: 32, alternateUnits: [{ unit: 'Carton', conversionFactor: 24 }] /* DEMO: 1 carton = 24 bottles */ },
  { key: 'sprite', tallyName: 'Sprite 750ml', aliases: ['sprite', 'स्प्राइट'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 40, mrp: 40, openingStock: 24, openingRate: 32 },
  { key: 'coca-cola', tallyName: 'Coca-Cola 600ml', aliases: ['coke', 'coca cola', 'कोका कोला'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 40, mrp: 40, openingStock: 24, openingRate: 32 },
  { key: 'maaza', tallyName: 'Maaza Mango Drink 600ml', aliases: ['maaza', 'aam drink', 'माज़ा'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 5, mrp: 40, openingStock: 18, openingRate: 32 },
  { key: 'frooti', tallyName: 'Frooti Mango Drink 200ml', aliases: ['frooti', 'फ्रूटी'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 5, mrp: 20, openingStock: 48, openingRate: 15 },
  { key: 'limca', tallyName: 'Limca 600ml', aliases: ['limca', 'लिम्का'], baseUnit: 'Pcs', hsnCode: '2202', gstSlab: 40, mrp: 40, openingStock: 18, openingRate: 32 },
  { key: 'bisleri', tallyName: 'Bisleri Water 1L', aliases: ['bisleri', 'paani bottle', 'पानी की बोतल'], baseUnit: 'Pcs', hsnCode: '2201', gstSlab: 18, mrp: 20, openingStock: 60, openingRate: 12, alternateUnits: [{ unit: 'Box', conversionFactor: 12 }] /* DEMO: 1 box = 12 bottles */ },

  // ---- Soap, detergent, personal care ----
  { key: 'dettol', tallyName: 'Dettol Original Soap 75g', aliases: ['dettol'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 40, openingStock: 30, openingRate: 34, alternateUnits: [{ unit: 'Box', conversionFactor: 12 }] /* DEMO: 1 box = 12 */ },
  { key: 'lifebuoy', tallyName: 'Lifebuoy Total Soap 75g', aliases: ['lifebuoy', 'लाइफबॉय'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 36, openingStock: 72, openingRate: 30, alternateUnits: [{ unit: 'Box', conversionFactor: 12 }] /* DEMO: 1 box = 12 */ },
  { key: 'cinthol', tallyName: 'Cinthol Lime Soap 100g', aliases: ['cinthol'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 45, openingStock: 36, openingRate: 37 },
  { key: 'pears', tallyName: 'Pears Pure and Gentle Soap 75g', aliases: ['pears', 'पियर्स'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 48, openingStock: 24, openingRate: 40 },
  { key: 'medimix', tallyName: 'Medimix Ayurvedic Soap 75g', aliases: ['medimix'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 48, openingStock: 24, openingRate: 40 },
  { key: 'santoor', tallyName: 'Santoor Sandal Soap 100g', aliases: ['santoor'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 5, mrp: 40, openingStock: 30, openingRate: 33 },
  { key: 'surf', tallyName: 'Surf Excel Easy Wash 1Kg', aliases: ['surf', 'surf excel', 'सर्फ'], baseUnit: 'Pkt', hsnCode: '3402', gstSlab: 18, mrp: 140, openingStock: 25, openingRate: 121, alternateUnits: [{ unit: 'Carton', conversionFactor: 12 }] /* DEMO: 1 carton = 12 Pkt */ },
  { key: 'wheel', tallyName: 'Wheel Washing Powder 1Kg', aliases: ['wheel', 'व्हील'], baseUnit: 'Pkt', hsnCode: '3402', gstSlab: 18, mrp: 60, openingStock: 30, openingRate: 49 },
  { key: 'nirma', tallyName: 'Nirma Washing Powder 1Kg', aliases: ['nirma', 'निरमा'], baseUnit: 'Pkt', hsnCode: '3402', gstSlab: 18, mrp: 66, openingStock: 24, openingRate: 54 },
  { key: 'rin-bar', tallyName: 'Rin Detergent Bar 250g', aliases: ['rin bar', 'रिन'],baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 18, mrp: 20, openingStock: 48, openingRate: 15 },
  { key: 'ghadi-bar', tallyName: 'Ghadi Detergent Bar 250g', aliases: ['ghadi', 'घड़ी'], baseUnit: 'Pcs', hsnCode: '3401', gstSlab: 18, mrp: 28, openingStock: 36, openingRate: 22 },
  { key: 'vim', tallyName: 'Vim Dishwash Bar 200g', aliases: ['vim', 'vim bar'], baseUnit: 'Pcs', hsnCode: '3402', gstSlab: 18, mrp: 20, openingStock: 60, openingRate: 16.5, alternateUnits: [{ unit: 'Box', conversionFactor: 144 }] /* DEMO: 1 box = 144 bars */ },
  { key: 'colgate', tallyName: 'Colgate Strong Teeth 100g', aliases: ['colgate', 'manjan', 'toothpaste'], baseUnit: 'Pcs', hsnCode: '3306', gstSlab: 5, mrp: 60, openingStock: 36, openingRate: 51 },
  { key: 'pepsodent', tallyName: 'Pepsodent Toothpaste 100g', aliases: ['pepsodent', 'पेप्सोडेंट'], baseUnit: 'Pcs', hsnCode: '3306', gstSlab: 5, mrp: 85, openingStock: 24, openingRate: 70 },
  { key: 'close-up', tallyName: 'Close Up Toothpaste 100g', aliases: ['close up'], baseUnit: 'Pcs', hsnCode: '3306', gstSlab: 5, mrp: 85, openingStock: 18, openingRate: 70 },
  { key: 'clinic-plus', tallyName: 'Clinic Plus Shampoo Sachet', aliases: ['shampoo', 'clinic plus', 'शैम्पू'], baseUnit: 'Pcs', hsnCode: '3305', gstSlab: 5, mrp: 2, openingStock: 200, openingRate: 1.6 },
  { key: 'sunsilk-sachet', tallyName: 'Sunsilk Shampoo Sachet 6ml', aliases: ['sunsilk'], baseUnit: 'Pcs', hsnCode: '3305', gstSlab: 5, mrp: 2, openingStock: 200, openingRate: 1.6 },
  { key: 'vaseline', tallyName: 'Vaseline Petroleum Jelly 50g', aliases: ['vaseline', 'वैसलीन'], baseUnit: 'Pcs', hsnCode: '2712', gstSlab: 18, mrp: 60, openingStock: 18, openingRate: 49 },
  { key: 'ponds-talc', tallyName: 'Ponds Talc Powder 100g', aliases: ['ponds powder', 'talc'], baseUnit: 'Pcs', hsnCode: '3304', gstSlab: 5, mrp: 80, openingStock: 12, openingRate: 64 },

  // ---- Household, matches, agarbatti, batteries ----
  { key: 'agarbatti', tallyName: 'Cycle Agarbatti 3-in-1', aliases: ['agarbatti', 'अगरबत्ती'], baseUnit: 'Pkt', hsnCode: '3307', gstSlab: 5, mrp: 50, openingStock: 30, openingRate: 41 },
  { key: 'hem-agarbatti', tallyName: 'Hem Incense Sticks 100g', aliases: ['hem agarbatti'],baseUnit: 'Pkt', hsnCode: '3307', gstSlab: 5, mrp: 60, openingStock: 18, openingRate: 48 },
  { key: 'machis', tallyName: 'Ship Matchbox', aliases: ['machis', 'maachis', 'माचिस'], baseUnit: 'Pcs', hsnCode: '3605', gstSlab: 5, mrp: 2, openingStock: 300, openingRate: 1.5 },
  { key: 'lighter', tallyName: 'Gold Flame Gas Lighter', aliases: ['lighter', 'लाइटर'], baseUnit: 'Pcs', hsnCode: '3605', gstSlab: 18, mrp: 10, openingStock: 40, openingRate: 7 },
  { key: 'candle', tallyName: 'Shubh Deepak Candle Pack 6 Pcs', aliases: ['mombatti', 'candle', 'मोमबत्ती'], baseUnit: 'Pkt', hsnCode: '3406', gstSlab: 5, mrp: 30, openingStock: 18, openingRate: 21 },
  { key: 'eveready-aa', tallyName: 'Eveready AA Battery Pack of 2', aliases: ['aa battery', 'aa cell', 'battery aa'], baseUnit: 'Pkt', hsnCode: '8506', gstSlab: 18, mrp: 40, openingStock: 24, openingRate: 30 },
  { key: 'eveready-aaa', tallyName: 'Eveready AAA Battery Pack of 2', aliases: ['aaa battery', 'aaa cell'], baseUnit: 'Pkt', hsnCode: '8506', gstSlab: 18, mrp: 30, openingStock: 24, openingRate: 22 },
  { key: 'harpic', tallyName: 'Harpic Toilet Cleaner 500ml', aliases: ['harpic', 'हार्पिक'], baseUnit: 'Pcs', hsnCode: '3808', gstSlab: 18, mrp: 100, openingStock: 18, openingRate: 82 },
  { key: 'lizol', tallyName: 'Lizol Floor Cleaner 500ml', aliases: ['lizol', 'phenyl', 'pocha'], baseUnit: 'Pcs', hsnCode: '3808', gstSlab: 18, mrp: 110, openingStock: 18, openingRate: 94 },
  { key: 'good-knight', tallyName: 'Good Knight Gold Flash Refill', aliases: ['good knight', 'machhar', 'मच्छर'], baseUnit: 'Pcs', hsnCode: '3808', gstSlab: 18, mrp: 85, openingStock: 20, openingRate: 72 },
  { key: 'jhadu', tallyName: 'Kheta Broom Jhadu', aliases: ['jhadu', 'jhaadu', 'broom', 'झाड़ू'], baseUnit: 'Pcs', hsnCode: '9603', gstSlab: 5, mrp: 80, openingStock: 20, openingRate: 58 },
];

interface MockTallyParty {
  key: string;
  name: string;
  role: 'CUSTOMER' | 'SUPPLIER';
  stateCode: string;
  stateName: string;
  gstin?: string;
  /** Positive = customer owes the shop (udhaar), negative = shop owes the supplier. */
  openingBalance: number;
}

/**
 * DEMO DATA: customers are typical Udaipur kirana regulars (mostly walk-in udhaar, a few
 * B2B). GSTINs are syntactically valid placeholders, not real registrations.
 */
export const MOCK_TALLY_PARTIES: readonly MockTallyParty[] = [
  { key: 'gupta-provision', name: 'Gupta Provision Store', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 3200 },
  { key: 'kanhaiya-jain', name: 'Kanhaiya Lal Jain', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 850 },
  { key: 'heera-meena', name: 'Heera Devi Meena', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'gopal-gurjar', name: 'Gopal Singh Gurjar',role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 1200 },
  { key: 'mohan-suthar', name: 'Mohan Lal Suthar', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'shanti-choudhary', name: 'Shanti Devi Choudhary', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 450 },
  { key: 'bhanwar-kumawat', name: 'Bhanwar Lal Kumawat', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 2100 },
  { key: 'durga-mali', name: 'Durga Prasad Mali', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'bansi-dhobi', name: 'Bansi Lal Dhobi',role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 300 },
  { key: 'lakhan-rathore', name: 'Lakhan Singh Rathore', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 1750 },
  { key: 'nandlal-khatik', name: 'Nandlal Khatik', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'pushpa-bairwa', name: 'Pushpa Devi Bairwa', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 620 },
  { key: 'ashok-soni', name: 'Ashok Kumar Soni Traders', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', gstin: '08AFTPS6632K1Z9', openingBalance: 4800 },
  { key: 'dinesh-panwar', name: 'Dinesh Kumar Panwar', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'ojha-traders', name: 'Ojha Sub-Depot', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', gstin: '08BHQPO2219M1ZW', openingBalance: 3900 },
  { key: 'madan-dhakad', name: 'Madan Lal Dhakad', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 980 },
  { key: 'chandrakala-bhil', name: 'Chandrakala Bhil', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'jagdish-regar', name: 'Jagdish Prasad Regar', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 1500 },
  { key: 'kailash-teli', name: 'Kailash Teli',role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'bhairon-chundawat', name: 'Bhairon Singh Chundawat Hotel', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', gstin: '08CKLPC7741F1Z4', openingBalance: 5000 },
  { key: 'moti-oswal', name: 'Moti Lal Oswal Sweets', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', gstin: '08DRMPO5530G2Z1', openingBalance: 2650 },
  { key: 'narayan-bhatt', name: 'Narayan Lal Bhatt', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 2750 },
  { key: 'om-vyas', name: 'Om Prakash Vyas', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'laxmi-sisodia', name: 'Laxmi Devi Sisodia', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 400 },
  { key: 'hanuman-kothari', name: 'Hanuman Prasad Kothari', role: 'CUSTOMER', stateCode: '08', stateName: 'Rajasthan', openingBalance: 0 },
  { key: 'rajasthan-dal-mill', name: 'Rajasthan Dal Mill', role: 'SUPPLIER', stateCode: '08', stateName: 'Rajasthan', gstin: '08AAACR7788K1Z3', openingBalance: -12500 },
  { key: 'udaipur-grain', name: 'Udaipur Grain Agency', role: 'SUPPLIER', stateCode: '08', stateName: 'Rajasthan', gstin: '08AEIPU4455H1Z6', openingBalance: -18400 },
  { key: 'jaipur-namkeen', name: 'Jaipur Namkeen Depot', role: 'SUPPLIER', stateCode: '08', stateName: 'Rajasthan', gstin: '08BRHPJ9921L1Z2', openingBalance: -6200 },
  { key: 'chittorgarh-oil', name: 'Chittorgarh Oil and Ghee Traders', role: 'SUPPLIER', stateCode: '08', stateName: 'Rajasthan', gstin: '08CXNPC3376A1Z8', openingBalance: -9800 },
  { key: 'bhilwara-soap', name: 'Bhilwara Soap and Detergent Agency', role: 'SUPPLIER', stateCode: '08', stateName: 'Rajasthan', gstin: '08DKAPB1288Q1Z5', openingBalance: -4300 },
  // Inter-state supplier: IGST applies on purchases from this party.
  { key: 'ahmedabad-foods', name: 'Ahmedabad Foods Pvt Ltd', role: 'SUPPLIER', stateCode: '24', stateName: 'Gujarat', gstin: '24AAJCA2208N1Z4', openingBalance: -15600 },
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
    ...(m.alternateUnits?.length
      ? {
          alternateUnits: m.alternateUnits.map((alt) => ({
            unit: alt.unit,
            tallyUnitName: alt.unit,
            conversionFactor: alt.conversionFactor,
            // Tally's master XML does not carry a pack price; the importer re-derives it as
            // per-unit price x factor. Kept here so the in-memory shape matches the schema.
            sellingPrice: Math.round(m.mrp * alt.conversionFactor * 0.98 * 100) / 100,
            mrp: Math.round(m.mrp * alt.conversionFactor * 100) / 100,
            aliases: [],
          })),
        }
      : {}),
    openingStock: m.openingStock,
    openingRate: m.openingRate,
  };
}

function toParty(shop: Shop, p: MockTallyParty): Party {
  return {
    id: `mock-tally-${p.key}`,
    shopId: shop.id,
    name: p.name,
    tallyName: p.name,
    role: p.role,
    stateCode: p.stateCode,
    stateName: p.stateName,
    ...(p.gstin ? { gstin: p.gstin } : {}),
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
