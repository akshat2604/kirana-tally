import { round2 } from './gst.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ParsedQuantity {
  /** Quantity converted to canonical base unit (e.g. 250 gm -> 0.25 Kg, 1 darjan -> 12 Pcs). */
  qty: number;
  /** Canonical base unit (Kg, Ltr, Pcs, Pkt, Box, Bag, or INR for rupee-based loose orders). */
  unit: string;
  /** Numeric quantity before base-unit conversion (e.g. 250 for "250 gm", 1 for "1 darjan"). */
  rawQty: number;
  /** Raw matched unit token, if explicitly present or implied by unit word (e.g. "pao", "chhatak"). */
  rawUnit?: string;
  /** Remaining item text after stripping the matched quantity/rupee expression. */
  remainingText: string;
  /** Populated when the input specifies a rupee amount (e.g. "₹50 ki cheeni"). */
  rupeeAmount?: number;
}

export interface RupeeToQtyResult {
  /** Weight/volume rounded to 3 decimal places (gram/ml precision). */
  qty: number;
  /** Unrounded exact mathematical quantity (`rupees / pricePerBaseUnit`). */
  exactQty: number;
  /** Base unit (e.g. "Kg", "Ltr"). */
  unit: string;
  /** Price per single base unit (e.g. 44 for Rs 44/Kg). */
  rate: number;
  /** Exact rupee line total (e.g. 50.00). */
  lineTotal: number;
  /** Human-readable display quantity (e.g. "1.136 Kg"). */
  displayQty: string;
}

// ---------------------------------------------------------------------------
// Normalization Tables (Devanagari, Hindi/Mewari Numbers, Kirana Units)
// ---------------------------------------------------------------------------

const DEVANAGARI_DIGITS: Readonly<Record<string, string>> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const HINDI_NUMBER_WORDS: Readonly<Record<string, number>> = {
  // 1 - 10
  ek: 1,
  aik: 1,
  ik: 1,
  one: 1,
  'एक': 1,
  do: 2,
  two: 2,
  'दो': 2,
  teen: 3,
  three: 3,
  'तीन': 3,
  char: 4,
  chaar: 4,
  four: 4,
  'चार': 4,
  paanch: 5,
  panch: 5,
  five: 5,
  'पांच': 5,
  'पाँच': 5,
  chhe: 6,
  cheh: 6,
  chhah: 6,
  six: 6,
  'छह': 6,
  'छः': 6,
  'छे': 6,
  saat: 7,
  sat: 7,
  seven: 7,
  'सात': 7,
  aath: 8,
  ath: 8,
  eight: 8,
  'आठ': 8,
  nau: 9,
  nine: 9,
  'नौ': 9,
  das: 10,
  dus: 10,
  ten: 10,
  'दस': 10,
  // 11 - 19
  gyarah: 11,
  gyara: 11,
  'ग्यारह': 11,
  barah: 12,
  bara: 12,
  'बारह': 12,
  terah: 13,
  tera: 13,
  'तेरह': 13,
  chaudah: 14,
  chauda: 14,
  'चौदह': 14,
  pandrah: 15,
  pandra: 15,
  'पंद्रह': 15,
  'पन्द्रह': 15,
  solah: 16,
  sola: 16,
  'सोलह': 16,
  satrah: 17,
  satra: 17,
  'सत्रह': 17,
  atharah: 18,
  athara: 18,
  'अठारह': 18,
  unnis: 19,
  'उन्नीस': 19,
  // Tens & common kirana quantities
  bees: 20,
  bis: 20,
  twenty: 20,
  'बीस': 20,
  pachis: 25,
  pachchis: 25,
  'पच्चीस': 25,
  tees: 30,
  tis: 30,
  thirty: 30,
  'तीस': 30,
  chalis: 40,
  chaalis: 40,
  forty: 40,
  'चालीस': 40,
  pachas: 50,
  pachaas: 50,
  fifty: 50,
  'पचास': 50,
  saath: 60,
  sath: 60,
  sixty: 60,
  'साठ': 60,
  sattar: 70,
  seventy: 70,
  'सत्तर': 70,
  pachattar: 75,
  pachhattar: 75,
  'पचहत्तर': 75,
  assi: 80,
  eighty: 80,
  'अस्सी': 80,
  nabbe: 90,
  ninety: 90,
  'नब्बे': 90,
  sau: 100,
  sao: 100,
  hundred: 100,
  'सौ': 100,
  hazar: 1000,
  hazaar: 1000,
  thousand: 1000,
  'हजार': 1000,
  'हज़ार': 1000,
};

interface UnitSpec {
  baseUnit: string;
  multiplier: number;
}

const UNIT_SPECS: Readonly<Record<string, UnitSpec>> = {
  // Weight -> Kg
  kg: { baseUnit: 'Kg', multiplier: 1 },
  kgs: { baseUnit: 'Kg', multiplier: 1 },
  kilo: { baseUnit: 'Kg', multiplier: 1 },
  kilos: { baseUnit: 'Kg', multiplier: 1 },
  kilogram: { baseUnit: 'Kg', multiplier: 1 },
  kilograms: { baseUnit: 'Kg', multiplier: 1 },
  'किलो': { baseUnit: 'Kg', multiplier: 1 },
  'किग्रा': { baseUnit: 'Kg', multiplier: 1 },
  g: { baseUnit: 'Kg', multiplier: 0.001 },
  gm: { baseUnit: 'Kg', multiplier: 0.001 },
  gms: { baseUnit: 'Kg', multiplier: 0.001 },
  grm: { baseUnit: 'Kg', multiplier: 0.001 },
  gram: { baseUnit: 'Kg', multiplier: 0.001 },
  grams: { baseUnit: 'Kg', multiplier: 0.001 },
  'ग्राम': { baseUnit: 'Kg', multiplier: 0.001 },
  chhatak: { baseUnit: 'Kg', multiplier: 0.05 },
  chhatank: { baseUnit: 'Kg', multiplier: 0.05 },
  chatak: { baseUnit: 'Kg', multiplier: 0.05 },
  'छटांक': { baseUnit: 'Kg', multiplier: 0.05 },
  'छटाक': { baseUnit: 'Kg', multiplier: 0.05 },
  // Volume -> Ltr
  l: { baseUnit: 'Ltr', multiplier: 1 },
  lt: { baseUnit: 'Ltr', multiplier: 1 },
  ltr: { baseUnit: 'Ltr', multiplier: 1 },
  ltrs: { baseUnit: 'Ltr', multiplier: 1 },
  litre: { baseUnit: 'Ltr', multiplier: 1 },
  litres: { baseUnit: 'Ltr', multiplier: 1 },
  liter: { baseUnit: 'Ltr', multiplier: 1 },
  liters: { baseUnit: 'Ltr', multiplier: 1 },
  'लीटर': { baseUnit: 'Ltr', multiplier: 1 },
  'लिटर': { baseUnit: 'Ltr', multiplier: 1 },
  ml: { baseUnit: 'Ltr', multiplier: 0.001 },
  millilitre: { baseUnit: 'Ltr', multiplier: 0.001 },
  milliliter: { baseUnit: 'Ltr', multiplier: 0.001 },
  'मिली': { baseUnit: 'Ltr', multiplier: 0.001 },
  // Count -> Pcs
  darjan: { baseUnit: 'Pcs', multiplier: 12 },
  dozen: { baseUnit: 'Pcs', multiplier: 12 },
  doz: { baseUnit: 'Pcs', multiplier: 12 },
  dz: { baseUnit: 'Pcs', multiplier: 12 },
  'दर्जन': { baseUnit: 'Pcs', multiplier: 12 },
  nag: { baseUnit: 'Pcs', multiplier: 1 },
  bottle: { baseUnit: 'Pcs', multiplier: 1 },
  bottles: { baseUnit: 'Pcs', multiplier: 1 },
  botal: { baseUnit: 'Pcs', multiplier: 1 },
  bottel: { baseUnit: 'Pcs', multiplier: 1 },
  'बोतल': { baseUnit: 'Pcs', multiplier: 1 },
  'बॉटल': { baseUnit: 'Pcs', multiplier: 1 },
  pc: { baseUnit: 'Pcs', multiplier: 1 },
  pcs: { baseUnit: 'Pcs', multiplier: 1 },
  piece: { baseUnit: 'Pcs', multiplier: 1 },
  pieces: { baseUnit: 'Pcs', multiplier: 1 },
  nos: { baseUnit: 'Pcs', multiplier: 1 },
  dana: { baseUnit: 'Pcs', multiplier: 1 },
  'नग': { baseUnit: 'Pcs', multiplier: 1 },
  'पीस': { baseUnit: 'Pcs', multiplier: 1 },
  // Packs -> Pkt
  packet: { baseUnit: 'Pkt', multiplier: 1 },
  packets: { baseUnit: 'Pkt', multiplier: 1 },
  pkt: { baseUnit: 'Pkt', multiplier: 1 },
  pkts: { baseUnit: 'Pkt', multiplier: 1 },
  pack: { baseUnit: 'Pkt', multiplier: 1 },
  packs: { baseUnit: 'Pkt', multiplier: 1 },
  thaili: { baseUnit: 'Pkt', multiplier: 1 },
  theli: { baseUnit: 'Pkt', multiplier: 1 },
  pudiya: { baseUnit: 'Pkt', multiplier: 1 },
  pudia: { baseUnit: 'Pkt', multiplier: 1 },
  pouch: { baseUnit: 'Pkt', multiplier: 1 },
  'पैकेट': { baseUnit: 'Pkt', multiplier: 1 },
  'थैली': { baseUnit: 'Pkt', multiplier: 1 },
  'पुड़िया': { baseUnit: 'Pkt', multiplier: 1 },
  // Boxes / Containers -> Box
  dabba: { baseUnit: 'Box', multiplier: 1 },
  dibba: { baseUnit: 'Box', multiplier: 1 },
  box: { baseUnit: 'Box', multiplier: 1 },
  boxes: { baseUnit: 'Box', multiplier: 1 },
  peti: { baseUnit: 'Box', multiplier: 1 },
  tin: { baseUnit: 'Box', multiplier: 1 },
  'डब्बा': { baseUnit: 'Box', multiplier: 1 },
  'डिब्बा': { baseUnit: 'Box', multiplier: 1 },
  'पेटी': { baseUnit: 'Box', multiplier: 1 },
  // Bulk bags -> Bag
  bori: { baseUnit: 'Bag', multiplier: 1 },
  bora: { baseUnit: 'Bag', multiplier: 1 },
  katta: { baseUnit: 'Bag', multiplier: 1 },
  bag: { baseUnit: 'Bag', multiplier: 1 },
  bags: { baseUnit: 'Bag', multiplier: 1 },
  'बोरी': { baseUnit: 'Bag', multiplier: 1 },
  'कट्टा': { baseUnit: 'Bag', multiplier: 1 },
};

const PAO_WORDS = new Set(['pao', 'pav', 'paav', 'पाव']);
const ADHA_WORDS = new Set(['adha', 'aadha', 'aadhi', 'adhi', 'half', 'आधा', 'आधी']);
const SAWA_WORDS = new Set(['sawa', 'sava', 'सवा']);
const DEDH_WORDS = new Set(['dedh', 'derh', 'डेढ़', 'डेढ']);
const DHAI_WORDS = new Set(['dhai', 'dhaai', 'adhai', 'ढाई', 'अढ़ाई']);
const PAUNE_WORDS = new Set(['paune', 'pone', 'pauna', 'पौने', 'पौना']);
const SADHE_WORDS = new Set(['sadhe', 'saadhe', 'साढ़े', 'साढे']);
const RUPEE_WORDS = new Set([
  '₹',
  'rs',
  'rs.',
  'inr',
  'rupee',
  'rupees',
  'rupaye',
  'rupay',
  'rupya',
  'rupiya',
  'rupiye',
  'रुपये',
  'रुपए',
  'रुपया',
  'रु',
]);
const LINKER_WORDS = new Set(['ki', 'ka', 'ke', 'bhar', 'की', 'का', 'के', 'भर']);

function round3(value: number): number {
  const rounded = Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

/**
 * Tokenizes input while splitting attached numeric+unit tokens (e.g. "500gm" -> ["500", "gm"],
 * "₹50" -> ["₹", "50"], "50/-" -> ["50", "rs"]).
 */
function tokenizeQuantityInput(raw: string): string[] {
  let normalized = normalizeDevanagariDigits(raw).trim();
  // Strip thousands/lakh grouping commas inside numbers (e.g. "1,500", "1,00,000")
  while (/(\d),(\d)/.test(normalized)) {
    normalized = normalized.replace(/(\d),(\d)/g, '$1$2');
  }
  normalized = normalized
    .replace(/₹/g, ' ₹ ')
    .replace(/\/-/g, ' rs ')
    .replace(/,/g, ' ');

  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];

  for (const tok of rawTokens) {
    const lower = tok.toLowerCase();

    // Handle "rs.50" or "rs50"
    const rsPrefix = lower.match(/^rs\.?(\d+(?:\.\d+)?)$/);
    if (rsPrefix) {
      tokens.push('rs', rsPrefix[1]);
      continue;
    }

    // Handle "50rs" or "50rs."
    const rsSuffix = lower.match(/^(\d+(?:\.\d+)?)rs\.?$/);
    if (rsSuffix) {
      tokens.push(rsSuffix[1], 'rs');
      continue;
    }

    // Handle attached number + known unit (e.g. "500gm", "1.5kg", "2ltr", "250ml")
    const numUnit = lower.match(/^(\d+(?:\.\d+)?)([a-zA-Z\u0900-\u097F]+)$/);
    if (numUnit && numUnit[2] in UNIT_SPECS) {
      tokens.push(numUnit[1], numUnit[2]);
      continue;
    }

    tokens.push(lower);
  }

  return tokens;
}

function parsePlainNumber(token: string): number | null {
  if (/^\d+(?:\.\d+)?$/.test(token)) {
    return Number(token);
  }
  const frac = token.match(/^(\d+)\/(\d+)$/);
  if (frac) {
    const den = Number(frac[2]);
    return den > 0 ? Number(frac[1]) / den : null;
  }
  if (token in HINDI_NUMBER_WORDS) {
    return HINDI_NUMBER_WORDS[token];
  }
  return null;
}

interface NumberMatch {
  value: number;
  endIndex: number; // exclusive
  impliedPao?: boolean;
}

function applyTrailingScale(
  value: number,
  tokens: string[],
  endIndex: number,
): NumberMatch {
  const scale = endIndex < tokens.length ? parsePlainNumber(tokens[endIndex]) : null;
  if (scale === 100 || scale === 1000) {
    return { value: round3(value * scale), endIndex: endIndex + 1 };
  }
  return { value, endIndex };
}

/**
 * Attempts to parse an Indian number or fractional phrase starting at `tokens[start]`.
 */
function parseIndianNumberAt(tokens: string[], start: number): NumberMatch | null {
  const t0 = tokens[start];
  if (!t0) return null;

  // 1. Standalone / compound fractions: sawa, dedh, dhai, paune, sadhe, adha, pao
  if (SAWA_WORDS.has(t0)) {
    const nextNum = start + 1 < tokens.length ? parsePlainNumber(tokens[start + 1]) : null;
    if (nextNum !== null) {
      if (nextNum === 100 || nextNum === 1000) {
        return { value: 1.25 * nextNum, endIndex: start + 2 };
      }
      return applyTrailingScale(nextNum + 0.25, tokens, start + 2);
    }
    return { value: 1.25, endIndex: start + 1 };
  }

  if (PAUNE_WORDS.has(t0)) {
    const nextNum = start + 1 < tokens.length ? parsePlainNumber(tokens[start + 1]) : null;
    if (nextNum !== null) {
      if (nextNum === 100 || nextNum === 1000) {
        return { value: 0.75 * nextNum, endIndex: start + 2 };
      }
      if (nextNum >= 1) {
        return applyTrailingScale(nextNum - 0.25, tokens, start + 2);
      }
    }
    return { value: 0.75, endIndex: start + 1 };
  }

  if (SADHE_WORDS.has(t0)) {
    const nextNum = start + 1 < tokens.length ? parsePlainNumber(tokens[start + 1]) : null;
    if (nextNum !== null) {
      if (nextNum === 100 || nextNum === 1000) {
        return { value: 0.5 * nextNum, endIndex: start + 2 };
      }
      return applyTrailingScale(nextNum + 0.5, tokens, start + 2);
    }
    return { value: 0.5, endIndex: start + 1 };
  }

  if (DEDH_WORDS.has(t0)) {
    const nextNum = start + 1 < tokens.length ? parsePlainNumber(tokens[start + 1]) : null;
    if (nextNum === 100 || nextNum === 1000) {
      return { value: 1.5 * nextNum, endIndex: start + 2 };
    }
    return { value: 1.5, endIndex: start + 1 };
  }

  if (DHAI_WORDS.has(t0)) {
    const nextNum = start + 1 < tokens.length ? parsePlainNumber(tokens[start + 1]) : null;
    if (nextNum === 100 || nextNum === 1000) {
      return { value: 2.5 * nextNum, endIndex: start + 2 };
    }
    return { value: 2.5, endIndex: start + 1 };
  }

  if (ADHA_WORDS.has(t0)) {
    return { value: 0.5, endIndex: start + 1 };
  }

  if (PAO_WORDS.has(t0)) {
    return { value: 0.25, endIndex: start + 1, impliedPao: true };
  }

  // 2. Plain number (digits, fraction, or Hindi word)
  const first = parsePlainNumber(t0);
  if (first === null) return null;

  let endIndex = start + 1;
  let value = first;

  // Check "<N> pao" (e.g. "ek pao" = 0.25, "teen pao" = 0.75)
  if (endIndex < tokens.length && PAO_WORDS.has(tokens[endIndex])) {
    return {
      value: round3(value * 0.25),
      endIndex: endIndex + 1,
      impliedPao: true,
    };
  }

  // Check mixed fraction "<int> <num/den>" (e.g. "1 1/2" = 1.5)
  if (
    Number.isInteger(value) &&
    endIndex < tokens.length &&
    /^\d+\/\d+$/.test(tokens[endIndex])
  ) {
    const fracVal = parsePlainNumber(tokens[endIndex]);
    if (fracVal !== null) {
      value = round3(value + fracVal);
      endIndex += 1;
      return { value, endIndex };
    }
  }

  // Check compound Hindi hundreds/thousands: "do sau" (200), "paanch sau" (500), "ek sau pachas" (150)
  if (endIndex < tokens.length) {
    const nextNum = parsePlainNumber(tokens[endIndex]);
    if (nextNum === 100 || nextNum === 1000) {
      value = value * nextNum;
      endIndex += 1;
      if (endIndex < tokens.length) {
        const trailing = parsePlainNumber(tokens[endIndex]);
        if (trailing !== null && trailing < nextNum) {
          value += trailing;
          endIndex += 1;
        }
      }
    }
  }

  return { value, endIndex };
}

function buildRemainingText(tokens: string[], startIdx: number, endIdx: number): string {
  const before = tokens.slice(0, startIdx);
  const after = tokens.slice(endIdx);
  // Strip leading Hindi postposition after quantity/rupee phrase (e.g. "50 rs ki cheeni" -> "cheeni")
  while (after.length > 0 && LINKER_WORDS.has(after[0])) {
    after.shift();
  }
  while (before.length > 0 && LINKER_WORDS.has(before[before.length - 1])) {
    before.pop();
  }
  return [...before, ...after].join(' ').trim();
}

/**
 * Parses Indian kirana quantity and rupee-amount expressions in Hindi, Mewari,
 * Hinglish, English, and Devanagari.
 *
 * Examples:
 * - `"pao"` / `"ek pao cheeni"` -> `{ qty: 0.25, unit: 'Kg', ... }`
 * - `"adha kilo atta"` -> `{ qty: 0.5, unit: 'Kg', ... }`
 * - `"sawa kilo"` -> `{ qty: 1.25, unit: 'Kg', ... }`
 * - `"dedh litre doodh"` -> `{ qty: 1.5, unit: 'Ltr', ... }`
 * - `"dhai sau gram"` -> `{ qty: 0.25, unit: 'Kg', rawQty: 250, rawUnit: 'gram' }`
 * - `"paune do kilo"` -> `{ qty: 1.75, unit: 'Kg', ... }`
 * - `"2 chhatak"` -> `{ qty: 0.1, unit: 'Kg', ... }`
 * - `"ek darjan"` -> `{ qty: 12, unit: 'Pcs', ... }`
 * - `"₹50 ki cheeni"` -> `{ qty: 0, unit: 'INR', rupeeAmount: 50, remainingText: 'cheeni', ... }`
 */
export function parseIndianQuantity(text: string): ParsedQuantity | null {
  if (!text || !text.trim()) return null;
  const tokens = tokenizeQuantityInput(text);
  if (tokens.length === 0) return null;

  // Pass 1: Check for rupee-based expressions ("₹50 ki cheeni", "50 rupaye ka tel", "pachas rupaye ki cheeni")
  for (let i = 0; i < tokens.length; i++) {
    // Prefix currency: "₹ 50", "rs 50"
    if (RUPEE_WORDS.has(tokens[i]) && i + 1 < tokens.length) {
      const num = parseIndianNumberAt(tokens, i + 1);
      if (num && num.value > 0) {
        const rupeeAmount = round2(num.value);
        return {
          qty: 0,
          unit: 'INR',
          rawQty: rupeeAmount,
          rawUnit: 'INR',
          rupeeAmount,
          remainingText: buildRemainingText(tokens, i, num.endIndex),
        };
      }
    }

    // Suffix currency: "50 rupaye", "pachas rs", "50 ₹"
    const num = parseIndianNumberAt(tokens, i);
    if (num && num.value > 0 && num.endIndex < tokens.length && RUPEE_WORDS.has(tokens[num.endIndex])) {
      const rupeeAmount = round2(num.value);
      return {
        qty: 0,
        unit: 'INR',
        rawQty: rupeeAmount,
        rawUnit: 'INR',
        rupeeAmount,
        remainingText: buildRemainingText(tokens, i, num.endIndex + 1),
      };
    }
  }

  // Pass 2: Quantity + unit (or standalone Indian weight/unit words like "pao", "chhatak", "darjan")
  for (let i = 0; i < tokens.length; i++) {
    // Standalone unit words that imply qty=1 without a preceding number
    // (e.g. "chhatak mirch" -> 0.05 Kg, "darjan kele" -> 12 Pcs)
    if (
      tokens[i] in UNIT_SPECS &&
      (tokens[i] === 'chhatak' ||
        tokens[i] === 'chhatank' ||
        tokens[i] === 'chatak' ||
        tokens[i] === 'छटांक' ||
        tokens[i] === 'छटाक' ||
        tokens[i] === 'darjan' ||
        tokens[i] === 'dozen' ||
        tokens[i] === 'दर्जन')
    ) {
      const spec = UNIT_SPECS[tokens[i]];
      return {
        qty: round3(1 * spec.multiplier),
        unit: spec.baseUnit,
        rawQty: 1,
        rawUnit: tokens[i],
        remainingText: buildRemainingText(tokens, i, i + 1),
      };
    }

    const num = parseIndianNumberAt(tokens, i);
    if (!num || num.value <= 0) continue;

    let endIndex = num.endIndex;
    // Skip optional filler "bhar" (e.g. "pao bhar")
    if (endIndex < tokens.length && (tokens[endIndex] === 'bhar' || tokens[endIndex] === 'भर')) {
      endIndex += 1;
    }

    // Check if an explicit unit follows
    if (endIndex < tokens.length && tokens[endIndex] in UNIT_SPECS) {
      const unitToken = tokens[endIndex];
      const spec = UNIT_SPECS[unitToken];
      return {
        qty: round3(num.value * spec.multiplier),
        unit: spec.baseUnit,
        rawQty: num.value,
        rawUnit: unitToken,
        remainingText: buildRemainingText(tokens, i, endIndex + 1),
      };
    }

    // Implied pao unit ("pao", "ek pao cheeni", "teen pao") -> Kg
    if (num.impliedPao) {
      return {
        qty: round3(num.value),
        unit: 'Kg',
        rawQty: round3(num.value / 0.25),
        rawUnit: 'pao',
        remainingText: buildRemainingText(tokens, i, endIndex),
      };
    }

    // Standalone Indian fraction words without explicit unit default to Pcs if integer or Kg if fractional weight
    // Wait: "sawa", "dedh", "dhai", "paune", "adha" without unit return numeric qty with unit 'Pcs'
    // unless caller supplies item's baseUnit.
    return {
      qty: round3(num.value),
      unit: 'Pcs',
      rawQty: num.value,
      remainingText: buildRemainingText(tokens, i, endIndex),
    };
  }

  return null;
}

/**
 * Converts a customer's rupee-amount request for loose goods (e.g. "₹50 ki cheeni" at ₹44/Kg)
 * into a 3-decimal base-unit quantity (`1.136 Kg`) while preserving the exact requested
 * line total (`₹50.00`).
 */
export function convertRupeeAmountToQty(
  rupees: number,
  pricePerBaseUnit: number,
  baseUnit: string,
): RupeeToQtyResult {
  if (!Number.isFinite(rupees) || rupees <= 0) {
    throw new RangeError(`Rupee amount must be a positive finite number, received: ${rupees}`);
  }
  if (!Number.isFinite(pricePerBaseUnit) || pricePerBaseUnit <= 0) {
    throw new RangeError(
      `Price per base unit must be a positive finite number, received: ${pricePerBaseUnit}`,
    );
  }
  const cleanUnit = baseUnit.trim();
  if (!cleanUnit) {
    throw new RangeError('baseUnit must be a non-empty string');
  }

  const lineTotal = round2(rupees);
  const exactQty = lineTotal / pricePerBaseUnit;
  const qty = round3(exactQty);

  return {
    qty,
    exactQty,
    unit: cleanUnit,
    rate: pricePerBaseUnit,
    lineTotal,
    displayQty: `${qty} ${cleanUnit}`,
  };
}
