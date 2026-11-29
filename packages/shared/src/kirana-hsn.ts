import { phoneticSkeleton, transliterateDevanagari } from './matching.js';
import type { GstSlab } from './schemas.js';

// GST 2.0 rates effective 22-Sep-2025, verify with CA.
// Slabs are 0/5/18/40. Old 12% and 28% entries were moved to the new slabs.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type KiranaHsnSuggestionConfidence = 'HIGH' | 'MEDIUM';

export interface KiranaHsnGstSuggestion {
  hsnCode: string;
  gstSlab: GstSlab;
  category: string;
  confidence: KiranaHsnSuggestionConfidence;
  note?: string;
}

export interface SuggestKiranaHsnGstOptions {
  /**
   * Explicitly indicate whether the item is sold loose/unbranded (`true`) or
   * pre-packaged/branded (`false`). When omitted, loose vs packaged is inferred
   * from keywords (e.g. "loose"/"khula" vs brand names or pack weights).
   */
  isLoose?: boolean;
}

export interface KiranaHsnGstEntry {
  readonly id: string;
  readonly category: string;
  readonly hsnCode: string;
  /** Default GST slab when packaged/branded (or always when `looseGstSlab` is unset). */
  readonly gstSlab: GstSlab;
  /** GST slab when sold loose/unbranded (e.g. 0% for loose atta/dal/rice vs 5% pre-packaged). */
  readonly looseGstSlab?: GstSlab;
  /** Optional HSN code override when sold loose. */
  readonly looseHsnCode?: string;
  /** Default assumption when `options.isLoose` and name cues are both absent (defaults to `true` when `looseGstSlab` is set). */
  readonly defaultLooseWhenUnspecified?: boolean;
  /** Optional category note clarifying GST nuances (e.g. sugar is 5% even when loose). */
  readonly note?: string;
  /** High-confidence English, Hindi/Hinglish, Mewari, and Devanagari keywords/phrases. */
  readonly keywords: readonly string[];
  /** Broader single-word fallback keywords that yield MEDIUM confidence when matched alone. */
  readonly broadKeywords?: readonly string[];
}

// ---------------------------------------------------------------------------
// Built-In Indian Kirana HSN & GST Reference Table
// ---------------------------------------------------------------------------

export const KIRANA_HSN_GST_TABLE: readonly KiranaHsnGstEntry[] = [
  // ---- 0% Loose / 5% Packaged Staples ----
  {
    id: 'flour_atta',
    category: 'Wheat Flour / Atta',
    hsnCode: '1101',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded atta/maida; 5% for pre-packaged/branded',
    keywords: [
      'atta',
      'aata',
      'ata',
      'chakki atta',
      'wheat flour',
      'gehun atta',
      'multigrain atta',
      'maida',
      'aashirvaad',
      'aashirvad',
      'ashirwad',
      'pillsbury',
      'shakti bhog',
      'आटा',
      'मैदा',
    ],
  },
  {
    id: 'pulses_dal',
    category: 'Pulses / Dal',
    hsnCode: '0713',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded pulses/dal; 5% for pre-packaged/branded',
    keywords: [
      'dal',
      'daal',
      'moong',
      'mung',
      'moong dal',
      'toor',
      'tur',
      'toor dal',
      'arhar',
      'arhar dal',
      'masoor',
      'masur',
      'masoor dal',
      'urad',
      'udad',
      'urad dal',
      'chana dal',
      'chana',
      'kabuli chana',
      'kala chana',
      'rajma',
      'chole',
      'chhole',
      'moth',
      'lobia',
      'lentil',
      'lentils',
      'pulses',
      'दाल',
      'मूंग',
      'तूर',
      'अरहर',
      'मसूर',
      'उड़द',
      'राजमा',
      'छोले',
      'चना',
    ],
  },
  {
    id: 'rice_chawal',
    category: 'Rice / Chawal',
    hsnCode: '1006',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded rice; 5% for pre-packaged/branded',
    keywords: [
      'rice',
      'chawal',
      'chaval',
      'basmati',
      'basmati rice',
      'sona masoori',
      'kolam',
      'parmal',
      'daawat',
      'india gate',
      'kohinoor rice',
      'चावल',
      'बासमती',
    ],
  },
  {
    id: 'besan_gram_flour',
    category: 'Besan / Gram Flour',
    hsnCode: '1106',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded besan; 5% for pre-packaged/branded',
    keywords: ['besan', 'gram flour', 'chana atta', 'sattu', 'बेसन', 'सत्तू'],
  },
  {
    id: 'grains_cereals',
    category: 'Grains & Cereals',
    hsnCode: '1001',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded grains; 5% for pre-packaged/branded',
    keywords: [
      'gehun',
      'gehu',
      'wheat',
      'kanak',
      'bajra',
      'bajri',
      'jowar',
      'makka',
      'makki',
      'ragi',
      'daliya',
      'dalia',
      'गेहूं',
      'बाजरा',
      'मक्का',
      'दलिया',
    ],
  },
  {
    id: 'salt_namak',
    category: 'Edible Salt / Namak',
    hsnCode: '2501',
    gstSlab: 0,
    note: 'Edible salt (including iodized/branded salt) is 0% GST',
    keywords: [
      'salt',
      'namak',
      'namk',
      'tata salt',
      'tata namak',
      'iodized salt',
      'sendha namak',
      'kala namak',
      'rock salt',
      'saindhav',
      'नमक',
      'सेंधा नमक',
      'काला नमक',
    ],
  },
  {
    id: 'fresh_milk',
    category: 'Fresh Milk / Doodh',
    hsnCode: '0401',
    gstSlab: 0,
    note: 'Fresh and pasteurized milk is 0% GST',
    keywords: [
      'milk',
      'doodh',
      'dudh',
      'fresh milk',
      'saras milk',
      'amul milk',
      'amul taaza',
      'amul gold',
      'toned milk',
      'full cream milk',
      'दूध',
    ],
  },
  {
    id: 'curd_paneer',
    category: 'Curd, Chaach & Paneer',
    hsnCode: '0403',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded curd/paneer; 5% for pre-packaged/labelled',
    keywords: [
      'dahi',
      'curd',
      'chaach',
      'chhach',
      'buttermilk',
      'lassi',
      'paneer',
      'chena',
      'chhena',
      'panir',
      'दही',
      'छाछ',
      'पनीर',
    ],
  },
  {
    id: 'fresh_vegetables_fruits',
    category: 'Fresh Vegetables & Fruits / Sabzi',
    hsnCode: '0709',
    gstSlab: 0,
    note: 'Fresh vegetables and fruits are 0% GST',
    keywords: [
      'sabzi',
      'sabji',
      'vegetable',
      'vegetables',
      'aloo',
      'alu',
      'potato',
      'pyaz',
      'pyaaz',
      'kanda',
      'onion',
      'tamatar',
      'tomato',
      'gobhi',
      'bhindi',
      'palak',
      'lauki',
      'adrak',
      'lahsun',
      'nimbu',
      'kela',
      'seb',
      'phal',
      'fruits',
      'सब्जी',
      'आलू',
      'प्याज',
      'टमाटर',
      'अदरक',
      'लहसुन',
      'नींबू',
    ],
  },

  // ---- 5% Essentials (Sugar, Edible Oil, Spices, Tea, Coffee, Poha/Suji) ----
  {
    id: 'sugar_cheeni',
    category: 'Sugar / Cheeni (5% even when loose)',
    hsnCode: '1701',
    gstSlab: 5,
    note: 'Refined sugar attracts 5% GST even when sold loose',
    keywords: [
      'sugar',
      'cheeni',
      'chini',
      'shakkar',
      'shakar',
      'mishri',
      'bura',
      'khand',
      'madhur sugar',
      'चीनी',
      'शक्कर',
      'मिश्री',
      'बूरा',
    ],
  },
  {
    id: 'jaggery_gud',
    category: 'Jaggery / Gud',
    hsnCode: '1701',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: true,
    note: '0% GST for loose unbranded jaggery/gud; 5% for pre-packaged/labelled',
    keywords: ['gud', 'gur', 'jaggery', 'गुड़'],
  },
  {
    id: 'edible_oil',
    category: 'Edible Cooking Oil / Tel',
    hsnCode: '1507',
    gstSlab: 5,
    note: 'Edible cooking oils attract 5% GST (HSN 1507 soyabean / 1514 mustard / 1512 sunflower)',
    keywords: [
      'edible oil',
      'cooking oil',
      'refined oil',
      'soyabean oil',
      'soybean oil',
      'soya oil',
      'soyabean',
      'soyabin',
      'sunflower oil',
      'groundnut oil',
      'moongfali tel',
      'mungfali tel',
      'mustard oil',
      'mustard',
      'sarson',
      'sarso',
      'sarson tel',
      'sarso tel',
      'sarson oil',
      'kachi ghani',
      'fortune',
      'forchun',
      'saffola',
      'dhara',
      'sundrop',
      'emami',
      'mahakosh',
      'gemini oil',
      'dalda',
      'vanaspati',
      'सरसों तेल',
      'फॉर्च्यून',
    ],
    broadKeywords: ['tel', 'tail', 'oil', 'तेल'],
  },
  {
    id: 'spices_masala',
    category: 'Spices & Masala',
    hsnCode: '0910',
    gstSlab: 5,
    keywords: [
      'masala',
      'garam masala',
      'sabzi masala',
      'chaat masala',
      'pav bhaji masala',
      'sambhar masala',
      'haldi',
      'turmeric',
      'mirch',
      'mirchi',
      'lal mirch',
      'chilli powder',
      'chili powder',
      'jeera',
      'jira',
      'zeera',
      'cumin',
      'dhaniya',
      'dhania',
      'coriander',
      'ajwain',
      'saunf',
      'rai',
      'methi',
      'hing',
      'heeng',
      'kali mirch',
      'laung',
      'elaichi',
      'dalchini',
      'tejpatta',
      'mdh',
      'everest',
      'catch masala',
      'ramdev',
      'badshah masala',
      'spices',
      'मसाला',
      'हल्दी',
      'मिर्च',
      'जीरा',
      'धनिया',
      'हींग',
      'अजवाइन',
      'सौंफ',
    ],
  },
  {
    id: 'tea_chai',
    category: 'Tea / Chai',
    hsnCode: '0902',
    gstSlab: 5,
    keywords: [
      'tea',
      'chai',
      'chay',
      'chai patti',
      'tata tea',
      'red label',
      'taj mahal tea',
      'wagh bakri',
      'brooke bond',
      'taaza tea',
      'society tea',
      'green tea',
      'चाय',
      'चाय पत्ती',
    ],
  },
  {
    id: 'coffee',
    category: 'Coffee',
    hsnCode: '0901',
    gstSlab: 5,
    note: 'Roasted/ground coffee is 5% (HSN 0901); instant coffee extracts may be 18% (HSN 2101) — verify with CA',
    keywords: ['coffee', 'kofi', 'kophi', 'nescafe', 'bru coffee', 'bru', 'कॉफी'],
  },
  {
    id: 'poha_suji',
    category: 'Poha, Suji & Rava',
    hsnCode: '1104',
    gstSlab: 5,
    looseGstSlab: 0,
    defaultLooseWhenUnspecified: false,
    note: '5% GST for packaged poha/suji/rava; 0% when sold loose unbranded',
    keywords: [
      'poha',
      'chura',
      'suji',
      'sooji',
      'rava',
      'rawa',
      'semolina',
      'sabudana',
      'makhana',
      'पोहा',
      'सूजी',
      'रवा',
      'साबूदाना',
    ],
  },

  // ---- 5% Processed Foods, GST 2.0 (Ghee, Butter, Noodles, Pasta, Namkeen, Juice, Pickle) ----
  {
    id: 'ghee_butter',
    category: 'Ghee & Butter',
    hsnCode: '0405',
    gstSlab: 5,
    keywords: [
      'ghee',
      'ghi',
      'desi ghee',
      'cow ghee',
      'saras ghee',
      'amul ghee',
      'patanjali ghee',
      'govardhan ghee',
      'butter',
      'amul butter',
      'makkhan',
      'makhan',
      'घी',
      'मक्खन',
      'बटर',
    ],
  },
  {
    id: 'noodles_pasta',
    category: 'Noodles, Pasta & Vermicelli',
    hsnCode: '1902',
    gstSlab: 5,
    keywords: [
      'maggi',
      'magi',
      'megi',
      'maigi',
      'maggi masala',
      'yippee',
      'top ramen',
      'wai wai',
      'noodles',
      'noodle',
      'chowmein',
      'hakka noodles',
      'pasta',
      'macaroni',
      'sewai',
      'sewaiya',
      'vermicelli',
      'मैगी',
      'नूडल्स',
      'पास्ता',
      'सेवई',
    ],
  },
  {
    id: 'namkeen_bhujia',
    category: 'Namkeen & Bhujia',
    hsnCode: '2106',
    gstSlab: 5,
    keywords: [
      'namkeen',
      'namkin',
      'bhujia',
      'bhujiya',
      'bikaneri bhujia',
      'aloo bhujia',
      'sev',
      'ratlami sev',
      'farsan',
      'gathiya',
      'mixture',
      'chana jor',
      'moong dal namkeen',
      'नमकीन',
      'भुजिया',
      'सेव',
    ],
  },
  {
    id: 'fruit_juice',
    category: 'Fruit Juice & Drinks',
    hsnCode: '2009',
    gstSlab: 5,
    keywords: [
      'juice',
      'fruit juice',
      'real juice',
      'tropicana',
      'frooti',
      'maaza',
      'slice',
      'appy',
      'b natural',
      'paper boat',
      'rasna',
      'rooh afza',
      'sharbat',
      'जूस',
      'शरबत',
    ],
  },
  {
    id: 'pickle_sauce_jam',
    category: 'Pickle, Ketchup & Jam',
    hsnCode: '2106',
    gstSlab: 5,
    keywords: [
      'pickle',
      'achaar',
      'achar',
      'aam achar',
      'nimbu achar',
      'chutney',
      'sauce',
      'ketchup',
      'kissan',
      'tomato sauce',
      'jam',
      'murabba',
      'अचार',
      'सॉस',
      'जैम',
    ],
  },

  // ---- FMCG, GST 2.0: biscuits, soap, shampoo, toothpaste, hair oil, chocolates, chips 5%; detergent 18%; aerated soft drinks 40% ----
  {
    id: 'biscuits_bakery',
    category: 'Biscuits & Bakery',
    hsnCode: '1905',
    gstSlab: 5,
    keywords: [
      'biscuit',
      'biscuits',
      'biskut',
      'biskit',
      'parle',
      'parle g',
      'parleg',
      'krackjack',
      'monaco',
      'hide and seek',
      'oreo',
      'marie',
      'marie gold',
      'britannia',
      'good day',
      'goodday',
      'bourbon',
      'tiger biscuit',
      'jim jam',
      'sunfeast',
      'dark fantasy',
      'rusk',
      'toast',
      'cake',
      'cookies',
      'cookie',
      'बिस्कुट',
      'बिस्किट',
      'पारले',
    ],
  },
  {
    id: 'soap_bodywash',
    category: 'Bath Soap & Handwash',
    hsnCode: '3401',
    gstSlab: 5,
    keywords: [
      'soap',
      'sabun',
      'saabun',
      'lux',
      'dettol',
      'lifebuoy',
      'santoor',
      'dove',
      'pears',
      'cinthol',
      'hamam',
      'medimix',
      'mysore sandal',
      'fiama',
      'vim bar',
      'vim soap',
      'handwash',
      'hand wash',
      'bodywash',
      'body wash',
      'साबुन',
      'लक्स',
      'डेटॉल',
      'लाइफबॉय',
      'संतूर',
    ],
  },
  {
    id: 'detergent_cleaners',
    category: 'Detergent & Household Cleaners',
    hsnCode: '3402',
    gstSlab: 18,
    keywords: [
      'detergent',
      'washing powder',
      'surf',
      'surf excel',
      'saraf',
      'sarf',
      'rin',
      'tide',
      'ariel',
      'ghadi',
      'ghari',
      'wheel',
      'nirma',
      'henko',
      'ezee',
      'comfort',
      'vim liquid',
      'vim gel',
      'pril',
      'harpic',
      'lizol',
      'colin',
      'phenyl',
      'सर्फ',
      'रिन',
      'टाइड',
      'घड़ी',
      'निरमा',
      'डिटर्जेंट',
    ],
  },
  {
    id: 'toothpaste_oral_care',
    category: 'Toothpaste & Oral Care',
    hsnCode: '3306',
    gstSlab: 5,
    keywords: [
      'toothpaste',
      'tooth paste',
      'colgate',
      'pepsodent',
      'closeup',
      'close up',
      'sensodyne',
      'dabur red',
      'meswak',
      'dant kanti',
      'babool',
      'manjan',
      'dant manjan',
      'toothbrush',
      'टूथपेस्ट',
      'कोलगेट',
      'मंजन',
    ],
  },
  {
    id: 'shampoo_hair_oil',
    category: 'Shampoo & Hair Oil',
    hsnCode: '3305',
    gstSlab: 5,
    note: 'Shampoo and cosmetic hair oils attract 18% GST (HSN 3305)',
    keywords: [
      'shampoo',
      'shampu',
      'shaimpu',
      'clinic plus',
      'head and shoulders',
      'sunsilk',
      'pantene',
      'tresemme',
      'chik shampoo',
      'dove shampoo',
      'indulekha',
      'conditioner',
      'hair oil',
      'hairoil',
      'baal tel',
      'baal ka tel',
      'nariyal tel',
      'coconut hair oil',
      'parachute',
      'dabur amla',
      'amla tel',
      'amla oil',
      'navratna',
      'bajaj almond',
      'almond drops',
      'kesh king',
      'jasmine oil',
      'शैम्पू',
      'हेयर ऑयल',
      'आंवला तेल',
      'पैराशूट',
    ],
  },
  {
    id: 'chocolates_confectionery',
    category: 'Chocolates & Confectionery',
    hsnCode: '1806',
    gstSlab: 5,
    keywords: [
      'chocolate',
      'chocolates',
      'choklet',
      'cadbury',
      'dairy milk',
      'dairymilk',
      '5 star',
      'five star',
      'perk',
      'munch',
      'kitkat',
      'kit kat',
      'gems',
      'snickers',
      'ferrero',
      'eclairs',
      'toffee',
      'candy',
      'melody',
      'pulse candy',
      'kinder joy',
      'चॉकलेट',
      'टॉफी',
    ],
  },
  {
    id: 'branded_chips_snacks',
    category: 'Branded Chips & Packaged Snacks',
    hsnCode: '2106',
    gstSlab: 5,
    keywords: [
      'chips',
      'potato chips',
      'lays',
      'kurkure',
      'bingo',
      'uncle chips',
      'pringles',
      'doritos',
      'wafers',
      'cheetos',
      'branded namkeen',
      'haldiram namkeen',
      'bikaji namkeen',
      'balaji chips',
      'balaji wafers',
      'चिप्स',
      'कुरकुरे',
    ],
  },
  {
    id: 'soft_drinks_beverages',
    category: 'Soft Drinks & Cold Beverages',
    hsnCode: '2202',
    gstSlab: 40,
    note: 'Aerated/carbonated sugar-sweetened drinks: 40% under GST 2.0 (verify with CA). Packaged water and energy drinks are separate entries.',
    keywords: [
      'soft drink',
      'soft drinks',
      'cold drink',
      'cold drinks',
      'colddrink',
      'coke',
      'coca cola',
      'cocacola',
      'pepsi',
      'thums up',
      'thumsup',
      'thumbs up',
      'thams ap',
      'sprite',
      'fanta',
      'limca',
      'mirinda',
      'mountain dew',
      '7up',
      'seven up',
      'soda',
      'कोल्ड ड्रिंक',
      'कोक',
      'पेप्सी',
      'थम्स अप',
      'स्प्राइट',
    ],
  },
  {
    id: 'personal_care_cosmetics',
    category: 'Skincare & Personal Care',
    hsnCode: '3304',
    gstSlab: 18,
    keywords: [
      'facewash',
      'face wash',
      'fair and lovely',
      'glow and lovely',
      'ponds',
      'nivea',
      'vaseline',
      'boroplus',
      'boroline',
      'deodorant',
      'deo',
      'fogg',
      'perfume',
      'moisturizer',
      'body lotion',
      'face cream',
      'फेसवॉश',
      'क्रीम',
    ],
  },
  // ---- Added for GST 2.0 coverage (verify with CA) ----
  {
    id: 'eggs',
    category: 'Eggs / Anda',
    hsnCode: '0407',
    gstSlab: 0,
    note: 'Eggs are 0% GST',
    keywords: ['egg', 'eggs', 'anda', 'ande', 'अंडा', 'अंडे'],
  },
  {
    id: 'roti_chapati',
    category: 'Roti, Chapati, Khakhra & Paratha',
    hsnCode: '1905',
    gstSlab: 0,
    note: 'Roti/chapati/khakhra/paratha are 0% GST',
    keywords: ['roti', 'chapati', 'chapatti', 'phulka', 'khakhra', 'paratha', 'रोटी', 'चपाती', 'खाखरा', 'पराठा'],
  },
  {
    id: 'cheese',
    category: 'Cheese',
    hsnCode: '0406',
    gstSlab: 5,
    keywords: ['cheese', 'cheese slice', 'processed cheese', 'amul cheese', 'चीज़', 'चीज'],
  },
  {
    id: 'dry_fruits',
    category: 'Dry Fruits & Nuts',
    hsnCode: '0801',
    gstSlab: 5,
    keywords: ['badam', 'almonds', 'cashew nuts', 'kaju', 'kishmish', 'raisins', 'dry fruit', 'dry fruits', 'akhrot', 'पिस्ता', 'बादाम', 'काजू', 'किशमिश'],
  },
  {
    id: 'cornflakes_breakfast',
    category: 'Breakfast Cereals & Cornflakes',
    hsnCode: '1904',
    gstSlab: 5,
    keywords: ['cornflakes', 'corn flakes', 'breakfast cereal', 'muesli', 'kellogg', 'kelloggs'],
  },
  {
    id: 'candles_matches_agarbatti',
    category: 'Candles, Matches & Agarbatti',
    hsnCode: '3605',
    gstSlab: 5,
    note: 'Billed under 3605 (matches). Candles are HSN 3406 and agarbatti HSN 3307; confirm per item with CA.',
    keywords: ['matchbox', 'matches', 'match box', 'candle', 'candles', 'mombatti', 'agarbatti', 'agarbati', 'incense', 'अगरबत्ती', 'माचिस', 'मोमबत्ती'],
  },
  {
    id: 'feeding_bottles',
    category: 'Feeding Bottles & Baby Care',
    hsnCode: '3924',
    gstSlab: 5,
    keywords: ['feeding bottle', 'baby bottle', 'nipple', 'फीडिंग बोतल'],
  },
  {
    id: 'shaving_talc',
    category: 'Shaving Cream & Talcum Powder',
    hsnCode: '3307',
    gstSlab: 5,
    keywords: ['shaving cream', 'shaving foam', 'shaving', 'talcum', 'talcum powder', 'talc', 'ponds powder', 'nycil', 'शेविंग क्रीम'],
  },
  {
    id: 'insecticides_mosquito',
    category: 'Insecticides & Mosquito Repellents',
    hsnCode: '3808',
    gstSlab: 18,
    keywords: ['insecticide', 'mosquito', 'mosquito repellent', 'all out', 'good knight', 'odomos', 'mortein', 'hit spray', 'fly spray', 'cockroach', 'मच्छर'],
  },
  {
    id: 'batteries',
    category: 'Batteries',
    hsnCode: '8506',
    gstSlab: 18,
    keywords: ['battery', 'batteries', 'duracell', 'eveready', 'exide', 'amaron', 'बैटरी'],
  },
  {
    id: 'electrical_bulbs',
    category: 'Electrical Bulbs & Tubes',
    hsnCode: '8539',
    gstSlab: 18,
    keywords: ['bulb', 'led bulb', 'bulbs', 'tube light', 'led tube', 'बल्ब'],
  },
  {
    id: 'packaged_water_small',
    category: 'Packaged Drinking Water (below 20 L)',
    hsnCode: '2201',
    gstSlab: 18,
    note: 'Packaged drinking water bottles below 20 L: 18% (verify with CA)',
    keywords: ['mineral water', 'bisleri', 'kinley', 'aquafina', 'packaged water', 'bottle water', 'पानी की बोतल', 'मिनरल वाटर'],
  },
  {
    id: 'packaged_water_20l',
    category: 'Packaged Drinking Water (20 L jar)',
    hsnCode: '2201',
    gstSlab: 5,
    note: '20 L jar drinking water: 5% (verify with CA)',
    keywords: ['20 litre water', '20 ltr water', '20l water', '20 liter water', 'water jar', 'jar water', 'water can', 'पानी का जार'],
  },
  {
    id: 'energy_drinks',
    category: 'Caffeinated Energy Drinks',
    hsnCode: '2202',
    gstSlab: 40,
    note: 'Caffeinated energy drinks: 40% under GST 2.0 (verify with CA)',
    keywords: ['energy drink', 'energy drinks', 'red bull', 'sting', 'monster energy', 'rockstar', 'एनर्जी ड्रिंक'],
  },
  {
    id: 'pan_masala_tobacco',
    category: 'Pan Masala & Tobacco Products',
    hsnCode: '2106',
    gstSlab: 40,
    note: 'Pan masala, gutka and tobacco: 40% under GST 2.0 (verify with CA)',
    keywords: ['pan masala', 'gutka', 'gutkha', 'tobacco', 'zarda', 'cigarette', 'cigarettes', 'bidi', 'तंबाकू', 'गुटखा', 'पान मसाला', 'सिगरेट'],
  },
];

// ---------------------------------------------------------------------------
// Normalization & Loose/Packaged Detection Helpers
// ---------------------------------------------------------------------------

const LOOSE_INDICATOR_TOKENS = new Set([
  'loose',
  'khula',
  'khulla',
  'khuli',
  'unbranded',
  'luj',
  'looj',
]);

const PACKAGED_INDICATOR_TOKENS = new Set([
  // Packaging words
  'packaged',
  'packed',
  'branded',
  'pkt',
  'packet',
  'pack',
  'pouch',
  'bag',
  'box',
  'tin',
  'jar',
  'bottle',
  'tetra',
  'carton',
  'peti',
  // Common packaged staple brands
  'aashirvaad',
  'aashirvad',
  'ashirwad',
  'pillsbury',
  'shakti',
  'patanjali',
  'rajdhani',
  'fortune',
  'forchun',
  'daawat',
  'kohinoor',
  'tata',
  'sampann',
  'organic',
  'mantra',
  'amul',
  'saras',
  'mother',
  'britannia',
  'haldiram',
  'bikaji',
  'mtr',
  'natureland',
]);

const PACK_WEIGHT_TOKEN_RE = /^\d+(?:\.\d+)?(?:kg|g|gm|gms|gram|grams|l|ltr|ml)$/;
const PACK_WEIGHT_UNIT_TOKENS = new Set(['kg', 'g', 'gm', 'gms', 'l', 'ltr', 'ml']);

function normalizeItemText(input: string): string {
  return transliterateDevanagari(input)
    .replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasContiguousSequence(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

interface CompiledKeyword {
  tokens: readonly string[];
  skelTokens: readonly string[];
  normLength: number;
  isBroad: boolean;
}

interface CompiledEntry {
  entry: KiranaHsnGstEntry;
  keywords: readonly CompiledKeyword[];
}

function compileKeyword(raw: string, isBroad: boolean): CompiledKeyword | null {
  const norm = normalizeItemText(raw);
  if (!norm) return null;
  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length === 0) return null;
  const skelTokens = tokens.map((t) => phoneticSkeleton(t));
  return {
    tokens,
    skelTokens,
    normLength: norm.length,
    isBroad,
  };
}

let compiledTableCache: readonly CompiledEntry[] | null = null;

function getCompiledTable(): readonly CompiledEntry[] {
  if (compiledTableCache) return compiledTableCache;
  compiledTableCache = KIRANA_HSN_GST_TABLE.map((entry) => {
    const compiled: CompiledKeyword[] = [];
    for (const kw of entry.keywords) {
      const c = compileKeyword(kw, false);
      if (c) compiled.push(c);
    }
    for (const kw of entry.broadKeywords ?? []) {
      const c = compileKeyword(kw, true);
      if (c) compiled.push(c);
    }
    return { entry, keywords: compiled };
  });
  return compiledTableCache;
}

function detectLooseCue(tokens: readonly string[]): 'LOOSE' | 'PACKAGED' | 'UNSPECIFIED' {
  for (const t of tokens) {
    if (LOOSE_INDICATOR_TOKENS.has(t)) return 'LOOSE';
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (PACKAGED_INDICATOR_TOKENS.has(t) || PACK_WEIGHT_TOKEN_RE.test(t)) {
      return 'PACKAGED';
    }
    if (
      /^\d+(?:\.\d+)?$/.test(t) &&
      i + 1 < tokens.length &&
      PACK_WEIGHT_UNIT_TOKENS.has(tokens[i + 1])
    ) {
      return 'PACKAGED';
    }
  }
  return 'UNSPECIFIED';
}

// ---------------------------------------------------------------------------
// Public Suggestion Function
// ---------------------------------------------------------------------------

/**
 * Deterministic Indian kirana HSN & GST slab suggester.
 * Supports English, Hindi/Hinglish, Mewari, and Devanagari item names,
 * distinguishing loose/unbranded vs pre-packaged staples (e.g. atta/dal/rice 0% loose vs 5% packaged,
 * while sugar/cheeni remains 5% even when loose and edible salt remains 0% even when branded).
 *
 * Returns `null` when the item name does not match any known kirana category.
 */
export function suggestKiranaHsnGst(
  itemName: string,
  options?: SuggestKiranaHsnGstOptions,
): KiranaHsnGstSuggestion | null {
  const norm = normalizeItemText(itemName);
  if (!norm) return null;

  const inputTokens = norm.split(' ').filter(Boolean);
  if (inputTokens.length === 0) return null;

  const inputSkelTokens = inputTokens.map((t) => phoneticSkeleton(t));

  let bestEntry: KiranaHsnGstEntry | null = null;
  let bestScore = 0;
  let bestIsBroad = false;

  for (const compiled of getCompiledTable()) {
    let entryBestScore = 0;
    let entryBestIsBroad = false;

    for (const kw of compiled.keywords) {
      let score = 0;

      if (kw.tokens.length >= 2) {
        if (hasContiguousSequence(inputTokens, kw.tokens)) {
          score = 120 + kw.tokens.length * 30 + kw.normLength;
        } else if (
          kw.skelTokens.every((s) => s.length >= 2) &&
          hasContiguousSequence(inputSkelTokens, kw.skelTokens)
        ) {
          score = 95 + kw.skelTokens.length * 25 + kw.normLength;
        }
      } else {
        const tok = kw.tokens[0];
        const skel = kw.skelTokens[0];
        if (inputTokens.includes(tok)) {
          score = (kw.isBroad ? 40 : 80) + kw.normLength;
        } else if (skel.length >= 3 && inputSkelTokens.includes(skel)) {
          score = (kw.isBroad ? 30 : 65) + skel.length;
        }
      }

      if (score > entryBestScore) {
        entryBestScore = score;
        entryBestIsBroad = kw.isBroad;
      }
    }

    if (entryBestScore > bestScore) {
      bestScore = entryBestScore;
      bestEntry = compiled.entry;
      bestIsBroad = entryBestIsBroad;
    }
  }

  if (!bestEntry || bestScore === 0) {
    return null;
  }

  const hasLooseVariant =
    bestEntry.looseGstSlab !== undefined && bestEntry.looseGstSlab !== bestEntry.gstSlab;

  let gstSlab: GstSlab = bestEntry.gstSlab;
  let hsnCode = bestEntry.hsnCode;
  let confidence: KiranaHsnSuggestionConfidence = bestIsBroad ? 'MEDIUM' : 'HIGH';

  if (hasLooseVariant) {
    if (options?.isLoose === true) {
      gstSlab = bestEntry.looseGstSlab!;
      hsnCode = bestEntry.looseHsnCode ?? bestEntry.hsnCode;
    } else if (options?.isLoose === false) {
      gstSlab = bestEntry.gstSlab;
      hsnCode = bestEntry.hsnCode;
    } else {
      const cue = detectLooseCue(inputTokens);
      if (cue === 'LOOSE') {
        gstSlab = bestEntry.looseGstSlab!;
        hsnCode = bestEntry.looseHsnCode ?? bestEntry.hsnCode;
      } else if (cue === 'PACKAGED') {
        gstSlab = bestEntry.gstSlab;
        hsnCode = bestEntry.hsnCode;
      } else {
        const assumeLoose = bestEntry.defaultLooseWhenUnspecified ?? true;
        gstSlab = assumeLoose ? bestEntry.looseGstSlab! : bestEntry.gstSlab;
        hsnCode = assumeLoose
          ? (bestEntry.looseHsnCode ?? bestEntry.hsnCode)
          : bestEntry.hsnCode;
        confidence = 'MEDIUM';
      }
    }
  }

  return {
    hsnCode,
    gstSlab,
    category: bestEntry.category,
    confidence,
    ...(bestEntry.note ? { note: bestEntry.note } : {}),
  };
}
