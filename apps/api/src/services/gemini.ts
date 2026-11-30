import { z } from 'zod';
import {
  recommendForLine,
  type GlobalItemKnowledge,
  type ItemKnowledge,
  type LineRecommendation,
} from '@kirana/knowledge';
import { loadGeminiPricing, type GeminiPricingConfig } from '../config.js';
import { findUnreadSpans } from './voiceCoverage.js';
import { VOICE_PROMPT_EXAMPLES } from './voicePromptExamples.js';
import {
  analyzeSpokenPack,
  buildProvisionalInvoiceLine,
  buildStockItemFromLine,
  canonicalProvisionalUnit,
  cleanSpokenItemName,
  extractSpokenRate,
  fromPaise,
  inferPricingFromSpokenAmount,
  provisionalItemIdFor,
  matchCatalogItem,
  matchParty,
  transliterateDevanagari,
  parseIndianQuantity,
  canonicalPriceKey,
  phoneticSkeleton,
  reconcileKachaBillLines,
  reconcileQtyRateAmount,
  resolveUnitPrice,
  round2,
  suggestKiranaHsnGst,
  toBaseUnits,
  toPaise,
  type DraftBillStatus,
  type GlobalPriceBenchmark,
  type GstSlab,
  type InvoiceLineInput,
  type InvoiceVoucherType,
  type KachaBillLineInput,
  type KachaBillResult,
  type MatchDecision,
  type Party,
  type PaymentMode,
  type PricingInferenceResult,
  type Shop,
  type StockItem,
  type AlternateUnit,
} from '@kirana/shared';

// ---------------------------------------------------------------------------
// Public Service Types
// ---------------------------------------------------------------------------

export type BillImageMode = 'ORDER' | 'PURCHASE' | 'KACHA_BILL';

export interface GeminiServiceOptions {
  apiKey?: string;
  model?: string;
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
  /**
   * Optional hook called after each successful Gemini call that returned
   * `usageMetadata`. Not wired into any route; nothing is logged by default.
   */
  onUsage?: (usage: GeminiUsage) => void;
}

/** Token usage reported by Gemini for one generateContent call. */
export interface GeminiUsage {
  /** Shop whose parse made the call, when the caller passed a shop context. */
  shopId?: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Estimated cost in INR from the placeholder/configured price env vars. */
  estimatedCostInr: number;
}

/**
 * Estimates the INR cost of one call from token counts. Prices come from
 * GEMINI_PRICE_INPUT_PER_M_USD, GEMINI_PRICE_OUTPUT_PER_M_USD and USD_INR.
 * The defaults (0.10 / 0.40 USD per million tokens, 84 INR per USD) are
 * PLACEHOLDERS, not verified Google prices. The rate is currently flat across
 * models; `model` is kept so per-model pricing can be added without a signature change.
 */
export function estimateGeminiCostInr(
  model: string,
  promptTokens: number,
  outputTokens: number,
  pricing: GeminiPricingConfig = loadGeminiPricing(),
): number {
  void model;
  const usd =
    (promptTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (outputTokens / 1_000_000) * pricing.outputPerMillionUsd;
  return usd * pricing.usdInr;
}

export interface ShopCatalogContext {
  shop?: Pick<Shop, 'id' | 'name' | 'gstMode' | 'stateCode'>;
  items: readonly StockItem[];
  parties: readonly Party[];
  benchmarks?: readonly GlobalPriceBenchmark[];
  shopKnowledge?: readonly ItemKnowledge[];
  globalKnowledge?: readonly GlobalItemKnowledge[];
}

export interface VoiceOrderInput {
  audioBase64?: string;
  mimeType?: string;
  transcript?: string;
  text?: string;
  voucherTypeHint?: InvoiceVoucherType;
  invoiceDate?: string;
  /**
   * What is already on the counter bill, so the shopkeeper can refer back to it in a later
   * recording ("cheeni 3 kilo kar do", "maggi hata do").
   */
  currentCart?: CartContextLine[];
  /**
   * Counter app: never leave a heard item off the bill. Unknown names become new (provisional)
   * items and ambiguous names take the best match, all for the shopkeeper to review in the cart.
   * WhatsApp keeps this off and asks with buttons instead.
   */
  fillUnresolvedLines?: boolean;
}

export interface CartContextLine {
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
}

/** ADD = new line, SET = replace the qty/price of an item already said, REMOVE = drop it. */
export type VoiceLineAction = 'ADD' | 'SET' | 'REMOVE';

export interface BillImageInput {
  imageBase64?: string;
  mimeType?: string;
  mode: BillImageMode;
  caption?: string;
  /** Optional text/OCR lines used in offline dev/mock mode when GEMINI_API_KEY is unset. */
  fallbackText?: string;
  /** Optional pre-structured kacha lines for deterministic testing/dev fallback. */
  rawKachaLines?: KachaBillLineInput[];
  invoiceDate?: string;
}

export interface PartyCandidateSummary {
  partyId: string;
  partyName: string;
  score: number;
  matchedOn: string;
  phone?: string;
}

export interface ParsedPartyResolution {
  rawText: string;
  decision: MatchDecision;
  party?: Party;
  candidates: PartyCandidateSummary[];
  /** The customer's name as heard, cue words removed. Set whenever a name was heard, matched or not. */
  spokenName?: string;
}

export interface ItemCandidateSummary {
  itemId: string;
  itemName: string;
  score: number;
  matchedOn: string;
  sellingPrice: number;
  baseUnit: string;
}

export interface ParsedLineResolution {
  lineIndex: number;
  rawText: string;
  /** How this line changes the bill (corrections refer back to earlier lines or the cart). */
  action: VoiceLineAction;
  /** Item the action applies to (catalog id, or provisional `new_...` id). */
  targetItemId?: string;
  /** True when the item was not in the catalog and is billed as a new item. */
  isNewItem?: boolean;
  itemText?: string;
  status: MatchDecision;
  clarificationType?: 'ITEM_AMBIGUOUS' | 'PRICING_AMBIGUOUS' | 'UNKNOWN_ITEM';
  reason: string;
  matchedItem?: StockItem;
  draftLine?: InvoiceLineInput;
  itemCandidates: ItemCandidateSummary[];
  pricingInference?: PricingInferenceResult;
  spokenAmount?: number;
  parsedQty?: number;
  parsedUnit?: string;
  /** HSN/SAC code extracted from a wholesaler PURCHASE bill, if present. */
  extractedHsnCode?: string;
  /** GST slab (0|5|12|18|28|40) extracted from a wholesaler PURCHASE bill, if present. */
  extractedGstSlab?: GstSlab;
  /** Non-binding HSN hint for unknown items (never silently billed as Pakka GST). */
  suggestedHsnCode?: string;
  /** Non-binding GST slab hint for unknown items (never silently billed as Pakka GST). */
  suggestedGstSlab?: GstSlab;
  suggestedGstCategory?: string;
  suggestedGstConfidence?: 'HIGH' | 'MEDIUM';
  /** Suggested tax-inclusive rate (in rupees) from shop/global knowledge. */
  suggestedRate?: number;
  recommendationSource?: 'SHOP' | 'GLOBAL';
  recommendationReason?: string;
}

export interface AiParseResult {
  mode: 'VOICE' | BillImageMode;
  source: 'GEMINI' | 'FALLBACK';
  transcript: string;
  voucherType: InvoiceVoucherType;
  paymentMode: PaymentMode;
  invoiceDate: string;
  party: ParsedPartyResolution | null;
  lines: ParsedLineResolution[];
  /** Deterministically validated & base-unit-converted lines ready for `DraftBill`. */
  draftLines: InvoiceLineInput[];
  draftStatus: DraftBillStatus;
  needsClarification: boolean;
  estimatedTotal: number;
  kachaBillResult?: KachaBillResult;
  /** Date written on the slip (YYYY-MM-DD), or null when none was read. `invoiceDate` falls back to the request date. */
  invoiceDateRead?: string | null;
  /** Written payment mark on the slip, when one was read. */
  paymentCue?: 'PAID' | 'CREDIT';
  /** The model's JSON after schema validation, for the voice training log. Never sent to clients. */
  rawModelOutput?: unknown;
  /** Heard words no line used; the phone shows them as blocking "Not understood" rows. */
  unreadText: string[];
}

// ---------------------------------------------------------------------------
// Raw Gemini JSON Extraction Schema
// ---------------------------------------------------------------------------

/**
 * The AI's reply is read one field at a time (spec 4.2). A bad value becomes
 * empty; it never throws away the whole recording. A line with nothing usable
 * (no item, qty, rate or total) goes to `unreadText` with its `rawText`.
 */
export interface RawExtractedLine {
  rawText: string;
  itemText?: string | null;
  qty?: number | null;
  unit?: string | null;
  spokenAmount?: number | null;
  unitRate?: number | null;
  /** The unit the rate is per ("1 kilo kela 50 rupe" -> "Kg"), when the speaker said one. */
  rateUnit?: string | null;
  action?: VoiceLineAction | null;
  hsnCode?: string | null;
  gstSlab?: number | null;
}

export interface RawGeminiExtraction {
  transcript: string;
  voucherType?: InvoiceVoucherType;
  paymentMode?: PaymentMode;
  partyText?: string | null;
  partyGstin?: string | null;
  invoiceDate?: string | null;
  /** Written payment mark on a slip: paid/jama (PAID) or udhaar/baki (CREDIT); null when none. */
  paymentCue?: 'PAID' | 'CREDIT' | null;
  lines: RawExtractedLine[];
  /** Parts the AI heard but could not turn into a line ("Not understood" rows). */
  unreadText?: string[];
  /** The model's reply exactly as received (for the voice training log). */
  rawReply?: unknown;
}

const RAW_PAYMENT_MODES = ['CASH', 'UPI', 'CREDIT', 'MIXED'] as const;
const RAW_VOUCHER_TYPES = ['SALES', 'PURCHASE'] as const;
const RAW_PAYMENT_CUES = ['PAID', 'CREDIT'] as const;
const RAW_LINE_ACTIONS = ['ADD', 'SET', 'REMOVE'] as const;

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/** Numbers, or numeric strings such as "2". Anything else is null. */
function readNumber(value: unknown, min: 'positive' | 'nonnegative'): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return null;
  if (min === 'positive' ? n <= 0 : n < 0) return null;
  return n;
}

function readIsoDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function readEnum<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return (allowed as readonly string[]).includes(upper) ? (upper as T[number]) : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRawLine(raw: unknown, unreadText: string[]): RawExtractedLine | null {
  if (!isPlainObject(raw)) return null;
  const rawText = readText(raw.rawText) ?? '';
  const line: RawExtractedLine = {
    rawText,
    itemText: readText(raw.itemText),
    qty: readNumber(raw.qty, 'positive'),
    unit: readText(raw.unit),
    spokenAmount: readNumber(raw.spokenAmount, 'positive'),
    unitRate: readNumber(raw.unitRate, 'nonnegative'),
    rateUnit: readText(raw.rateUnit),
    action: readEnum(raw.action, RAW_LINE_ACTIONS),
    hsnCode: readText(raw.hsnCode),
    gstSlab: readNumber(raw.gstSlab, 'nonnegative'),
  };
  if (
    line.itemText === null &&
    line.qty === null &&
    line.spokenAmount === null &&
    line.unitRate === null
  ) {
    if (rawText) unreadText.push(rawText);
    return null;
  }
  return line;
}

/**
 * Reads the model's JSON reply field by field. Never throws for an object input;
 * a non-object input gives an empty extraction.
 */
export function readGeminiExtraction(json: unknown): RawGeminiExtraction {
  const source = isPlainObject(json) ? json : {};
  const unreadText: string[] = [];
  const lines: RawExtractedLine[] = [];
  if (Array.isArray(source.lines)) {
    for (const raw of source.lines) {
      const line = readRawLine(raw, unreadText);
      if (line) lines.push(line);
    }
  }
  if (Array.isArray(source.unreadText)) {
    for (const value of source.unreadText) {
      const text = readText(value);
      if (text) unreadText.push(text);
    }
  }
  return {
    transcript: readText(source.transcript) ?? '',
    voucherType: readEnum(source.voucherType, RAW_VOUCHER_TYPES) ?? undefined,
    paymentMode: readEnum(source.paymentMode, RAW_PAYMENT_MODES) ?? undefined,
    partyText: readText(source.partyText),
    partyGstin: readText(source.partyGstin),
    invoiceDate: readIsoDate(source.invoiceDate),
    paymentCue: readEnum(source.paymentCue, RAW_PAYMENT_CUES),
    lines,
    unreadText,
  };
}

// ---------------------------------------------------------------------------
// Internal Helpers: Benchmarks, Mewari Normalization, Fallback Parsing
// ---------------------------------------------------------------------------

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

const GENERIC_CASH_PARTY_RE =
  /^(?:cash|nakad|nakhad|walk[- ]?in|counter|customer|grahak|none|null|n\/a)$/i;

const CREDIT_HINT_RE =
  /\b(?:khata|khate|udhaar|udhar|baaki|baki|credit|account\s+mein|likh\s+(?:do|lo|dena))\b|खात[ेा]|उधार|बाकी/i;

const UPI_HINT_RE =
  /\b(?:upi|phonepe|phone\s*pay|gpay|google\s*pay|paytm|online|qr|scan)\b|यूपीआई/i;

const PURCHASE_HINT_RE =
  /\b(?:purchase|kharid|kharida|stock\s*in|maal\s+aaya|wholesaler|distributor|supplier\s+bill|inward)\b|खरीद/i;

const EXPLICIT_UNIT_TOKEN_RE =
  /\b(?:kg|kgs|kilo|kilos|kilogram|g|gm|gms|grm|gram|grams|chhatak|chhatank|chatak|pao|pav|paav|l|lt|ltr|ltrs|litre|liter|ml|darjan|dozen|doz|nag|pc|pcs|piece|pieces|nos|packet|packets|pkt|pkts|pack|packs|thaili|theli|pudiya|pouch|dabba|dibba|box|boxes|peti|tin|bori|bora|katta|bag|bags)\b|किलो|ग्राम|पाव|छटांक|लीटर|मिली|दर्जन|पीस|नग|पैकेट|थैली|डब्बा|पेटी|बोरी|कट्टा/i;

const EXPLICIT_RUPEE_RE =
  /₹|\/-|\b(?:rs\.?|inr|rupee|rupees|rupaye|rupay|rupya|rupiya|rupiye)\b|रुपये|रुपए|रुपया|रु\b/i;

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function findBenchmarkForItem(
  item: StockItem,
  benchmarks: readonly GlobalPriceBenchmark[] = [],
): GlobalPriceBenchmark | undefined {
  if (benchmarks.length === 0) return undefined;
  if (item.barcode) {
    const bc = item.barcode.trim().toLowerCase();
    const byBarcode = benchmarks.find(
      (b) => b.barcode && b.barcode.trim().toLowerCase() === bc,
    );
    if (byBarcode) return byBarcode;
  }
  const itemSkel = phoneticSkeleton(item.name);
  return benchmarks.find(
    (b) =>
      phoneticSkeleton(b.canonicalKey) === itemSkel &&
      b.unit.trim().toLowerCase() === item.baseUnit.trim().toLowerCase(),
  );
}

/**
 * Normalizes Mewari / Marwari postpositions (`ra`, `ri`, `re`, `रा`, `री`, `रे`) into
 * standard Hindi (`ki`) right after rupee/quantity terms so `@kirana/shared`'s
 * `parseIndianQuantity` strips them cleanly (e.g. `"pachas rupiya ri cheeni"` -> `"cheeni"`).
 */
function normalizeMewariQuantityText(text: string): string {
  return text
    .replace(
      /(\b(?:rs\.?|rupiya|rupiye|rupaye|rupay|rupya|rupees?|pao|kilo|kg|ltr|litre|gram|gm|darjan|box|peti|pkt|packet)\b|₹|\/-|रुपया|रुपये|पाव|किलो)\s+(?:ri|ra|re|री|रा|रे)\b/gi,
      '$1 ki',
    )
    .replace(/\b(?:de\s+do|dedo|dena|chahiye|bhej\s+do|add\s+karo|kar\s+do|दे\s*दो|देना)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMewariLinkers(text: string): string {
  return text
    .replace(/^(?:for|of|ri|ra|re|ki|ka|ke|ko|ne|री|रा|रे|की|का|के)\s+/i, '')
    .replace(/\s+(?:ri|ra|re|ki|ka|ke|ko|ne|री|रा|रे|की|का|के)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * What the model sees of the shop: item names and aliases, as a spelling hint only. No prices,
 * units, packs, customers or GSTINs. Those are app decisions (spec 4.1).
 */
function buildCompactCatalogSummary(ctx: ShopCatalogContext): {
  items: Array<{ name: string; aliases: string[] }>;
} {
  const items = ctx.items.map((item) => ({
    name: item.name,
    aliases: item.aliases.slice(0, 8),
  }));
  return { items };
}

// ---------------------------------------------------------------------------
// Deterministic Offline Hindi / Mewari Fallback Parser
// ---------------------------------------------------------------------------

/** True when the spoken words could be a catalog item: an item always wins over a party. */
function looksLikeCatalogItem(
  text: string,
  items: readonly StockItem[] | undefined,
  parties?: readonly Party[],
): boolean {
  if (!items || items.length === 0) return false;
  // The item matcher proposes weak CLARIFY candidates for almost any word; only a plausible
  // item name (auto-match strength) counts as "this is an item".
  const match = matchCatalogItem(text, items);
  const itemLike = match.decision === 'AUTO_MATCH' || match.candidates.some((c) => c.score >= 0.7);
  if (!itemLike) return false;
  // An item only sounds like the word ("Suresh" ~ "Saras Desi Ghee") while a party matches it
  // strongly: that word is the customer, not a line. Exact, alias or whole-word item matches win.
  if (!parties || parties.length === 0) return true;
  if (matchesItemByWords(text, items)) return true;
  return !partyMatchesStrongly(text, parties);
}

/** Lowercase words of a spoken name, without punctuation. */
function spokenWords(text: string): string[] {
  return normalizePartyKey(text).split(' ').filter(Boolean);
}

/** True when the words are an exact name, alias, or every word appears exactly in an item label. */
function matchesItemByWords(text: string, items: readonly StockItem[]): boolean {
  const words = spokenWords(text);
  if (words.length === 0) return false;
  const key = words.join(' ');
  return items.some((item) => {
    const labels = [item.name, item.tallyName, ...item.aliases]
      .filter((l): l is string => Boolean(l))
      .map((l) => spokenWords(l));
    return labels.some((label) => label.join(' ') === key) ||
      labels.some((label) => words.every((w) => label.includes(w)));
  });
}

/** A party matches strongly: auto-match, or a score >= AUTO_PARTY_SCORE for the name or an alias. */
function partyMatchesStrongly(text: string, parties: readonly Party[]): boolean {
  const { name } = stripPartyLabels(text);
  const match = matchParty(name, parties);
  if (!match.bestMatch) return false;
  const bestScore = match.candidates.find((c) => c.item === match.bestMatch)?.score ?? 0;
  return match.decision === 'AUTO_MATCH' || bestScore >= AUTO_PARTY_SCORE;
}

/**
 * Words that say "this is the customer" in front of a name: "customer Ramesh Sharma",
 * "grahak: Ramesh", "party Ramesh", "for Ramesh". Only leading words are stripped.
 */
const PARTY_LABEL_PREFIX_RE =
  /^(?:customer\s+name|party\s+name|customer|party|grahak|ग्राहक|naam\s+se|naam|for)\s*[:\-]?\s+/iu;
const PARTY_LABEL_SUFFIX_RE =
  /\s+(?:ke\s+naam(?:\s+se)?|ka\s+naam|naam\s+se|customer\s+name|party\s+name)$/iu;

/** Removes a leading party label or a trailing "ke naam" phrase; reports whether one was present. */
function stripPartyLabels(text: string): { name: string; labelled: boolean } {
  let name = text.trim();
  let labelled = false;
  const prefix = name.match(PARTY_LABEL_PREFIX_RE);
  if (prefix) {
    name = name.slice(prefix[0].length).trim();
    labelled = true;
  }
  const suffix = name.match(PARTY_LABEL_SUFFIX_RE);
  if (suffix) {
    name = name.slice(0, suffix.index).trim();
    labelled = true;
  }
  return { name, labelled };
}

function isPlausiblePartyPhrase(
  candidate: string,
  parties: readonly Party[],
  items?: readonly StockItem[],
  options: { allowGenericCash?: boolean } = {},
): boolean {
  const clean = candidate.trim();
  if (!clean || !/\p{L}/u.test(clean)) return false;
  if (/\d/.test(clean)) return false;
  if (EXPLICIT_UNIT_TOKEN_RE.test(clean)) return false;
  if (EXPLICIT_RUPEE_RE.test(clean)) return false;
  if (!options.allowGenericCash && GENERIC_CASH_PARTY_RE.test(clean)) return false;
  if (looksLikeCatalogItem(clean, items, parties)) return false;
  return true;
}

function extractPartyAndCleanUtterance(
  text: string,
  parties: readonly Party[],
  items?: readonly StockItem[],
): { partyText: string | null; cleanedText: string } {
  let working = text.trim();
  let partyText: string | null = null;

  // Pattern 1: "... shrma ji ra khata mein" / "Ramesh ke khate mein likh do"
  const khataPattern =
    /(?:^|[,\n;]|\baur\b|\band\b)\s*([^,\n;]+?)\s+(?:ra|ri|re|ke|ka|ki|रा|री|रे|के|का|की)\s+(?:khata|khate|account|naam|bill|खाता|खाते)\s*(?:mein|me|m|par|pe|में)?(?:\s+(?:likh\s*(?:do|lo|dena)?|daal\s*(?:do|de)?|jod\s*(?:do|de)?|add\s*karo?))?/i;
  const khataMatch = working.match(khataPattern);
  if (khataMatch) {
    const candidate = khataMatch[1]
      .replace(/\b(?:udhaar|udhar|baaki|cash|upi|bill|banao|de\s+do)\b/gi, '')
      .trim();
    if (candidate && !/\d/.test(candidate) && !looksLikeCatalogItem(candidate, items, parties)) {
      partyText = candidate;
      working = working.replace(khataMatch[0], ' ').trim();
    }
  }

  // Pattern 1b: the name just before the cue, with no comma: "cheeni 2 kilo Ramesh ji ke khate mein".
  // Only the last 1-2 words are considered, and only when they are a plausible customer.
  if (!partyText) {
    // Two words first ("Ramesh ji"), then one ("Suresh"), so a quantity before the name is not part of it.
    const cueTail = /\s+(?:ra|ri|re|ke|ka|ki|रा|री|रे|के|का|की)\s+(?:khata|khate|khaate|account|naam|खाता|खाते)\s*(?:mein|me|m|par|pe|में)?\s*$/iu;
    for (const width of [/(\S+\s+\S+)/, /(\S+)/]) {
      const tailMatch = working.match(new RegExp(`${width.source}${cueTail.source}`, 'iu'));
      if (!tailMatch) continue;
      const candidate = tailMatch[1].trim();
      if (/\d/.test(candidate) || looksLikeCatalogItem(candidate, items, parties)) continue;
      // The cue ("ke khate mein") is unambiguous, so it always leaves the item text. The name goes
      // to the party resolver, which sets it only when it is a strong match and otherwise suggests it.
      partyText = candidate;
      working = working.slice(0, tailMatch.index).trim();
      break;
    }
  }

  // Pattern 2: Explicit "Party: <name>" / "Customer <name>" / "Grahak <name>" / "Supplier <name>"
  if (!partyText) {
    const labelMatch = working.match(
      /(?:^|[,\n;])\s*(?:customer\s+name|party\s+name|naam|party|customer|grahak|ग्राहक|supplier|buyer|name)\s*(?:[:\-]\s*|\s+)([^,\n;]+)/iu,
    );
    if (
      labelMatch &&
      isPlausiblePartyPhrase(labelMatch[1], parties, items, { allowGenericCash: true })
    ) {
      partyText = labelMatch[1].trim();
      working = working.replace(labelMatch[0], ' ').trim();
    }
  }

  // Pattern 2b: Segment "for <name>", "ke liye <name>", "ke naam <name>" or "<name> ke liye/ke naam"
  if (!partyText) {
    const forPrefixMatch = working.match(
      /(?:^|[,\n;]|\baur\b|\band\b)\s*(?:for|ke\s+liye|ke\s+naam(?:\s+se)?|के\s+लिए|के\s+नाम(?:\s+से)?)\s+([^,\n;]+)/iu,
    );
    if (forPrefixMatch && isPlausiblePartyPhrase(forPrefixMatch[1], parties, items)) {
      partyText = forPrefixMatch[1].trim();
      working = working.replace(forPrefixMatch[0], ' ').trim();
    }
  }

  if (!partyText) {
    const forSuffixMatch = working.match(
      /(?:^|[,\n;]|\baur\b|\band\b)\s*([^,\n;]+?)\s+(?:ke\s+liye|ke\s+naam(?:\s+se)?|ka\s+naam|के\s+लिए|के\s+नाम(?:\s+से)?|का\s+नाम)(?=\s*(?:$|[,\n;]))/iu,
    );
    if (forSuffixMatch && isPlausiblePartyPhrase(forSuffixMatch[1], parties, items)) {
      partyText = forSuffixMatch[1].trim();
      working = working.replace(forSuffixMatch[0], ' ').trim();
    }
  }

  // Pattern 2c: "<Name> customer name" / "<Name> party name" / "<Name> naam se" ending a clause
  if (!partyText) {
    const cueSuffixMatch = working.match(
      /(?:^|[,\n;])\s*([^,\n;]+?)\s+(?:customer\s+name|party\s+name|naam\s+se)(?=\s*(?:$|[,\n;]))/iu,
    );
    if (cueSuffixMatch && isPlausiblePartyPhrase(cueSuffixMatch[1], parties, items)) {
      partyText = cueSuffixMatch[1].trim();
      working = working.replace(cueSuffixMatch[0], ' ').trim();
    }
  }

  // Pattern 3: Leading "<Name> ko <qty/item>" (e.g. "Ramesh bhaiya ko 2 kg atta")
  if (!partyText) {
    const koMatch = working.match(
      /^([a-zA-Z\u0900-\u097F.\s]{2,40}?)\s+(?:ko|ne|को)\s+(?=\d|₹|ek|do|teen|char|paanch|adha|pao|sawa|dedh|dhai|pachas|sau|एक|दो|तीन|चार|पांच|आधा|पाव)/i,
    );
    if (koMatch) {
      const candidate = koMatch[1].trim();
      const matched = matchParty(candidate, parties);
      if (
        !looksLikeCatalogItem(candidate, items, parties) &&
        (matched.decision !== 'UNKNOWN' || /\b(?:ji|bhaiya|bhai|seth|traders|store|mart)\b/i.test(candidate))
      ) {
        partyText = candidate;
        working = working.slice(koMatch[0].length).trim();
      }
    }
  }

  // Clean up standalone payment mode trailing words
  working = working
    .replace(/\b(?:udhaar|udhar|baaki|baki|credit|nakad|cash|upi|phonepe|gpay|paytm)\b/gi, ' ')
    .replace(/\b(?:likh\s*(?:do|lo|dena)|de\s+do|dedo|bill\s+banao|banao|chahiye)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { partyText, cleanedText: working };
}

const REMOVE_PHRASE_RE =
  /\s*(?:\b(?:hata\s*(?:do|de|dena|diya|dijiye)|hatao|nikal\s*(?:do|de|dena)|nikalo|cancel(?:\s*karo?)?|remove|rehne\s*do|rahne\s*do|mat\s*(?:do|dena|dalo|daalo))\b|हटा\s*(?:दो|दे|दीजिए)|निकाल\s*(?:दो|दे)|रहने\s*दो|मत\s*(?:दो|डालो)|नहीं\s*चाहिए)\s*/giu;
const TRAILING_NO_RE = /\s+(?:nahi|nahin|nhi|नहीं)\s*$/iu;
const SET_SUFFIX_RE = /\s+(?:(?:kar|kr)\s*(?:do|de|dena|dijiye|dijie)|karo|कर\s*(?:दो|दे|दीजिए))\s*$/iu;
const CORRECTION_PREFIX_RE =
  /^(?:(?:nahi|nahin|nhi|na|galat|sorry|matlab|balki|nahi\s+nahi|नहीं|गलत|मतलब)[\s,.!।-]*)+/iu;
const INSTEAD_OF_RE = /\b\d+(?:\.\d+)?\s*(?:[a-z]+\s+)?(?:ki|ke|की|के)\s+(?:jagah|jagha|जगह)\s+/iu;

/**
 * Spots spoken corrections in one comma/aur-separated segment and strips the correction words.
 * REMOVE: "maggi hata do", "tel cancel", "sabun nahi". SET: "cheeni 3 kilo kar do",
 * "atta 2 ki jagah 5", "nahi, 3 kilo".
 */
export function detectSpokenCorrection(segment: string): {
  text: string;
  action?: VoiceLineAction;
  onlyCorrectionWords: boolean;
} {
  let text = segment.trim();
  let action: VoiceLineAction | undefined;

  if (REMOVE_PHRASE_RE.test(text) || TRAILING_NO_RE.test(text)) {
    action = 'REMOVE';
    text = text.replace(REMOVE_PHRASE_RE, ' ').replace(TRAILING_NO_RE, ' ');
  }
  REMOVE_PHRASE_RE.lastIndex = 0;

  if (!action && CORRECTION_PREFIX_RE.test(text)) {
    action = 'SET';
    text = text.replace(CORRECTION_PREFIX_RE, '');
  }
  if (!action && INSTEAD_OF_RE.test(text)) {
    action = 'SET';
    text = text.replace(INSTEAD_OF_RE, ' ');
  }
  if (!action && SET_SUFFIX_RE.test(text)) {
    action = 'SET';
    text = text.replace(SET_SUFFIX_RE, ' ');
  }
  text = text.replace(/\s+/g, ' ').trim();
  return { text, ...(action ? { action } : {}), onlyCorrectionWords: Boolean(action) && !text };
}

/** A length/size word after a number: 16 mm, 2 inch, 3 ft, 10 cm. */
const DIMENSION_RE = /\b\d+(?:\.\d+)?\s*(?:mm|cm|inch|inches|ft|feet|m)\b/i;

/**
 * A pack size, the item, then a count of packs: "500 ml oil 2 bottle" = 2 bottles of 500 ml oil.
 * The size stays in the product name; the count is the quantity.
 */
const PACK_SIZE_THEN_COUNT_RE =
  /^\s*(\d+(?:\.\d+)?\s*(?:kgs|kg|kilos|kilo|grams|gram|gms|gm|g|ltrs|ltr|litres|litre|liters|liter|ml|l)\b)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+(?:bottles?|packets?|pkts?|packs?|pouch(?:es)?|tins?|dabba|dibba|boxes|box|bags?)\s*$/i;

function parseSingleFallbackLine(
  rawSegment: string,
  items: readonly StockItem[],
): RawExtractedLine | null {
  const original = rawSegment.trim();
  if (!original) return null;

  // Sizes such as "16 mm area", "12 mm": the number is a dimension, not a quantity. The size stays in
  // the product name and the line is flagged for the owner to check (the quantity is not known).
  const dimension = DIMENSION_RE.exec(original);
  if (dimension && !/\b(?:kg|kilo|gram|gm|g|ml|ltr|l|litre|liter|pcs|pc|packet|pkt|box|bag|bottle|dozen|darjan)\b/i.test(original)) {
    return {
      rawText: original,
      itemText: original.replace(/\s+/g, ' ').trim(),
      qty: 1,
      unit: null,
      spokenAmount: null,
      unitRate: null,
    };
  }

  const normalized = normalizeMewariQuantityText(original);
  if (!normalized) return null;

  const sizeThenCount = PACK_SIZE_THEN_COUNT_RE.exec(normalized);
  if (sizeThenCount) {
    const count = Number(sizeThenCount[3]);
    if (count > 0) {
      return {
        rawText: original,
        itemText: `${sizeThenCount[1]} ${sizeThenCount[2]}`.replace(/\s+/g, ' ').trim(),
        qty: count,
        unit: null,
        spokenAmount: null,
        unitRate: null,
      };
    }
  }

  // Per-unit rate ("kaju 250 gram 1000 rupaye kilo", "chawal 3 kilo, 60 rupees per kg"): the number is
  // a rate, not an amount, and the rate words stay out of the name. The rest is parsed as usual.
  const spokenRate = extractSpokenRate(normalized);
  if (spokenRate) {
    const inner = spokenRate.remainingText
      ? parseSingleFallbackLine(spokenRate.remainingText, items)
      : null;
    if (!inner) {
      // Rate-only segment ("60 rupees per kg" after a comma): deterministicParseTextOrder attaches it to the line before.
      return {
        rawText: original,
        itemText: null,
        qty: null,
        unit: spokenRate.perUnit ?? null,
        spokenAmount: null,
        unitRate: spokenRate.rate,
      };
    }
    return {
      ...inner,
      rawText: original,
      unit: inner.unit ?? spokenRate.perUnit ?? null,
      spokenAmount: inner.spokenAmount === spokenRate.rate ? null : inner.spokenAmount,
      unitRate: spokenRate.rate,
    };
  }

  // Case 1: Explicit rupee phrase ("pachas rupiya ri cheeni", "₹50 ki cheeni", "290/- tel")
  if (EXPLICIT_RUPEE_RE.test(normalized)) {
    const pq = parseIndianQuantity(normalized);
    if (pq && pq.rupeeAmount !== undefined) {
      const itemText = stripMewariLinkers(pq.remainingText) || null;
      return {
        rawText: original,
        itemText,
        qty: null,
        unit: null,
        spokenAmount: pq.rupeeAmount,
        unitRate: null,
      };
    }
  }

  // Case 2: Explicit unit token ("2 packet forchun tel", "ek pao cheeni", "500gm atta", "1 box parle g")
  if (EXPLICIT_UNIT_TOKEN_RE.test(normalized)) {
    const pq = parseIndianQuantity(normalized);
    if (pq && pq.qty > 0 && pq.unit !== 'INR') {
      const itemText = stripMewariLinkers(pq.remainingText) || null;
      return {
        rawText: original,
        itemText,
        qty: pq.qty,
        unit: pq.rawUnit ? pq.unit : null,
        spokenAmount: null,
        unitRate: null,
      };
    }
  }

  // Case 3: Trailing bare number with NO unit (e.g. "item A 1950", "forchun tel 290", "parle g 2")
  const devNormalized = normalized.replace(/[०-९]/g, (c) =>
    String(c.charCodeAt(0) - 0x0966),
  );
  const trailingMatch = devNormalized.match(/^(.+?)\s+(\d[\d,]*(?:\.\d+)?)$/);
  if (trailingMatch) {
    const itemPart = stripMewariLinkers(trailingMatch[1]);
    const numVal = Number(trailingMatch[2].replace(/,/g, ''));
    if (itemPart && Number.isFinite(numVal) && numVal > 0) {
      const itemMatch = matchCatalogItem(itemPart, items);
      const refPrice = itemMatch.bestMatch?.sellingPrice ?? 0;
      const isLikelyAmount =
        (refPrice > 0 && numVal >= refPrice * 0.5) ||
        (refPrice === 0 && numVal >= 10) ||
        numVal >= 20;

      if (isLikelyAmount) {
        return {
          rawText: original,
          itemText: itemPart,
          qty: null,
          unit: null,
          spokenAmount: round2(numVal),
          unitRate: null,
        };
      }
      return {
        rawText: original,
        itemText: itemPart,
        qty: numVal,
        unit: null,
        spokenAmount: null,
        unitRate: null,
      };
    }
  }

  // Case 4: Leading quantity without explicit unit ("2 forchun tel", "ek parle g")
  const pq = parseIndianQuantity(normalized);
  if (pq && pq.qty > 0 && pq.unit !== 'INR') {
    const itemText = stripMewariLinkers(pq.remainingText);
    if (itemText) {
      return {
        rawText: original,
        itemText,
        qty: pq.qty,
        unit: pq.rawUnit ? pq.unit : null,
        spokenAmount: null,
        unitRate: null,
      };
    }
  }

  // Case 5: Plain item mention without qty ("fortune tel" -> qty 1)
  if (/[a-zA-Z\u0900-\u097F]/.test(normalized)) {
    return {
      rawText: original,
      itemText: stripMewariLinkers(normalized),
      qty: 1,
      unit: null,
      spokenAmount: null,
      unitRate: null,
    };
  }

  return null;
}

function deterministicParseTextOrder(
  text: string,
  ctx: ShopCatalogContext,
  voucherTypeHint?: InvoiceVoucherType,
  invoiceDate?: string,
): RawGeminiExtraction {
  const voucherType: InvoiceVoucherType =
    voucherTypeHint ?? (PURCHASE_HINT_RE.test(text) ? 'PURCHASE' : 'SALES');
  const paymentMode: PaymentMode = CREDIT_HINT_RE.test(text)
    ? 'CREDIT'
    : UPI_HINT_RE.test(text)
      ? 'UPI'
      : 'CASH';

  const { partyText, cleanedText } = extractPartyAndCleanUtterance(text, ctx.parties, ctx.items);

  const rawSegments = cleanedText
    .split(/(?:\r?\n|[,;+]|\s+(?:aur|and|और|अने|तथा)\s+)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const lines: RawExtractedLine[] = [];
  let detectedParty = partyText;
  let correctionPending = false;

  for (const rawSeg of rawSegments) {
    const correction = detectSpokenCorrection(rawSeg);
    if (correction.onlyCorrectionWords) {
      // "..., nahi nahi, 3 kilo" -> the next segment corrects the previous one
      correctionPending = true;
      continue;
    }
    const seg = correction.text;
    const action: VoiceLineAction =
      correction.action ?? (correctionPending ? 'SET' : 'ADD');
    correctionPending = false;

    // If no party detected yet and segment has no digits/qty/units, check if it's purely a party reference
    if (
      !detectedParty &&
      !/\d/.test(seg) &&
      !EXPLICIT_UNIT_TOKEN_RE.test(seg) &&
      !EXPLICIT_RUPEE_RE.test(seg)
    ) {
      const partyProbe = matchParty(seg, ctx.parties);
      if (partyProbe.decision !== 'UNKNOWN' && !looksLikeCatalogItem(seg, ctx.items, ctx.parties)) {
        detectedParty = seg;
        continue;
      }
    }

    const parsed = parseSingleFallbackLine(seg, ctx.items);
    if (parsed && !parsed.itemText && typeof parsed.unitRate === 'number' && lines.length > 0) {
      // "chawal 3 kilo, 60 rupees per kg": a rate-only segment prices the line just before it
      const prev = lines[lines.length - 1]!;
      lines[lines.length - 1] = {
        ...prev,
        unitRate: parsed.unitRate,
        unit: prev.unit ?? parsed.unit,
        spokenAmount: prev.spokenAmount === parsed.unitRate ? null : prev.spokenAmount,
      };
      continue;
    }
    if (parsed) {
      // "nahi, 3 kilo" names no item: it corrects the line just before it
      const itemText = parsed.itemText || (action !== 'ADD' ? lines.at(-1)?.itemText : null);
      lines.push({ ...parsed, itemText: stripTrailingPackPhrase(itemText ?? null), action });
    } else if (action === 'REMOVE' && seg) {
      lines.push({ rawText: rawSeg, itemText: seg, qty: null, unit: null, spokenAmount: null, unitRate: null, action });
    }
  }

  return {
    transcript: text.trim(),
    voucherType,
    paymentMode,
    partyText: detectedParty,
    invoiceDate: invoiceDate ?? todayIsoDate(),
    lines,
  };
}

function parseFallbackKachaTextToLines(text: string): KachaBillLineInput[] {
  const rawLines = text
    .split(/\r?\n|,|;/)
    .map((s) => s.trim())
    .filter(Boolean);

  const result: KachaBillLineInput[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const devNorm = raw.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966));

    // Skip summary lines like "Total 560"
    if (/^(?:total|grand\s*total|kul|कुल)\b/i.test(devNorm)) continue;

    // Extract rightmost numeric amount (supporting ₹50, 220/-, Rs. 1,950)
    const amtMatch = devNorm.match(
      /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:\/-|rs\.?|rupaye|rupiya)?\s*$/i,
    );
    if (!amtMatch) continue;

    const amount = Number(amtMatch[1].replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const beforeAmt = devNorm.slice(0, amtMatch.index).trim();
    const cleanedItem = beforeAmt
      .replace(/₹/g, ' ')
      .replace(/\b(?:rs\.?|inr|rupaye|rupiya|rupees?)\b/gi, ' ')
      .replace(/[-:=–—]+$/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    let itemText: string | undefined;
    let qty: number | undefined;
    let unit: string | undefined;

    if (cleanedItem && /[a-zA-Z\u0900-\u097F]/.test(cleanedItem)) {
      if (EXPLICIT_UNIT_TOKEN_RE.test(cleanedItem)) {
        const pq = parseIndianQuantity(normalizeMewariQuantityText(cleanedItem));
        if (pq && pq.qty > 0 && pq.unit !== 'INR') {
          qty = pq.qty;
          unit = pq.rawUnit ? pq.unit : undefined;
          itemText = stripMewariLinkers(pq.remainingText) || cleanedItem;
        } else {
          itemText = cleanedItem;
        }
      } else {
        itemText = cleanedItem;
      }
    }

    result.push({
      lineId: `kacha_${i + 1}`,
      rawText: raw,
      ...(itemText ? { itemText } : {}),
      ...(qty !== undefined ? { qty } : {}),
      ...(unit !== undefined ? { unit } : {}),
      amount: round2(amount),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Deterministic Post-Processing Engine (shared by Gemini + Fallback!)
// ---------------------------------------------------------------------------

/** Spoken cue words that say "this is a customer / khata" (Latin and Devanagari). */
const PARTY_CUE_RE =
  /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|खाता|खाते|उधार|नाम|जी|ग्राहक)(?![\p{L}\p{M}])/iu;

/** "for Ramesh" at the start of a spoken clause is a customer cue ("for" alone is not). */
const PARTY_CLAUSE_FOR_RE = /(?:^|[,;\n])\s*for\s+\p{L}/iu;

function normalizePartyKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

const AUTO_PARTY_SCORE = 0.85;
/** Party look-alikes below this score are dropped from the suggestions (the spokenName is kept). */
const MIN_PARTY_CANDIDATE_SCORE = 0.6;

/**
 * Resolves the party named in a bill.
 * - Without `requireCue` (printed purchase bills) the matcher's own decision is used.
 * - With `requireCue` (spoken or typed orders) a party is AUTO_MATCH only when the score is strong
 *   AND the utterance has a cue word (khata, ji, bhai, ...) or the spoken name equals the party's
 *   name or alias exactly. Anything else is returned as a CLARIFY suggestion with candidates and
 *   no `party`, so it is never auto-set (a wrong customer means wrong udhaar).
 * - A spoken word that is also a catalog item, or equals a line's item text, is never a party.
 */
function resolvePartyDeterministically(
  partyText: string | null | undefined,
  parties: readonly Party[],
  options: {
    utterance?: string;
    lineItemTexts?: readonly string[];
    items?: readonly StockItem[];
    requireCue?: boolean;
  } = {},
): ParsedPartyResolution | null {
  const stripped = stripPartyLabels(partyText?.trim() ?? '');
  const clean = stripped.name;
  if (!clean || GENERIC_CASH_PARTY_RE.test(clean)) return null;

  const key = normalizePartyKey(clean);
  if ((options.lineItemTexts ?? []).some((t) => normalizePartyKey(t) === key)) return null;
  // Only an exact item name, alias or whole-word item label blocks the party. A fuzzy item
  // look-alike ("Amni" ~ some item) must not swallow the customer's name: it stays the spoken name.
  if (options.items && matchesItemByWords(clean, options.items)) return null;

  const match = matchParty(clean, parties);
  // Weak look-alikes (score below MIN_PARTY_CANDIDATE_SCORE) are not offered to the shopkeeper.
  const kept = match.candidates.filter((c) => c.score >= MIN_PARTY_CANDIDATE_SCORE);
  if (kept.length === 0) {
    return { rawText: clean, decision: 'UNKNOWN', candidates: [], spokenName: clean };
  }
  const candidates = kept.map((c) => ({
    partyId: c.item.id,
    partyName: c.item.name,
    score: c.score,
    matchedOn: c.matchedOn,
    ...(c.item.phone ? { phone: c.item.phone } : {}),
  }));
  const best = match.bestMatch && kept.some((c) => c.item === match.bestMatch) ? match.bestMatch : undefined;
  const decision = best ? match.decision : 'CLARIFY';

  if (!options.requireCue) {
    return {
      rawText: clean,
      spokenName: clean,
      decision,
      ...(best ? { party: best } : {}),
      candidates,
    };
  }

  const bestScore = best ? (kept.find((c) => c.item === best)?.score ?? 0) : 0;
  const strong = match.decision === 'AUTO_MATCH' && best !== undefined && bestScore >= AUTO_PARTY_SCORE;
  const utterance = options.utterance ?? '';
  const cued = stripped.labelled || PARTY_CUE_RE.test(utterance) || PARTY_CLAUSE_FOR_RE.test(utterance);
  const exactName =
    best !== undefined &&
    [best.name, best.tallyName, ...best.aliases].some((n) => Boolean(n) && normalizePartyKey(n) === key);

  if (best && strong && (cued || exactName)) {
    return { rawText: clean, decision: 'AUTO_MATCH', party: best, candidates, spokenName: clean };
  }
  return { rawText: clean, decision: 'CLARIFY', candidates, spokenName: clean };
}

function normalizeExtractedHsn(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/[^0-9A-Za-z]/g, '');
  return cleaned.length >= 2 ? cleaned : undefined;
}

function normalizeExtractedGstSlab(raw?: number | null): GstSlab | undefined {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return undefined;
  const rounded = Math.round(raw);
  if (rounded === 0 || rounded === 5 || rounded === 12 || rounded === 18 || rounded === 28 || rounded === 40) {
    return rounded;
  }
  return undefined;
}

function buildInvoiceLineInputFromItem(params: {
  item: StockItem;
  qty: number;
  unit: string;
  conversionFactor: number;
  baseQty: number;
  rate: number;
  overrideLineTotal?: number;
  extractedHsnCode?: string;
  extractedGstSlab?: GstSlab;
}): InvoiceLineInput {
  const {
    item,
    qty,
    unit,
    conversionFactor,
    baseQty,
    rate,
    overrideLineTotal,
    extractedHsnCode,
    extractedGstSlab,
  } = params;
  const hsnCode = extractedHsnCode ?? item.hsnCode;
  const gstSlab = extractedGstSlab ?? item.gstSlab;
  return {
    itemId: item.id,
    itemName: item.name,
    tallyItemName: item.tallyName,
    ...(hsnCode ? { hsnCode } : {}),
    qty,
    unit,
    conversionFactor,
    baseUnit: item.baseUnit,
    baseQty,
    rate: round2(rate),
    isTaxInclusive: item.isTaxInclusive,
    gstSlab,
    ...(overrideLineTotal !== undefined ? { overrideLineTotal: round2(overrideLineTotal) } : {}),
  };
}

/** Lowest match score (alias/phonetic level) at which the counter app bills its best guess. */
const MIN_GUESS_SCORE = 0.8;
/** Score at which a loose item beats a packet item for a spoken weight or volume. */
const LOOSE_WINS_OVER_PACKET_SCORE = 0.72;
/** Spoken measure units (weight or volume). A packet item never silently matches one of these. */
const WEIGHT_VOLUME_UNIT_RE =
  /^(?:kg|kgs|kilo|kilos|kilogram|kilograms|g|gm|gms|gram|grams|ltr|ltrs|l|lt|litre|litres|liter|liters|ml|pao|pav|paav|chhatak|chhatank|chatak)$/i;

interface MeasureUnit {
  family: 'MASS' | 'VOLUME';
  /** Multiplier to the family base (Kg for MASS, Ltr for VOLUME). */
  toBase: number;
}

const MEASURE_UNITS: Readonly<Record<string, MeasureUnit | undefined>> = {
  kg: { family: 'MASS', toBase: 1 },
  kgs: { family: 'MASS', toBase: 1 },
  kilo: { family: 'MASS', toBase: 1 },
  kilos: { family: 'MASS', toBase: 1 },
  kilogram: { family: 'MASS', toBase: 1 },
  kilograms: { family: 'MASS', toBase: 1 },
  g: { family: 'MASS', toBase: 0.001 },
  gm: { family: 'MASS', toBase: 0.001 },
  gms: { family: 'MASS', toBase: 0.001 },
  gram: { family: 'MASS', toBase: 0.001 },
  grams: { family: 'MASS', toBase: 0.001 },
  ltr: { family: 'VOLUME', toBase: 1 },
  ltrs: { family: 'VOLUME', toBase: 1 },
  l: { family: 'VOLUME', toBase: 1 },
  lt: { family: 'VOLUME', toBase: 1 },
  litre: { family: 'VOLUME', toBase: 1 },
  litres: { family: 'VOLUME', toBase: 1 },
  liter: { family: 'VOLUME', toBase: 1 },
  liters: { family: 'VOLUME', toBase: 1 },
  ml: { family: 'VOLUME', toBase: 0.001 },
  millilitre: { family: 'VOLUME', toBase: 0.001 },
  milliliter: { family: 'VOLUME', toBase: 0.001 },
};

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Pack words that name a box-like or bag-like alternate unit (carton, peti, bori...). */
const PACK_WORD_GROUPS: Readonly<Record<'BOX' | 'BAG', readonly string[]>> = {
  BOX: ['box', 'boxes', 'dabba', 'carton', 'cartons', 'peti', 'पेटी', 'डब्बा', 'बॉक्स'],
  BAG: ['bag', 'bags', 'bori', 'bora', 'katta', 'katte', 'बोरी', 'बोरा', 'कट्टा', 'बैग'],
};

function spokenTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
}

function packGroupOf(word: string): 'BOX' | 'BAG' | undefined {
  const w = word.toLowerCase();
  if (PACK_WORD_GROUPS.BOX.includes(w)) return 'BOX';
  if (PACK_WORD_GROUPS.BAG.includes(w)) return 'BAG';
  return undefined;
}

/** The first box/bag-type pack word spoken in the text ("carton", "bori"), with its group. */
function spokenPackWord(text: string): { word: string; group: 'BOX' | 'BAG' } | undefined {
  for (const word of spokenTokens(text)) {
    const group = packGroupOf(word);
    if (group) return { word, group };
  }
  return undefined;
}

/**
 * An alternate unit the speaker asked for ("ek parle g carton" -> the "Carton" alternate of
 * Parle-G): matched by the unit name, an alias, or the same box/bag family as a spoken pack word.
 */
function findSpokenPackAlternate(item: StockItem, text: string): AlternateUnit | undefined {
  const alts = item.alternateUnits ?? [];
  if (alts.length === 0) return undefined;
  const words = spokenTokens(text);
  const spokenGroups = new Set(words.map(packGroupOf).filter((g): g is 'BOX' | 'BAG' => g !== undefined));
  for (const alt of alts) {
    const names = [alt.unit, ...alt.aliases].map((n) => n.toLowerCase());
    if (words.some((w) => names.includes(w))) return alt;
  }
  for (const alt of alts) {
    const group = packGroupOf(alt.unit);
    if (group && spokenGroups.has(group)) return alt;
  }
  return undefined;
}

/** Display spelling of a unit the speaker named ("kilo" -> "Kg", "bori" -> "Bag", "carton" -> "Carton"). */
const SPOKEN_UNIT_NAMES: Readonly<Record<string, string>> = {
  kg: 'Kg', kgs: 'Kg', kilo: 'Kg', kilos: 'Kg', kilogram: 'Kg', kilograms: 'Kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  ltr: 'Ltr', ltrs: 'Ltr', l: 'Ltr', lt: 'Ltr', litre: 'Ltr', litres: 'Ltr', liter: 'Ltr', liters: 'Ltr',
  ml: 'ml', pkt: 'Pkt', packet: 'Pkt', pcs: 'Pcs', pc: 'Pcs', piece: 'Pcs', pieces: 'Pcs',
  box: 'Box', boxes: 'Box', carton: 'Carton', cartons: 'Carton', peti: 'Peti', dabba: 'Dabba',
  bag: 'Bag', bags: 'Bag', bori: 'Bag', bora: 'Bag', katta: 'Bag', katte: 'Bag',
};

function spokenUnitDisplay(unit: string): string {
  const word = unit.trim();
  const w = word.toLowerCase();
  const known = SPOKEN_UNIT_NAMES[w];
  if (known) return known;
  const group = packGroupOf(w);
  if (group === 'BAG') return 'Bag';
  if (group === 'BOX') return 'Box';
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : unit;
}

/**
 * True when the spoken unit is not the item's base unit, one of its alternate units, or a metric
 * sub-unit of the same family ("500 gm" on a Kg item). Such a unit is kept as spoken, never converted.
 */
function spokenUnitDiffersFromItem(unit: string, item: StockItem): boolean {
  const key = spokenUnitDisplay(unit).toLowerCase();
  if (key === spokenUnitDisplay(item.baseUnit).toLowerCase()) return false;
  if ((item.alternateUnits ?? []).some((a) => spokenUnitDisplay(a.unit).toLowerCase() === key)) return false;
  const spoken = MEASURE_UNITS[unit.trim().toLowerCase()];
  const base = MEASURE_UNITS[item.baseUnit.trim().toLowerCase()];
  return !(spoken && base && spoken.family === base.family);
}

/** Pack-word linkers Hindi speakers put before a pack word: "parle g ka carton" -> "parle g". */
const TRAILING_PACK_PHRASE_RE =
  /\s+(?:(?:ka|ki|ke|ra|ri|re|का|की|के|री|रा|रे)\s+)?(?:carton|cartons|box|boxes|peti|dabba|bag|bags|bori|bora|katta|पेटी|डब्बा|बोरी|बोरा|कट्टा)$/iu;

function stripTrailingPackPhrase(itemText: string | null): string | null {
  if (!itemText) return itemText;
  const stripped = itemText.replace(TRAILING_PACK_PHRASE_RE, '').trim();
  return stripped || itemText;
}

interface LineRecommendationResult {
  reco: LineRecommendation;
  suggestedRate?: number;
  recoGstSlab?: GstSlab;
  effectiveGstSlab?: GstSlab;
}

function computeLineRecommendation(params: {
  itemId?: string;
  itemName: string;
  baseUnit: string;
  convFactor: number;
  spokenRatePaise?: number;
  extractedGstSlab?: GstSlab;
  applyRecoGstToLine: boolean;
  shopKnowledge?: readonly ItemKnowledge[];
  globalKnowledge?: readonly GlobalItemKnowledge[];
}): LineRecommendationResult {
  const reco = recommendForLine(
    {
      ...(params.itemId ? { itemId: params.itemId } : {}),
      itemName: params.itemName,
      unit: params.baseUnit,
      ...(params.spokenRatePaise !== undefined ? { spokenRatePaise: params.spokenRatePaise } : {}),
    },
    params.shopKnowledge ?? [],
    params.globalKnowledge ?? [],
  );
  const recoGstSlab =
    params.extractedGstSlab === undefined &&
    reco.suggestedGstSlab !== undefined &&
    reco.confidence !== 'LOW'
      ? normalizeExtractedGstSlab(reco.suggestedGstSlab)
      : undefined;
  const effectiveGstSlab =
    params.extractedGstSlab ?? (params.applyRecoGstToLine ? recoGstSlab : undefined);
  const suggestedRate =
    reco.suggestedRatePaise !== undefined && reco.suggestedRatePaise > 0
      ? round2((reco.suggestedRatePaise / 100) * params.convFactor)
      : undefined;
  return { reco, suggestedRate, recoGstSlab, effectiveGstSlab };
}

function recoFieldsForResolution(
  res: LineRecommendationResult,
): Partial<ParsedLineResolution> {
  return {
    ...(res.recoGstSlab !== undefined ? { suggestedGstSlab: res.recoGstSlab } : {}),
    ...(res.suggestedRate !== undefined
      ? {
          suggestedRate: res.suggestedRate,
          ...(res.reco.source !== 'NONE' ? { recommendationSource: res.reco.source } : {}),
          recommendationReason: res.reco.reason,
        }
      : {}),
  };
}

/** True when the line text is a party name (score >= 0.85) and not an exact item name, alias or whole word. */
function looksLikePartyNotItem(
  text: string,
  items: readonly StockItem[],
  parties: readonly Party[],
): boolean {
  if (!parties.length) return false;
  const clean = stripPartyLabels(text).name;
  if (!clean) return false;
  const partyTop = matchParty(clean, parties).candidates[0];
  if (!partyTop || partyTop.score < 0.85) return false;
  const itemTop = matchCatalogItem(text, items).candidates[0];
  const exactItem =
    itemTop !== undefined &&
    (itemTop.matchedOn === 'exact' || itemTop.matchedOn === 'alias' || itemTop.matchedOn === 'identifier');
  return !exactItem && !matchesItemByWords(text, items);
}

function joinFlags(a: string | undefined, b: string | undefined): string | undefined {
  return [a, b].filter((s): s is string => Boolean(s)).join('; ') || undefined;
}

/** A new item whose rate is far from the usual price (global benchmark) is flagged to check. */
function newItemPriceFlag(
  spokenName: string,
  unit: string,
  perUnitRate: number | undefined,
  benchmarks: readonly GlobalPriceBenchmark[] = [],
): string | undefined {
  if (perUnitRate === undefined || perUnitRate <= 0 || benchmarks.length === 0) return undefined;
  const key = canonicalPriceKey(spokenName, unit);
  const unitKey = unit.trim().toLowerCase();
  const benchmark = benchmarks.find(
    (b) => b.canonicalKey === key && b.unit.trim().toLowerCase() === unitKey,
  );
  if (!benchmark) return undefined;
  const usual = benchmark.avgSellingPrice;
  if (perUnitRate <= usual * 3 && perUnitRate >= usual / 3) return undefined;
  return `₹${round2(perUnitRate)}/${unit} is far from the usual ~₹${Math.round(usual)}/${unit}`;
}

/**
 * A price per `rateUnit` restated per `lineUnit` (50 per Kg -> 0.05 per gm). Undefined when the
 * two units are not the same kind of measure (e.g. a rate per Kg for an item sold per Pcs).
 */
function rateInUnit(rate: number, rateUnit: string, lineUnit: string): number | undefined {
  const rateKey = rateUnit.toLowerCase();
  const lineKey = lineUnit.toLowerCase();
  if (rateKey === lineKey) return rate;
  const per = MEASURE_UNITS[rateKey];
  const line = MEASURE_UNITS[lineKey];
  if (!per || !line || per.family !== line.family) return undefined;
  return rate * (line.toBase / per.toBase);
}

function postProcessRawLines(
  rawLines: readonly RawExtractedLine[],
  ctx: ShopCatalogContext,
  options: {
    voucherType?: InvoiceVoucherType;
    fillUnresolved?: boolean;
    partyText?: string | null;
    /**
     * True for lines the AI read (spec 4.3): a field the AI gave is kept as it is, and phrase
     * patterns only fill fields the AI left empty.
     */
    trustAiFields?: boolean;
  } = {},
): {
  lines: ParsedLineResolution[];
  draftLines: InvoiceLineInput[];
  estimatedTotal: number;
  detectedPartyText?: string;
} {
  const isPurchase = options.voucherType === 'PURCHASE';
  const resolutions: ParsedLineResolution[] = [];
  const draftLines: InvoiceLineInput[] = [];
  let totalPaise = 0;
  let lineAction: VoiceLineAction = 'ADD';
  let guessedFromAmbiguous: string | undefined;
  /** Why this line is a checked guess (qty x rate mismatch, unusual new-item price). */
  let lineFlag: string | undefined;
  let detectedPartyText: string | undefined;
  const normTargetPartyKey = options.partyText
    ? normalizePartyKey(stripPartyLabels(options.partyText).name)
    : '';
  const pushRes = (r: Omit<ParsedLineResolution, 'action'>): void => {
    const resolved: ParsedLineResolution = { ...r, action: lineAction };
    if (guessedFromAmbiguous && resolved.status === 'AUTO_MATCH') {
      resolved.status = 'CLARIFY';
      resolved.clarificationType = 'ITEM_AMBIGUOUS';
      resolved.reason = `Best guess for "${guessedFromAmbiguous}": ${resolved.reason}`;
    }
    if (lineFlag) {
      // A flagged line is still billed; it is a checked guess until the owner confirms it.
      if (resolved.status !== 'CLARIFY') {
        resolved.status = 'CLARIFY';
        resolved.clarificationType = resolved.clarificationType ?? 'PRICING_AMBIGUOUS';
      }
      resolved.reason = `${lineFlag}. ${resolved.reason}`;
    }
    resolutions.push(resolved);
  };

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    lineAction = raw.action ?? 'ADD';
    guessedFromAmbiguous = undefined;
    lineFlag = undefined;
    const rawText = (raw.rawText || raw.itemText || '').trim();
    let itemText = raw.itemText?.trim() || undefined;
    let qty = raw.qty ?? undefined;
    let unit = raw.unit?.trim() || undefined;
    let spokenAmount = raw.spokenAmount ?? undefined;
    let unitRate = raw.unitRate ?? undefined;
    const rateUnit = raw.rateUnit?.trim() || undefined;
    const trust = Boolean(options.trustAiFields);
    const extractedHsnCode = isPurchase ? normalizeExtractedHsn(raw.hsnCode) : undefined;
    const extractedGstSlab = isPurchase ? normalizeExtractedGstSlab(raw.gstSlab) : undefined;
    let unitWasExplicit = Boolean(unit);

    // A per-unit rate spoken with the item ("kaju 250 gram 1000 rupaye kilo") is a rate, not an
    // amount, and never part of the name. Looked for in the item text first, then the utterance.
    const aiRateGiven = trust && unitRate !== undefined;
    const rateInItem = itemText && !aiRateGiven ? extractSpokenRate(itemText) : undefined;
    const spokenRate = aiRateGiven ? undefined : (rateInItem ?? extractSpokenRate(rawText));
    const rateRemainder = rateInItem ? rateInItem.remainingText : undefined;
    if (spokenRate) {
      if (unitRate === undefined) unitRate = spokenRate.rate;
      if (spokenAmount !== undefined && spokenAmount === spokenRate.rate) spokenAmount = undefined;
      if (spokenRate.perUnit && !unit) {
        unit = spokenRate.perUnit;
        unitWasExplicit = true;
      }
      if (rateInItem) itemText = rateRemainder || undefined;
    }

    // Deterministically parse Indian quantities / rupee phrases if Gemini left them raw
    const probeText = normalizeMewariQuantityText(
      spokenRate ? spokenRate.remainingText : rawText || itemText || '',
    );
    const probeNeeded = trust
      ? qty === undefined && spokenAmount === undefined
      : (qty === undefined && spokenAmount === undefined) ||
        Boolean(unit && /^(?:pao|pav|paav|chhatak|chhatank|chatak|darjan|dozen|gm|gram|grams|ml)$/i.test(unit));
    if (probeText && probeNeeded) {
      const pq = parseIndianQuantity(probeText);
      if (pq) {
        if (pq.rupeeAmount !== undefined && spokenAmount === undefined) {
          spokenAmount = pq.rupeeAmount;
          const rem = stripMewariLinkers(pq.remainingText);
          if (rem) itemText = rem;
        } else if (pq.qty > 0 && pq.unit !== 'INR') {
          if (qty === undefined || (!trust && unit && pq.rawUnit)) {
            qty = pq.qty;
            if (pq.rawUnit) {
              unit = pq.unit;
              unitWasExplicit = true;
            }
          }
          const rem = stripMewariLinkers(pq.remainingText);
          // An item name that is just the whole phrase (the AI gave no name) is replaced by what is left.
          if (rem && (!itemText || itemText === rawText || itemText === rateRemainder)) {
            itemText = rem;
          }
        }
      }
    }
    // Spoken product name only: no numbers, units or rate words ("kaju 250 gram kilo" -> "kaju").
    // A name that already matches the catalog as said ("7 up", "parle 20-20") is kept as is.
    // A size ("16 mm area") keeps its number: the number is part of the product name.
    if (itemText && (DIMENSION_RE.test(rawText) || PACK_SIZE_THEN_COUNT_RE.test(rawText))) {
      itemText = itemText.replace(/\s+/g, ' ').trim();
    } else if (itemText) {
      // Name cleanup only strips quantity and rate words from the name; it never changes qty or rate.
      const cleaned = cleanSpokenItemName(itemText);
      if (cleaned !== itemText && matchCatalogItem(itemText, ctx.items).decision !== 'AUTO_MATCH') {
        itemText = cleaned;
      }
    }
    // A rate with no quantity and no amount: one unit at that rate, flagged for the owner to check.
    const rateOnlyGuess = Boolean(spokenRate) && qty === undefined && spokenAmount === undefined;

    // Also normalize if Gemini supplied `qty: 250, unit: "gm"` or `qty: 1, unit: "pao"`
    if (qty !== undefined && unit) {
      const unitCheck = parseIndianQuantity(`${qty} ${unit}`);
      if (unitCheck && unitCheck.qty > 0 && unitCheck.unit !== 'INR' && unitCheck.rawUnit) {
        // Keep alternate pack units (Box/Pkt/Bag) intact, convert metric/pao/darjan cleanly
        const lowerU = unit.toLowerCase();
        if (
          /^(?:g|gm|gms|grm|gram|grams|ml|pao|pav|paav|chhatak|chhatank|chatak|darjan|dozen|doz|dz)$/.test(
            lowerU,
          )
        ) {
          qty = unitCheck.qty;
          unit = unitCheck.unit;
          unitWasExplicit = true;
        }
      }
    }

    // Spoken qty x rate must equal the spoken amount. A mismatch keeps qty and rate (the total
    // follows them) and flags the line. A missing qty comes from amount / rate.
    const qtyRate = reconcileQtyRateAmount({ qty, unitRate, amount: spokenAmount });
    if (qtyRate.mismatch) {
      lineFlag = qtyRate.mismatch;
      unitRate = qtyRate.rate;
      spokenAmount = qtyRate.total;
    } else if (qty === undefined && unitRate !== undefined && qtyRate.qty !== undefined) {
      qty = qtyRate.qty;
    }

    if (!itemText) {
      pushRes({
        lineIndex: idx,
        rawText,
        status: 'UNKNOWN',
        clarificationType: 'UNKNOWN_ITEM',
        reason: spokenAmount
          ? `Price-only entry (₹${spokenAmount}) with no item name`
          : 'No item name detected',
        itemCandidates: [],
        ...(spokenAmount !== undefined ? { spokenAmount } : {}),
      });
      if (spokenAmount !== undefined) totalPaise += toPaise(spokenAmount);
      continue;
    }

    // Gemini sometimes returns a customer's name as an item line. A strong party match that is not an
    // exact item name (name, alias or whole word) becomes a customer suggestion, never an item.
    if (looksLikePartyNotItem(itemText, ctx.items, ctx.parties)) {
      if (!options.partyText && !detectedPartyText) {
        detectedPartyText = itemText;
      }
      continue;
    }

    let itemMatch = matchCatalogItem(itemText, ctx.items);
    // A spoken weight or volume ("2 Kg", "2 Ltr") is loose goods. A packet item that only shares
    // a word or sounds alike is never matched for it: a loose candidate that scores well wins,
    // otherwise the line becomes a new loose item with the packet offered as a candidate.
    const spokenWeightOrVolume = [raw.unit, unit, rateUnit].some(
      (u) => typeof u === 'string' && WEIGHT_VOLUME_UNIT_RE.test(u.trim()),
    );
    const topMatch = itemMatch.candidates[0];
    const looseVsPacketGuard =
      spokenWeightOrVolume &&
      topMatch !== undefined &&
      !topMatch.item.isLooseItem &&
      // Only an exact name or alias ("doodh" taught for the packet) may match; a partial alias
      // ("aloo" against "aloo bhujia") or a look-alike does not.
      topMatch.matchedOn !== 'identifier' &&
      topMatch.matchedText.trim().toLowerCase().replace(/\s+/g, ' ') !==
        (itemText ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (looseVsPacketGuard) {
      const looseWinner = itemMatch.candidates
        .filter((c) => c.item.isLooseItem && c.score >= LOOSE_WINS_OVER_PACKET_SCORE)
        .sort((a, b) => b.score - a.score)[0];
      itemMatch = looseWinner
        ? { decision: 'AUTO_MATCH', bestMatch: looseWinner.item, candidates: itemMatch.candidates }
        : { decision: 'UNKNOWN', candidates: itemMatch.candidates };
      if (!looseWinner) {
        lineFlag = joinFlags(
          lineFlag,
          `Spoken weight "${itemText}" only resembles packet item "${topMatch.item.name}"`,
        );
      }
    }
    const itemCandidates: ItemCandidateSummary[] = itemMatch.candidates.map((c) => ({
      itemId: c.item.id,
      itemName: c.item.name,
      score: c.score,
      matchedOn: c.matchedOn,
      sellingPrice: c.item.sellingPrice,
      baseUnit: c.item.baseUnit,
    }));

    // A weak fuzzy guess ("chocolate" ~ "Colgate") is worse than a new item the owner can rename.
    const topScore = itemMatch.candidates[0]?.score ?? 0;
    const hasStrongItemMatch =
      itemMatch.decision === 'AUTO_MATCH' || topScore >= MIN_GUESS_SCORE;

    // Drop spurious customer/party lines before creating a provisional item or weak match.
    const isBareNameLine =
      spokenAmount === undefined &&
      unitRate === undefined &&
      !unitWasExplicit &&
      (qty === undefined || qty === 1);
    if (isBareNameLine && !hasStrongItemMatch) {
      const cleanLineParty = stripPartyLabels(itemText).name;
      const linePartyKey = normalizePartyKey(cleanLineParty);
      const matchesPartyText = Boolean(
        normTargetPartyKey && linePartyKey && linePartyKey === normTargetPartyKey,
      );
      const partyProbe = matchParty(cleanLineParty, ctx.parties);
      const partyTopScore = partyProbe.candidates[0]?.score ?? 0;
      const matchesKnownParty =
        partyProbe.decision !== 'UNKNOWN' && partyTopScore >= MIN_GUESS_SCORE;
      if (matchesPartyText || matchesKnownParty) {
        if (!options.partyText && !detectedPartyText) {
          detectedPartyText = itemText;
        }
        continue;
      }
    }

    const decision: MatchDecision =
      options.fillUnresolved && itemMatch.decision === 'CLARIFY' && topScore < MIN_GUESS_SCORE
        ? 'UNKNOWN'
        : itemMatch.decision;

    if (decision === 'UNKNOWN') {
      const gstHint = suggestKiranaHsnGst(itemText);
      const provisionalUnit = canonicalProvisionalUnit(unitWasExplicit ? unit : undefined);
      const qtyForRate = qty !== undefined && qty > 0 ? qty : 1;
      const spokenRatePaise =
        unitRate !== undefined && unitRate >= 0
          ? toPaise(unitRate)
          : spokenAmount !== undefined && spokenAmount > 0
            ? toPaise(spokenAmount / qtyForRate)
            : undefined;
      const perUnitRate =
        unitRate !== undefined
          ? unitRate
          : spokenAmount !== undefined && spokenAmount > 0
            ? spokenAmount / qtyForRate
            : undefined;
      lineFlag = joinFlags(
        lineFlag,
        newItemPriceFlag(itemText, provisionalUnit, perUnitRate, ctx.benchmarks),
      );
      const recoRes = computeLineRecommendation({
        itemName: itemText,
        baseUnit: provisionalUnit,
        convFactor: 1,
        spokenRatePaise,
        extractedGstSlab,
        applyRecoGstToLine: true,
        shopKnowledge: ctx.shopKnowledge,
        globalKnowledge: ctx.globalKnowledge,
      });

      const provisionalLine = options.fillUnresolved
        ? buildProvisionalInvoiceLine({
            spokenName: itemText,
            ...(qty !== undefined ? { qty } : {}),
            unit: unitWasExplicit ? unit : undefined,
            ...(unitRate !== undefined ? { unitRate } : {}),
            ...(spokenAmount !== undefined ? { spokenAmount } : {}),
            ...(extractedHsnCode ? { hsnCode: extractedHsnCode } : {}),
            ...(recoRes.effectiveGstSlab !== undefined ? { gstSlab: recoRes.effectiveGstSlab } : {}),
          })
        : undefined;
      if (
        provisionalLine &&
        provisionalLine.rate === 0 &&
        recoRes.suggestedRate !== undefined
      ) {
        provisionalLine.rate = recoRes.suggestedRate;
      }
      const recoFields = recoFieldsForResolution(recoRes);
      const resolvedSuggestedGstSlab = recoRes.recoGstSlab ?? gstHint?.gstSlab;
      pushRes({
        ...(provisionalLine
          ? { draftLine: provisionalLine, isNewItem: true, targetItemId: provisionalLine.itemId }
          : {}),
        lineIndex: idx,
        rawText,
        itemText,
        status: 'UNKNOWN',
        clarificationType: 'UNKNOWN_ITEM',
        reason: `Item "${itemText}" not found in shop catalog`,
        itemCandidates: looseVsPacketGuard ? itemCandidates : [],
        ...(spokenAmount !== undefined ? { spokenAmount } : {}),
        ...(qty !== undefined ? { parsedQty: qty } : {}),
        ...(unit !== undefined ? { parsedUnit: unit } : {}),
        ...(extractedHsnCode ? { extractedHsnCode } : {}),
        ...(extractedGstSlab !== undefined ? { extractedGstSlab } : {}),
        ...(gstHint
          ? {
              suggestedHsnCode: gstHint.hsnCode,
              suggestedGstCategory: gstHint.category,
              suggestedGstConfidence: gstHint.confidence,
            }
          : {}),
        ...recoFields,
        ...(resolvedSuggestedGstSlab !== undefined
          ? { suggestedGstSlab: resolvedSuggestedGstSlab }
          : {}),
      });
      if (spokenAmount !== undefined) totalPaise += toPaise(spokenAmount);
      continue;
    }

    if (decision === 'CLARIFY' && options.fillUnresolved && itemMatch.candidates[0]) {
      guessedFromAmbiguous = itemText;
    } else if (decision === 'CLARIFY') {
      pushRes({
        lineIndex: idx,
        rawText,
        itemText,
        status: 'CLARIFY',
        clarificationType: 'ITEM_AMBIGUOUS',
        reason: `Multiple catalog matches for "${itemText}": ${itemCandidates
          .slice(0, 3)
          .map((c) => c.itemName)
          .join(', ')}`,
        itemCandidates,
        ...(spokenAmount !== undefined ? { spokenAmount } : {}),
        ...(qty !== undefined ? { parsedQty: qty } : {}),
        ...(unit !== undefined ? { parsedUnit: unit } : {}),
        ...(extractedHsnCode ? { extractedHsnCode } : {}),
        ...(extractedGstSlab !== undefined ? { extractedGstSlab } : {}),
      });
      if (spokenAmount !== undefined) totalPaise += toPaise(spokenAmount);
      continue;
    }

    // itemMatch.decision === 'AUTO_MATCH'
    let matchedItem = guessedFromAmbiguous
      ? itemMatch.candidates[0]!.item
      : itemMatch.bestMatch!;
    const benchmark = findBenchmarkForItem(matchedItem, ctx.benchmarks);

    // "one sugar ₹500": for loose goods, "one" with a rupee amount is just an article, so the
    // quantity comes from the amount. A spoken measure ("1 kilo sugar 500") is respected.
    const pack = analyzeSpokenPack(`${rawText} ${raw.unit ?? ''}`);
    const spokenPackText = `${rawText} ${raw.unit ?? ''}`;
    const ownAlt = findSpokenPackAlternate(matchedItem, spokenPackText);
    if (ownAlt) {
      // "ek parle g carton": bill the item's own Carton (1 Carton = 48 Pkt) at its alternate rate.
      unit = ownAlt.unit;
      unitWasExplicit = true;
    } else if (
      matchedItem.isLooseItem &&
      spokenAmount !== undefined &&
      unitRate === undefined &&
      !pack.hasMeasure &&
      (qty === undefined || qty === 1)
    ) {
      qty = undefined;
      unit = undefined;
      unitWasExplicit = false;
      // A bag/box this item has no size for: bill by amount and ask the shopkeeper to check.
      if (pack.packUnit) guessedFromAmbiguous = `${itemText} (${pack.packUnit} size not set)`;
    }

    // Path A: Spoken rupee amount without explicit qty -> run deterministic pricing inference!
    if (spokenAmount !== undefined && qty === undefined) {
      const pricing = inferPricingFromSpokenAmount({
        item: matchedItem,
        spokenAmount,
        globalBenchmark: benchmark,
        hintedUnit: unitWasExplicit ? unit : undefined,
      });

      if (pricing.decision === 'AUTO_INFER' && pricing.selected) {
        const sel = pricing.selected;
        const recoRes = computeLineRecommendation({
          itemId: matchedItem.id,
          itemName: matchedItem.name,
          baseUnit: matchedItem.baseUnit,
          convFactor: sel.conversionFactor,
          extractedGstSlab,
          applyRecoGstToLine: Boolean(matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        const isLoose = sel.kind === 'LOOSE_WEIGHT_RUPEE_BILLING';
        const rate = isLoose ? sel.referenceRate : sel.effectiveRate;
        const needsOverride = isLoose || round2(sel.qty * rate) !== sel.total;
        const draftLine = buildInvoiceLineInputFromItem({
          item: matchedItem,
          qty: sel.qty,
          unit: sel.unit,
          conversionFactor: sel.conversionFactor,
          baseQty: sel.baseQty,
          rate,
          ...(needsOverride ? { overrideLineTotal: sel.total } : {}),
          ...(extractedHsnCode ? { extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
        });
        draftLines.push(draftLine);
        totalPaise += toPaise(sel.total);

        pushRes({
          lineIndex: idx,
          rawText,
          itemText,
          status: 'AUTO_MATCH',
          reason: `Matched ${matchedItem.name}: ${sel.reason}`,
          matchedItem,
          draftLine,
          itemCandidates,
          pricingInference: pricing,
          spokenAmount,
          parsedQty: sel.qty,
          parsedUnit: sel.unit,
          ...(extractedHsnCode ? { extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
          ...recoFieldsForResolution(recoRes),
        });
      } else if (options.fillUnresolved) {
        const best = pricing.candidates[0];
        const recoRes = computeLineRecommendation({
          itemId: matchedItem.id,
          itemName: matchedItem.name,
          baseUnit: matchedItem.baseUnit,
          convFactor: best?.conversionFactor ?? 1,
          extractedGstSlab,
          applyRecoGstToLine: Boolean(matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        const draftLine = best
          ? buildInvoiceLineInputFromItem({
              item: matchedItem,
              qty: best.qty,
              unit: best.unit,
              conversionFactor: best.conversionFactor,
              baseQty: best.baseQty,
              rate: best.effectiveRate,
              ...(round2(best.qty * best.effectiveRate) !== round2(spokenAmount)
                ? { overrideLineTotal: spokenAmount }
                : {}),
              ...(extractedHsnCode ? { extractedHsnCode } : {}),
              ...(recoRes.effectiveGstSlab !== undefined
                ? { extractedGstSlab: recoRes.effectiveGstSlab }
                : {}),
            })
          : buildInvoiceLineInputFromItem({
              item: matchedItem,
              qty: 1,
              unit: matchedItem.baseUnit,
              conversionFactor: 1,
              baseQty: 1,
              rate: spokenAmount,
              ...(extractedHsnCode ? { extractedHsnCode } : {}),
              ...(recoRes.effectiveGstSlab !== undefined
                ? { extractedGstSlab: recoRes.effectiveGstSlab }
                : {}),
            });
        totalPaise += toPaise(spokenAmount);
        pushRes({
          lineIndex: idx,
          rawText,
          itemText,
          status: 'CLARIFY',
          clarificationType: 'PRICING_AMBIGUOUS',
          reason: `Matched ${matchedItem.name}, guessed ${draftLine.qty} ${draftLine.unit} for ₹${spokenAmount}`,
          matchedItem,
          draftLine,
          itemCandidates,
          pricingInference: pricing,
          spokenAmount,
          ...(extractedHsnCode ? { extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
          ...recoFieldsForResolution(recoRes),
        });
      } else {
        // Ambiguous pricing -> surface CLARIFY with ranked pricing candidates
        const recoRes = computeLineRecommendation({
          itemId: matchedItem.id,
          itemName: matchedItem.name,
          baseUnit: matchedItem.baseUnit,
          convFactor: 1,
          extractedGstSlab,
          applyRecoGstToLine: Boolean(matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        totalPaise += toPaise(spokenAmount);
        pushRes({
          lineIndex: idx,
          rawText,
          itemText,
          status: 'CLARIFY',
          clarificationType: 'PRICING_AMBIGUOUS',
          reason: `Matched ${matchedItem.name}, confirm qty/pack for ₹${spokenAmount}`,
          matchedItem,
          itemCandidates,
          pricingInference: pricing,
          spokenAmount,
          ...recoFieldsForResolution(recoRes),
        });
      }
      continue;
    }

    // Path B: Explicit quantity (or default 1) -> convert to base units & resolve rate deterministically
    let finalQty = qty !== undefined && qty > 0 ? qty : 1;
    let requestedUnit = unitWasExplicit && unit ? unit : matchedItem.baseUnit;
    if (rateOnlyGuess) {
      guessedFromAmbiguous = `${itemText} (qty not said, 1 ${requestedUnit} at ₹${unitRate})`;
    }

    // The speaker named a unit the item does not sell in ("1 bori cheeni" on a Kg item, "5 kilo atta"
    // on a 10Kg Bag item). The owner's rule: that unit is kept as said and the line is checked. No
    // conversion to a pack, a pack size or another unit, and no loose-item swap.
    const spokenUnitMismatch =
      unitWasExplicit && unit !== undefined && !ownAlt && spokenUnitDiffersFromItem(unit, matchedItem);
    if (spokenUnitMismatch) {
      guessedFromAmbiguous = `${itemText} (unit differs from the item's unit)`;
    }

    // Spoken pack word the item has no alternate for ("2 carton" of a Kg item): flag, do not drop.
    const spokenWord = spokenPackWord(spokenPackText);
    if (
      spokenWord &&
      !ownAlt &&
      !guessedFromAmbiguous &&
      packGroupOf(matchedItem.baseUnit) !== spokenWord.group
    ) {
      guessedFromAmbiguous = `${itemText} (${spokenWord.word} size not set)`;
    }

    let convQty = finalQty;
    let convUnit = matchedItem.baseUnit;
    let convFactor = 1;
    let baseQty = finalQty;

    if (spokenUnitMismatch && unit) {
      // Kept as spoken (qty, unit); no stock conversion is known, so baseQty equals qty and the line is checked.
      convUnit = spokenUnitDisplay(unit);
    } else {
      try {
        const conv = toBaseUnits(finalQty, requestedUnit, matchedItem);
        convQty = conv.qty;
        convUnit = conv.unit;
        convFactor = conv.conversionFactor;
        baseQty = conv.baseQty;
      } catch {
        // Unrecognized spoken unit (e.g. "packet" on an item whose baseUnit is "Pcs") -> use baseUnit safely
        const conv = toBaseUnits(finalQty, matchedItem.baseUnit, matchedItem);
        convQty = conv.qty;
        convUnit = conv.unit;
        convFactor = conv.conversionFactor;
        baseQty = conv.baseQty;
      }
    }

    // A rate per a unit the speaker named ("1 kilo kela 50 rupe") is restated per the unit the line
    // bills in. A unit that cannot be converted to the billed unit blocks the line (total 0, Check).
    // A kept-as-spoken unit takes the spoken rate as it is.
    let rateUnitBlock: string | undefined;
    let lineUnitRate = unitRate;
    if (unitRate !== undefined && rateUnit && !spokenUnitMismatch) {
      lineUnitRate = rateInUnit(unitRate, rateUnit, convUnit);
      if (lineUnitRate === undefined) {
        rateUnitBlock = `Rate is per ${rateUnit} but item is sold per ${convUnit}`;
        lineUnitRate = 0;
      }
    }

    let rate = matchedItem.sellingPrice;
    let overrideLineTotal: number | undefined;

    if (lineUnitRate !== undefined && lineUnitRate >= 0) {
      rate = round2(lineUnitRate);
    } else if (spokenAmount !== undefined && spokenAmount > 0) {
      rate = round2(spokenAmount / convQty);
      if (round2(convQty * rate) !== round2(spokenAmount)) {
        overrideLineTotal = round2(spokenAmount);
      }
    } else if (spokenUnitMismatch) {
      // No catalog price exists for the spoken unit: the owner sets it (a shop/global suggestion may fill it below).
      rate = 0;
    } else {
      try {
        const resolved = resolveUnitPrice(
          matchedItem,
          convUnit,
          matchedItem === itemMatch.bestMatch ? benchmark : findBenchmarkForItem(matchedItem, ctx.benchmarks),
        );
        rate =
          resolved.catalogPrice > 0 ? resolved.catalogPrice : resolved.referencePrice;
      } catch {
        rate = round2(matchedItem.sellingPrice * convFactor);
      }
    }

    const spokenRatePaise =
      lineUnitRate !== undefined && lineUnitRate >= 0
        ? toPaise(lineUnitRate / (convFactor || 1))
        : spokenAmount !== undefined && spokenAmount > 0
          ? toPaise(spokenAmount / (baseQty || 1))
          : undefined;
    const recoRes = computeLineRecommendation({
      itemId: matchedItem.id,
      itemName: matchedItem.name,
      baseUnit: matchedItem.baseUnit,
      convFactor,
      spokenRatePaise,
      extractedGstSlab,
      applyRecoGstToLine: Boolean(matchedItem.gstPending),
      shopKnowledge: ctx.shopKnowledge,
      globalKnowledge: ctx.globalKnowledge,
    });

    let filledRateFromReco = false;
    if (!rateUnitBlock && rate <= 0 && recoRes.suggestedRate !== undefined) {
      rate = recoRes.suggestedRate;
      filledRateFromReco = true;
    }
    if (rateUnitBlock) lineFlag = joinFlags(lineFlag, rateUnitBlock);

    const draftLine = buildInvoiceLineInputFromItem({
      item: matchedItem,
      qty: convQty,
      unit: convUnit,
      conversionFactor: convFactor,
      baseQty,
      rate,
      ...(overrideLineTotal !== undefined ? { overrideLineTotal } : {}),
      ...(extractedHsnCode ? { extractedHsnCode } : {}),
      ...(recoRes.effectiveGstSlab !== undefined
        ? { extractedGstSlab: recoRes.effectiveGstSlab }
        : {}),
    });
    draftLines.push(draftLine);
    const lineAmount = overrideLineTotal ?? round2(convQty * rate);
    totalPaise += toPaise(lineAmount);

    pushRes({
      lineIndex: idx,
      rawText,
      itemText,
      status: filledRateFromReco ? 'CLARIFY' : 'AUTO_MATCH',
      ...(filledRateFromReco ? { clarificationType: 'PRICING_AMBIGUOUS' as const } : {}),
      reason: filledRateFromReco
        ? `Matched ${matchedItem.name}: suggested rate ₹${rate}/${convUnit} from ${recoRes.reco.source === 'SHOP' ? 'shop' : 'global'} history (verify price)`
        : `Matched ${matchedItem.name}: ${convQty} ${convUnit} (${baseQty} ${matchedItem.baseUnit}) @ ₹${rate}/${convUnit}`,
      matchedItem,
      draftLine,
      itemCandidates,
      ...(spokenAmount !== undefined ? { spokenAmount } : {}),
      parsedQty: convQty,
      parsedUnit: convUnit,
      ...(extractedHsnCode ? { extractedHsnCode } : {}),
      ...(recoRes.effectiveGstSlab !== undefined
        ? { extractedGstSlab: recoRes.effectiveGstSlab }
        : {}),
      ...recoFieldsForResolution(recoRes),
    });
  }

  // draftLines/totalPaise above are rebuilt after corrections are applied.
  const consolidated = consolidateLineActions(resolutions);
  return detectedPartyText ? { ...consolidated, detectedPartyText } : consolidated;
}

function lineAmountPaise(r: ParsedLineResolution): number {
  if (r.draftLine) {
    const l = r.draftLine;
    return toPaise(l.overrideLineTotal ?? round2(l.qty * l.rate));
  }
  return r.spokenAmount !== undefined ? toPaise(r.spokenAmount) : 0;
}

function resolutionItemKey(r: ParsedLineResolution): string | undefined {
  return (
    r.draftLine?.itemId ??
    r.matchedItem?.id ??
    (r.itemText ? provisionalItemIdFor(r.itemText) : undefined)
  );
}

/**
 * Applies spoken corrections inside one recording, in order:
 * - SET replaces the earlier line for the same item ("2 kilo cheeni... nahi, 3 kilo");
 * - REMOVE drops earlier lines for the item ("maggi rehne do").
 * A SET/REMOVE with no earlier line in this recording is kept: it refers to the cart from an
 * earlier recording, and the counter app applies it there (a draft just treats SET as a line).
 */
export function consolidateLineActions(input: readonly ParsedLineResolution[]): {
  lines: ParsedLineResolution[];
  draftLines: InvoiceLineInput[];
  estimatedTotal: number;
} {
  const kept: ParsedLineResolution[] = [];
  for (const r of input) {
    const key = resolutionItemKey(r);
    const withTarget: ParsedLineResolution = key ? { ...r, targetItemId: key } : r;
    if (r.action === 'ADD' || !key) {
      kept.push(r.action === 'ADD' ? withTarget : { ...withTarget, action: 'ADD' });
      continue;
    }
    const earlier = kept.filter((k) => k.targetItemId === key);
    for (const e of earlier) kept.splice(kept.indexOf(e), 1);
    if (r.action === 'REMOVE') {
      if (earlier.length === 0) {
        // Refers to the cart; nothing to bill from this line.
        const { draftLine: _drop, ...rest } = withTarget;
        void _drop;
        kept.push({ ...rest, status: 'AUTO_MATCH' });
      }
      continue;
    }
    // SET: corrected line replaces what was said earlier in this recording.
    kept.push(earlier.length > 0 ? { ...withTarget, action: 'ADD' } : withTarget);
  }

  const lines = dropCrossScriptDuplicates(kept).map((r, i) => ({ ...r, lineIndex: r.lineIndex ?? i }));
  const draftLines = lines
    .filter((r) => r.action !== 'REMOVE' && r.draftLine)
    .map((r) => r.draftLine!);
  const totalPaise = lines
    .filter((r) => r.action !== 'REMOVE')
    .reduce((sum, r) => sum + lineAmountPaise(r), 0);
  return { lines, draftLines, estimatedTotal: fromPaise(totalPaise) };
}

const DEVANAGARI_RE = /[ऀ-ॿ]/;

/**
 * Safety net for Gemini listing one spoken item twice. Two ADD lines are the same item when:
 * - CROSS-SCRIPT: one is Devanagari and the other Latin ("चीनी 2 kg" + "cheeni 2 kg"), and they
 *   resolve to the same catalog item (or a provisional new item sounds like the other line); or
 * - SYNONYM: both resolve to the same target item under different names ("cheeni 2 kg" +
 *   "sugar 2 kg"), with a different spelling of the name.
 * In both cases the qty, unit and rupee amount must be equal. Identical texts ("maggi, maggi")
 * and different amounts ("cheeni 500 ki" + "cheeni ki bori 5000") stay two lines.
 * Keeps the line that matched a catalog item; otherwise keeps the first.
 */
function dropCrossScriptDuplicates(lines: readonly ParsedLineResolution[]): ParsedLineResolution[] {
  const dropped = new Set<ParsedLineResolution>();
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      if (dropped.has(a) || dropped.has(b)) continue;
      if (a.action !== 'ADD' || b.action !== 'ADD' || !a.itemText || !b.itemText) continue;
      if (a.parsedQty !== b.parsedQty || a.parsedUnit !== b.parsedUnit || a.spokenAmount !== b.spokenAmount) {
        continue;
      }
      const crossScript =
        DEVANAGARI_RE.test(a.itemText) !== DEVANAGARI_RE.test(b.itemText) && isSameSpokenItem(a, b);
      const synonym =
        a.targetItemId !== undefined &&
        a.targetItemId === b.targetItemId &&
        normalizeSpokenItemText(a.itemText) !== normalizeSpokenItemText(b.itemText);
      if (!crossScript && !synonym) continue;
      const keepFirst = !(b.matchedItem && !a.matchedItem);
      dropped.add(keepFirst ? b : a);
    }
  }
  return lines.filter((l) => !dropped.has(l));
}

function normalizeSpokenItemText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isSameSpokenItem(a: ParsedLineResolution, b: ParsedLineResolution): boolean {
  if (a.targetItemId && a.targetItemId === b.targetItemId) return true;
  return soundsLikeProvisional(a, b) || soundsLikeProvisional(b, a);
}

/** A provisional (new) item whose transliterated name sounds like the other line's name. */
function soundsLikeProvisional(provisional: ParsedLineResolution, other: ParsedLineResolution): boolean {
  if (!provisional.isNewItem || !provisional.itemText) return false;
  const skel = phoneticSkeleton(transliterateDevanagari(provisional.itemText));
  if (!skel) return false;
  return [other.itemText, other.matchedItem?.name]
    .filter((n): n is string => Boolean(n))
    .some((n) => phoneticSkeleton(n) === skel);
}

/**
 * New items already on the cart are not in the catalog yet; add them for matching so a later
 * "kurkure 3 kar do" lands on the same line.
 */
function withCartItemsForMatching(
  ctx: ShopCatalogContext,
  cart?: readonly CartContextLine[],
): ShopCatalogContext {
  const known = new Set(ctx.items.map((i) => i.id));
  const extra: StockItem[] = (cart ?? [])
    .filter((l) => !known.has(l.itemId))
    .map((l) => ({
      ...buildStockItemFromLine(ctx.shop?.id ?? 'cart', {
        itemId: l.itemId,
        itemName: l.itemName,
        gstSlab: 0,
        unit: l.unit,
        rate: 0,
        qty: l.qty,
        isTaxInclusive: true,
      }),
    }));
  return extra.length > 0 ? { ...ctx, items: [...ctx.items, ...extra] } : ctx;
}

function deriveDraftStatus(
  party: ParsedPartyResolution | null,
  lines: readonly ParsedLineResolution[],
  kachaBillResult?: KachaBillResult,
): { draftStatus: DraftBillStatus; needsClarification: boolean } {
  const partyNeedsClarify = party !== null && party.decision !== 'AUTO_MATCH';
  const linesNeedClarify = lines.some((l) => l.status !== 'AUTO_MATCH');
  const kachaNeedsClarify = kachaBillResult ? !kachaBillResult.isGstReady : false;
  const needsClarification = partyNeedsClarify || linesNeedClarify || kachaNeedsClarify;

  if (needsClarification) {
    return { draftStatus: 'PENDING_CLARIFICATION', needsClarification: true };
  }
  if (lines.length === 0 && (!kachaBillResult || kachaBillResult.lineCount === 0)) {
    return { draftStatus: 'DRAFT', needsClarification: false };
  }
  return { draftStatus: 'READY', needsClarification: false };
}

// ---------------------------------------------------------------------------
// GeminiService Class
// ---------------------------------------------------------------------------

export class GeminiService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly onUsage: ((usage: GeminiUsage) => void) | undefined;

  constructor(options: GeminiServiceOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
    this.model = options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
    this.apiBaseUrl = options.apiBaseUrl ?? DEFAULT_GEMINI_BASE_URL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.onUsage = options.onUsage;
  }

  public get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  /**
   * Builds a compact Dukaan Dictionary grounded prompt for Hindi, Mewari, and Hinglish
   * kirana voice notes or text orders.
   */
  public buildVoicePrompt(
    ctx: ShopCatalogContext,
    voucherTypeHint?: InvoiceVoucherType,
    currentCart?: readonly CartContextLine[],
  ): string {
    const dict = buildCompactCatalogSummary(ctx);
    const cartSummary = (currentCart ?? []).map((l) => `${l.itemName}: ${l.qty} ${l.unit}`);
    return [
      'You are Kiran, an expert Indian kirana shop billing assistant fluent in Hindi, Mewari (Udaipur/Rajasthan dialect: ra/ri/re, mhane, khata mein, pao, chhatak, peti, dabba, bori, katta, rupiya), and Hinglish.',
      'Extract the spoken/written order into strict JSON ONLY. DO NOT calculate GST or multiply prices yourself — extract exact spoken/written phrases, quantities, units, and spoken rupee totals.',
      voucherTypeHint ? `Hinted voucherType: ${voucherTypeHint}.` : '',
      '',
      'Shop Dukaan Dictionary (Items, spelling hints only):',
      JSON.stringify(dict.items),
      '',
      cartSummary.length > 0
        ? `Items ALREADY on the bill from earlier recordings: ${JSON.stringify(cartSummary)}`
        : 'The bill is empty so far.',
      '',
      'Rules:',
      '- NEVER put a customer/person name or party name in `lines[]`; put customer/party names ONLY in `partyText`.',
      '- Items NOT in the dictionary are still sold: output them like any other line with the name as spoken (never drop a line because the item is unknown).',
      '',
      'Corrections — shopkeepers often change their mind while reciting a bill:',
      '- Within this recording, output the FINAL state only. "2 kilo cheeni... nahi nahi 3 kilo" -> ONE cheeni line with qty 3. "maggi bhi... nahi maggi rehne do" -> no maggi line.',
      '- action "ADD" (default) = new item for the bill.',
      '- action "SET" = the speaker changes an item that is ALREADY on the bill (listed above): give the full new qty/unit/amount, not the difference. "cheeni 3 kilo kar do" -> SET cheeni qty 3 Kg. "atta 2 ki jagah 5" -> SET atta qty 5.',
      '- action "REMOVE" = drop an item already on the bill: "maggi hata do", "tel cancel", "sabun nahi chahiye".',
      '- "ek aur maggi" / "2 aur atta" adds more: use ADD with only the extra qty.',
      '- Naming the same item again is NOT a correction. Without words like "nahi", "ki jagah", "kar do", "hata do", each mention is its own ADD line: "cheeni 500 ki, aur ek cheeni ki bori 5000" -> TWO ADD lines.',
      '- Keep the pack word (bag, bori, katta, peti, dabba) in "rawText", and "unit": that word. "ek"/"one" before an item with a rupee amount is not a weight: leave unit null unless a unit was said.',
      '- Output each spoken item exactly ONCE. Do not add a translated or transliterated copy of a line. Write itemText as spoken.',
      '- Each item appears ONCE in lines. Never output the same item again under another name, synonym, translation or spelling (e.g. "cheeni" and "sugar" are one item; "चीनी" and "cheeni" are one item).',
      '- Meaning, not arithmetic: give qty, unit, unitRate, rateUnit and spokenAmount exactly as said. Do not multiply or convert anything yourself.',
      '- A per-unit price is unitRate, and rateUnit is the unit it is per ("1 kilo kela 50 rupe" -> unitRate 50, rateUnit "Kg"). Otherwise rateUnit is null.',
      '- Names: write itemText as heard; never replace it with a dictionary name, and keep sizes in it ("16 mm sariya", "500 ml tel").',
      '- rawText: copy rawText from your transcript, in the same script, so it can be matched back to the words said.',
      '- Parts you heard but could not turn into a line go in "unreadText" (array of strings).',
      '',
      'Output JSON schema:',
      '{',
      '  "transcript": "verbatim Hindi/Hinglish transcript",',
      '  "voucherType": "SALES" | "PURCHASE",',
      '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
      '  "partyText": "exact spoken party name or null (use CREDIT when user says khata mein / udhaar / baaki)",',
      '  "partyGstin": "15-char GSTIN or null",',
      '  "invoiceDate": "YYYY-MM-DD or null",',
      '  "lines": [',
      '    {',
      '      "rawText": "original phrase for this line",',
      '      "action": "ADD" | "SET" | "REMOVE",',
      '      "itemText": "spoken item name/alias (keep phonetic spelling if uncertain)",',
      '      "qty": number_or_null,',
      '      "unit": "spoken unit e.g. Kg, gm, Ltr, Pcs, Pkt, Box, peti, pao, chhatak, darjan or null",',
      '      "spokenAmount": rupee_total_if_spoken_else_null,',
      '      "unitRate": explicit_per_unit_rate_if_spoken_else_null,',
      '      "rateUnit": "unit the rate is per (Kg, Ltr, Pcs ...) or null"',
      '    }',
      '  ],',
      '  "unreadText": ["heard words no line uses"]',
      '}',
      '',
      'Examples:',
      '- "forchun tel 2 packet" -> itemText: "forchun tel", qty: 2, unit: "packet", spokenAmount: null',
      '- "ek pao cheeni" -> itemText: "cheeni", qty: 0.25, unit: "Kg", spokenAmount: null',
      '- "pachas rupiya ri cheeni" -> itemText: "cheeni", qty: null, unit: null, spokenAmount: 50',
      '- "item A 1950" -> itemText: "item A", qty: null, unit: null, spokenAmount: 1950',
      '- "shrma ji ra khata mein" -> paymentMode: "CREDIT", partyText: "shrma ji"',
      '- "do kurkure bees ke" (not in dictionary) -> itemText: "kurkure", qty: 2, spokenAmount: 20, action: "ADD"',
      '- "cheeni 3 kilo kar do" (cheeni already on bill) -> itemText: "cheeni", qty: 3, unit: "Kg", action: "SET"',
      '',
      'Worked examples (said -> output):',
      ...VOICE_PROMPT_EXAMPLES.map((e) => `- said: "${e.said}" -> ${JSON.stringify(e.output)}`),
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Builds a grounded multimodal prompt for ORDER lists, PURCHASE wholesaler bills,
   * or KACHA_BILL rough handwritten slips.
   */
  public buildImagePrompt(
    mode: BillImageMode,
    ctx: ShopCatalogContext,
    caption?: string,
  ): string {
    const dict = buildCompactCatalogSummary(ctx);
    const modeInstructions: Record<BillImageMode, string> = {
      ORDER:
        'This image is a customer handwritten grocery order list (Hindi/Mewari/English). Extract each requested item, quantity, unit, and any spoken/written rupee amount. Set voucherType="SALES".',
      PURCHASE:
        'This image is a wholesaler/distributor purchase invoice (printed or handwritten). Extract supplier partyText, partyGstin (if visible), invoiceDate (YYYY-MM-DD if visible), and each line with itemText, qty, unit, unitRate, line total as spokenAmount, plus printed hsnCode (4-8 digits) and gstSlab (total GST %: 0, 5, 12, 18, 28 or 40 — sum CGST%+SGST% if split) whenever visible. Set voucherType="PURCHASE".',
      KACHA_BILL:
        'This image is a rough handwritten kirana KACHA BILL / PARCHI. Some lines may ONLY have a rupee price (e.g. "50", "220/-") with NO item name, while other lines have an item name + total price (e.g. "forchun tel 290", "cheeni 50"). NEVER hallucinate an item name for a price-only line — set itemText: null and spokenAmount: <number> so Kiran computes an instant grand total safely! Exclude bottom "Total" summary rows from lines[].',
    };

    return [
      'You are Kiran, an expert Indian kirana OCR & billing assistant.',
      modeInstructions[mode],
      caption ? `Shopkeeper caption/note: "${caption}"` : '',
      'Return strict JSON ONLY matching the schema below. Do NOT compute GST or sum totals yourself.',
      '',
      'Shop Dukaan Dictionary (Items, spelling hints only):',
      JSON.stringify(dict.items),
      '',
      'Output JSON schema:',
      '{',
      '  "transcript": "plain text summary of all lines read from image",',
      '  "voucherType": "SALES" | "PURCHASE",',
      '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
      '  "partyText": "party name if written or null",',
      '  "partyGstin": "15-char GSTIN if written or null",',
      '  "invoiceDate": "YYYY-MM-DD if written or null",',
      '  "paymentCue": "PAID if the slip shows paid / jama / cash received, CREDIT if it shows udhaar / baki / khata / credit, else null",',
      '  "lines": [',
      '    {',
      '      "rawText": "exact handwritten/printed line",',
      '      "itemText": "item text or null for price-only lines",',
      '      "qty": number_or_null,',
      '      "unit": "unit string or null",',
      '      "spokenAmount": number_or_null,',
      '      "unitRate": number_or_null,',
      '      "rateUnit": "unit the rate is per or null",',
      '      "hsnCode": "4-to-8-digit HSN/SAC string if printed on bill else null",',
      '      "gstSlab": "total GST slab number (0 | 5 | 12 | 18 | 28 | 40) if printed on bill else null"',
      '    }',
      '  ]',
      '}',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Sends one Gemini request. Retries exactly once (two calls in total) on a
   * network error or a 5xx reply. A 4xx reply is returned as-is, never retried.
   */
  private async sendGeminiRequest(url: string, body: string): Promise<Response> {
    const send = () =>
      this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    let response: Response;
    try {
      response = await send();
    } catch {
      return send();
    }
    return response.status >= 500 ? send() : response;
  }

  private async callGeminiJson(
    parts: Array<Record<string, unknown>>,
    shopId?: string,
  ): Promise<RawGeminiExtraction> {
    const url = `${this.apiBaseUrl}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });
    // One retry (spec 4.5): on a network error or a 5xx reply. Never on 4xx or a bad reply body.
    const response = await this.sendGeminiRequest(url, body);

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `Gemini API error (${response.status}): ${errBody.slice(0, 300)}`,
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    // Usage hook: optional, never throws, skipped when Gemini omits usageMetadata.
    const usageMeta = payload.usageMetadata;
    if (this.onUsage && usageMeta) {
      const promptTokens = Number(usageMeta.promptTokenCount ?? 0) || 0;
      const outputTokens = Number(usageMeta.candidatesTokenCount ?? 0) || 0;
      const totalTokens =
        Number(usageMeta.totalTokenCount ?? promptTokens + outputTokens) || 0;
      try {
        this.onUsage({
          ...(shopId ? { shopId } : {}),
          model: this.model,
          promptTokens,
          outputTokens,
          totalTokens,
          estimatedCostInr: estimateGeminiCostInr(this.model, promptTokens, outputTokens),
        });
      } catch {
        // A logging hook must not break parsing.
      }
    }

    const rawText = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini API returned empty content');
    }

    const cleaned = stripCodeFences(rawText);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(cleaned);
    } catch {
      // Not JSON: keep the whole reply as one "Not understood" entry (spec 4.2).
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: cleaned };
    }
    if (!isPlainObject(parsedJson)) {
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: parsedJson };
    }
    return { ...readGeminiExtraction(parsedJson), rawReply: parsedJson };
  }

  /**
   * Parses a Hindi/Mewari/Hinglish voice note (base64 audio) or text transcript,
   * then runs deterministic `@kirana/shared` matching, Indian unit conversion, and
   * spoken price-to-qty/pack inference.
   */
  public async parseVoiceOrder(
    input: VoiceOrderInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const plainText = (input.transcript ?? input.text ?? '').trim();
    const hasAudio = Boolean(input.audioBase64 && input.audioBase64.trim().length > 0);
    const invoiceDate = input.invoiceDate ?? todayIsoDate();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && (hasAudio || plainText.length > 0)) {
      const prompt = this.buildVoicePrompt(ctx, input.voucherTypeHint, input.currentCart);
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];

      if (hasAudio) {
        parts.push({
          inlineData: {
            mimeType: input.mimeType ?? 'audio/ogg',
            data: input.audioBase64!.trim(),
          },
        });
      }
      if (plainText) {
        parts.push({ text: `Utterance: ${plainText}` });
      }

      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else if (plainText.length > 0) {
      rawExtraction = deterministicParseTextOrder(
        plainText,
        ctx,
        input.voucherTypeHint,
        invoiceDate,
      );
      source = 'FALLBACK';
    } else if (hasAudio) {
      // Offline dev mock when GEMINI_API_KEY is unset and only audio bytes were sent
      rawExtraction = {
        transcript: '[Offline dev mode: set GEMINI_API_KEY to transcribe audio]',
        voucherType: input.voucherTypeHint ?? 'SALES',
        paymentMode: 'CASH',
        partyText: null,
        invoiceDate,
        lines: [],
      };
      source = 'FALLBACK';
    } else {
      throw new Error('Either audioBase64 or transcript/text must be provided');
    }

    if (source === 'GEMINI') {
      // Words the transcript has but no line, party or AI "unreadText" accounts for (spec 4.4).
      const usedTexts = [
        ...rawExtraction.lines.map((l) => l.rawText),
        rawExtraction.partyText ?? '',
        ...(rawExtraction.unreadText ?? []),
      ].filter((t) => t.trim().length > 0);
      const uncovered = findUnreadSpans(rawExtraction.transcript || plainText, usedTexts);
      rawExtraction.unreadText = [...new Set([...(rawExtraction.unreadText ?? []), ...uncovered])];
    }

    const { lines, draftLines, estimatedTotal, detectedPartyText } = postProcessRawLines(
      rawExtraction.lines,
      withCartItemsForMatching(ctx, input.currentCart),
      {
        fillUnresolved: Boolean(input.fillUnresolvedLines),
        partyText: rawExtraction.partyText,
        trustAiFields: source === 'GEMINI',
      },
    );
    const party = resolvePartyDeterministically(
      rawExtraction.partyText || detectedPartyText,
      ctx.parties,
      {
        utterance: rawExtraction.transcript || plainText,
        lineItemTexts: lines.map((l) => l.itemText ?? '').filter(Boolean),
        items: ctx.items,
        requireCue: true,
      },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: 'VOICE',
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || plainText,
      voucherType:
        rawExtraction.voucherType ?? input.voucherTypeHint ?? 'SALES',
      paymentMode: rawExtraction.paymentMode ?? 'CASH',
      invoiceDate: rawExtraction.invoiceDate ?? invoiceDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
    };
  }

  /**
   * Parses a handwritten grocery list (`ORDER`), wholesaler bill (`PURCHASE`), or
   * rough handwritten slip (`KACHA_BILL`). For `KACHA_BILL`, reconciles all lines via
   * `@kirana/shared`'s `reconcileKachaBillLines(...)` to return an instant grand total
   * immediately plus 1-tap hints for price-only lines.
   */
  public async parseBillImage(
    input: BillImageInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const invoiceDate = input.invoiceDate ?? todayIsoDate();
    const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
    const fallbackText = (input.fallbackText ?? input.caption ?? '').trim();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && hasImage) {
      const prompt = this.buildImagePrompt(input.mode, ctx, input.caption);
      const parts: Array<Record<string, unknown>> = [
        { text: prompt },
        {
          inlineData: {
            mimeType: input.mimeType ?? 'image/jpeg',
            data: input.imageBase64!.trim(),
          },
        },
      ];
      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else {
      source = 'FALLBACK';
      if (input.mode === 'KACHA_BILL') {
        const kachaRawLines =
          input.rawKachaLines ??
          (fallbackText ? parseFallbackKachaTextToLines(fallbackText) : []);
        rawExtraction = {
          transcript: fallbackText || kachaRawLines.map((l) => l.rawText ?? String(l.amount)).join('\n'),
          voucherType: 'SALES',
          paymentMode: CREDIT_HINT_RE.test(fallbackText)
            ? 'CREDIT'
            : UPI_HINT_RE.test(fallbackText)
              ? 'UPI'
              : 'CASH',
          partyText: extractPartyAndCleanUtterance(fallbackText, ctx.parties, ctx.items).partyText,
          invoiceDate: input.invoiceDate ?? null,
          lines: kachaRawLines.map((kl) => ({
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            itemText: kl.itemText ?? null,
            qty: kl.qty ?? null,
            unit: kl.unit ?? null,
            spokenAmount: kl.amount,
            unitRate: null,
          })),
        };
      } else {
        rawExtraction = deterministicParseTextOrder(
          fallbackText,
          ctx,
          input.mode === 'PURCHASE' ? 'PURCHASE' : 'SALES',
          invoiceDate,
        );
      }
    }

    const party = resolvePartyDeterministically(rawExtraction.partyText, ctx.parties, {
      lineItemTexts: rawExtraction.lines.map((l) => l.itemText ?? '').filter(Boolean),
      items: ctx.items,
    });
    const voucherType: InvoiceVoucherType =
      input.mode === 'PURCHASE'
        ? 'PURCHASE'
        : rawExtraction.voucherType ?? 'SALES';
    const paymentMode: PaymentMode = rawExtraction.paymentMode ?? 'CASH';
    const resolvedDate = rawExtraction.invoiceDate ?? invoiceDate;

    // Special path for KACHA_BILL: deterministic reconciliation via @kirana/shared!
    if (input.mode === 'KACHA_BILL') {
      const kachaInputs: KachaBillLineInput[] = [];

      if (source === 'FALLBACK' && input.rawKachaLines && input.rawKachaLines.length > 0) {
        kachaInputs.push(...input.rawKachaLines);
      } else {
        for (let i = 0; i < rawExtraction.lines.length; i++) {
          const rl = rawExtraction.lines[i];
          const amount =
            rl.spokenAmount ??
            (rl.qty && rl.unitRate ? round2(rl.qty * rl.unitRate) : undefined);
          if (amount === undefined || amount <= 0) continue;
          kachaInputs.push({
            lineId: `kacha_${i + 1}`,
            rawText: rl.rawText || `${rl.itemText ?? ''} ${amount}`.trim(),
            ...(rl.itemText?.trim() ? { itemText: rl.itemText.trim() } : {}),
            ...(rl.qty !== undefined && rl.qty !== null ? { qty: rl.qty } : {}),
            ...(rl.unit?.trim() ? { unit: rl.unit.trim() } : {}),
            amount: round2(amount),
          });
        }
      }

      const kachaBillResult = reconcileKachaBillLines(
        kachaInputs,
        ctx.items,
        ctx.benchmarks ?? [],
      );

      const itemById = new Map(ctx.items.map((it) => [it.id, it]));
      const lines: ParsedLineResolution[] = [];
      const draftLines: InvoiceLineInput[] = [];

      for (const kl of kachaBillResult.lines) {
        const matchedItem = kl.matchedItemId
          ? itemById.get(kl.matchedItemId)
          : undefined;

        if (kl.status === 'AUTO_RESOLVED' && matchedItem && kl.qty && kl.unit) {
          const rate = kl.effectiveRate ?? matchedItem.sellingPrice;
          const isLoose = Boolean(matchedItem.isLooseItem);
          const needsOverride = isLoose || round2(kl.qty * rate) !== kl.amount;
          const draftLine = buildInvoiceLineInputFromItem({
            item: matchedItem,
            qty: kl.qty,
            unit: kl.unit,
            conversionFactor: kl.conversionFactor ?? 1,
            baseQty: kl.baseQty ?? kl.qty,
            rate: isLoose ? matchedItem.sellingPrice : rate,
            ...(needsOverride ? { overrideLineTotal: kl.amount } : {}),
          });
          draftLines.push(draftLine);

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status: 'AUTO_MATCH',
            reason: kl.reason,
            matchedItem,
            draftLine,
            itemCandidates: [
              {
                itemId: matchedItem.id,
                itemName: matchedItem.name,
                score: 1,
                matchedOn: 'exact',
                sellingPrice: matchedItem.sellingPrice,
                baseUnit: matchedItem.baseUnit,
              },
            ],
            spokenAmount: kl.amount,
            parsedQty: kl.qty,
            parsedUnit: kl.unit,
          });
        } else {
          const candidateSummaries: ItemCandidateSummary[] = kl.priceHints.map((h) => {
            const it = itemById.get(h.itemId);
            return {
              itemId: h.itemId,
              itemName: h.itemName,
              score: h.confidence,
              matchedOn: h.matchQuality,
              sellingPrice: it?.sellingPrice ?? h.effectiveRate,
              baseUnit: it?.baseUnit ?? h.unit,
            };
          });

          const status: MatchDecision =
            kl.status === 'UNKNOWN_ITEM' && candidateSummaries.length === 0
              ? 'UNKNOWN'
              : 'CLARIFY';

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status,
            clarificationType:
              kl.status === 'NEEDS_CLARIFICATION'
                ? kl.matchedItemId
                  ? 'PRICING_AMBIGUOUS'
                  : 'ITEM_AMBIGUOUS'
                : 'UNKNOWN_ITEM',
            reason: kl.reason,
            ...(matchedItem ? { matchedItem } : {}),
            itemCandidates: candidateSummaries,
            spokenAmount: kl.amount,
            ...(kl.suggestedHsnCode ? { suggestedHsnCode: kl.suggestedHsnCode } : {}),
            ...(kl.suggestedGstSlab !== undefined
              ? { suggestedGstSlab: kl.suggestedGstSlab }
              : {}),
          });
        }
      }

      const { draftStatus, needsClarification } = deriveDraftStatus(
        party,
        lines,
        kachaBillResult,
      );

      return {
        mode: 'KACHA_BILL',
        source,
        rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
        transcript: rawExtraction.transcript || fallbackText,
        voucherType,
        paymentMode,
        invoiceDate: resolvedDate,
        party,
        lines,
        draftLines,
        draftStatus,
        needsClarification,
        estimatedTotal: kachaBillResult.instantGrandTotal,
        kachaBillResult,
        invoiceDateRead: rawExtraction.invoiceDate ?? null,
        ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
      };
    }

    // Standard ORDER or PURCHASE image flow
    const { lines, draftLines, estimatedTotal } = postProcessRawLines(
      rawExtraction.lines,
      ctx,
      { voucherType, partyText: rawExtraction.partyText, trustAiFields: source === 'GEMINI' },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: input.mode,
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || fallbackText,
      voucherType,
      paymentMode,
      invoiceDate: resolvedDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
      invoiceDateRead: rawExtraction.invoiceDate ?? null,
      ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
    };
  }
}

export async function parseVoiceOrder(
  input: VoiceOrderInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseVoiceOrder(input, ctx);
}

export async function parseBillImage(
  input: BillImageInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseBillImage(input, ctx);
}
