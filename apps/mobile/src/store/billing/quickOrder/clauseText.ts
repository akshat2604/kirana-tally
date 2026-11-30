// Spoken-clause text helpers for the offline quick-order parser (payment words, sizes, pack counts).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).

export const CREDIT_MODE_RE =
  /\b(?:udhaar|udhar|khata|khate|baaki|baki|credit)\b|उधार|खाता|खाते|बाकी/i;

export const UPI_MODE_RE = /\b(?:upi|phonepe|gpay|google\s*pay|paytm)\b/i;

export const PAYMENT_ONLY_WORD_RE =
  /^(?:udhaar|udhar|khata|khate|khaate|baaki|baki|credit|upi|phonepe|gpay|google|pay|paytm|cash|nakad|mein|me|men|par|pe|se|ko|ka|ki|ke|likho|likh|karo|kardo|kar|do|de|dena|lo|mode|payment|उधार|खाता|खाते|बाकी|में|पर|से|नकद)$/iu;

/** A size such as "16 mm area" keeps its number in the name. Mirrors DIMENSION_RE in apps/api gemini.ts. */
export const OFFLINE_DIMENSION_RE = /\b\d+(?:\.\d+)?\s*(?:mm|cm|inch|inches|ft|feet|m)\b/i;

/** Weight or pack words: a number next to one of these is a quantity, not a size. Mirrors the server. */
export const OFFLINE_WEIGHT_OR_PACK_RE =
  /\b(?:kg|kilo|gram|gm|g|ml|ltr|l|litre|liter|pcs|pc|packet|pkt|box|bag|bottle|dozen|darjan)\b/i;

/** "fortune tel 2 peti": a count right after a pack word at the end of the clause. */
export const TRAILING_PACK_COUNT_RE =
  /^(?:(?:ek|ik|एक)\s+)?(.*\S)\s+(\d+(?:\.\d+)?)\s+(peti|pet|box|dabba|pkt|packet|pack|bag|bori|carton|dozen|darjan|bottle)\s*$/i;

/**
 * Moves a count after a pack word to the front, dropping a leading "ek" (one), which the count replaces:
 * "ek fortune tel 2 peti" -> "2 peti fortune tel".
 */
export function movePackCountFirst(clause: string): string {
  const m = TRAILING_PACK_COUNT_RE.exec(clause);
  return m ? `${m[2]} ${m[3]} ${m[1]}` : clause;
}
