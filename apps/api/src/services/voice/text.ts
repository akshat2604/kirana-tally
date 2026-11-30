export const EXPLICIT_RUPEE_RE =
  /₹|\/-|\b(?:rs\.?|inr|rupee|rupees|rupaye|rupay|rupya|rupiya|rupiye)\b|रुपये|रुपए|रुपया|रु\b/i;

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Normalizes Mewari / Marwari postpositions (`ra`, `ri`, `re`, `रा`, `री`, `रे`) into
 * standard Hindi (`ki`) right after rupee/quantity terms so `@kirana/shared`'s
 * `parseIndianQuantity` strips them cleanly (e.g. `"pachas rupiya ri cheeni"` -> `"cheeni"`).
 */
export function normalizeMewariQuantityText(text: string): string {
  return text
    .replace(
      /(\b(?:rs\.?|rupiya|rupiye|rupaye|rupay|rupya|rupees?|pao|kilo|kg|ltr|litre|gram|gm|darjan|box|peti|pkt|packet)\b|₹|\/-|रुपया|रुपये|पाव|किलो)\s+(?:ri|ra|re|री|रा|रे)\b/gi,
      '$1 ki',
    )
    .replace(/\b(?:de\s+do|dedo|dena|chahiye|bhej\s+do|add\s+karo|kar\s+do|दे\s*दो|देना)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripMewariLinkers(text: string): string {
  return text
    .replace(/^(?:for|of|ri|ra|re|ki|ka|ke|ko|ne|री|रा|रे|की|का|के)\s+/i, '')
    .replace(/\s+(?:ri|ra|re|ki|ka|ke|ko|ne|री|रा|रे|की|का|के)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/** Lowercase words of a spoken name, without punctuation. */
export function spokenWords(text: string): string[] {
  return normalizePartyKey(text).split(' ').filter(Boolean);
}

export function normalizePartyKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function spokenTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
}
