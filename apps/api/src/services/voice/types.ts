import { type GeminiUsage } from './cost.js';
import { type Shop, type StockItem, type Party, type GlobalPriceBenchmark, type InvoiceVoucherType, type KachaBillLineInput, type MatchDecision, type InvoiceLineInput, type PricingInferenceResult, type GstSlab, type PaymentMode, type DraftBillStatus, type KachaBillResult } from '@kirana/shared';
import { type ItemKnowledge, type GlobalItemKnowledge } from '@kirana/knowledge';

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
  /** Sampling temperature for every JSON call. Default 0.1 (eval-only override: photo-replay). */
  temperature?: number;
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
import type { VoiceLineAction } from '@kirana/shared';
export type { VoiceLineAction };

export interface BillImageInput {
  imageBase64?: string;
  mimeType?: string;
  mode: BillImageMode;
  caption?: string;
  /** Optional text/OCR lines used in offline dev/mock mode when GEMINI_API_KEY is unset. */
  fallbackText?: string;
  /** Eval-only: `false` leaves out the three photo-rule lines of the image prompt (default on). */
  photoRules?: boolean;
  /** Optional pre-structured kacha lines for deterministic testing/dev fallback. */
  rawKachaLines?: KachaBillLineInput[];
  invoiceDate?: string;
  /**
   * Counter app sets true: a named slip line the shop does not stock (KACHA_BILL, UNKNOWN_ITEM)
   * becomes a provisional new item priced at the slip amount, for review in the cart. Price-only
   * lines are never converted. WhatsApp leaves this unset/false and asks instead.
   */
  fillUnresolvedLines?: boolean;
}

import type { PartyCandidateSummary, ParsedPartyResolution } from '@kirana/shared';
export type { PartyCandidateSummary, ParsedPartyResolution };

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

/** What the parse orchestrators need from the Gemini client: whether a key is set, and one JSON call. */
export interface GeminiJsonTransport {
  readonly isConfigured: boolean;
  callGeminiJson(parts: Array<Record<string, unknown>>, shopId?: string): Promise<RawGeminiExtraction>;
}
