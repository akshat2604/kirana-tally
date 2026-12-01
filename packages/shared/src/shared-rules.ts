// Shared business constants, regexes, types, and rounding utilities
// unified across server and mobile (Hotspot refactor Phase 6).

/** Minimum fuzzy match score required to auto-match a spoken or typed customer reference. */
export const AUTO_PARTY_SCORE = 0.85;

/** Spoken or typed cue words indicating customer or credit khata context (Latin and Devanagari). */
export const PARTY_CUE_RE =
  /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|खाता|खाते|उधार|नाम|जी|ग्राहक)(?![\p{L}\p{M}])/iu;

/** GST source of a draft line: ITEM = catalog item with its own GST (approved on read). */
export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';

/** India Standard Time is UTC+05:30 all year (no daylight saving). */
export const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * Today's date in India as YYYY-MM-DD. Bills made between midnight and 05:30 IST get that day,
 * not the previous UTC day. A fixed offset is used so it behaves the same on the server and on
 * phones whatever their time zone setting.
 */
export function todayIsoDate(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Rounds a quantity or price to 3 decimal places with floating-point epsilon stabilization,
 * eliminating negative zero (-0 -> 0). Matches billing/common.ts and billing/ids.ts verbatim.
 */
export function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}
