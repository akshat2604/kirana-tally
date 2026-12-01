// Spoken-order text rules shared by the server's voice/text parser and the phone's offline
// parser (moved from apps/api/src/services/voice/{text,corrections}.ts, drift item 4).

/** What a spoken line does to the bill: add, correct (set) or remove an item. */
export type VoiceLineAction = 'ADD' | 'SET' | 'REMOVE';

export const EXPLICIT_RUPEE_RE =
  /₹|\/-|\b(?:rs\.?|inr|rupee|rupees|rupaye|rupay|rupya|rupiya|rupiye)\b|रुपये|रुपए|रुपया|रु\b/i;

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

export const REMOVE_PHRASE_RE =
  /\s*(?:\b(?:hata\s*(?:do|de|dena|diya|dijiye)|hatao|nikal\s*(?:do|de|dena)|nikalo|cancel(?:\s*karo?)?|remove|rehne\s*do|rahne\s*do|mat\s*(?:do|dena|dalo|daalo))\b|हटा\s*(?:दो|दे|दीजिए)|निकाल\s*(?:दो|दे)|रहने\s*दो|मत\s*(?:दो|डालो)|नहीं\s*चाहिए)\s*/giu;

export const TRAILING_NO_RE = /\s+(?:nahi|nahin|nhi|नहीं)\s*$/iu;

export const SET_SUFFIX_RE = /\s+(?:(?:kar|kr)\s*(?:do|de|dena|dijiye|dijie)|karo|कर\s*(?:दो|दे|दीजिए))\s*$/iu;

export const CORRECTION_PREFIX_RE =
  /^(?:(?:nahi|nahin|nhi|na|galat|sorry|matlab|balki|nahi\s+nahi|नहीं|गलत|मतलब)[\s,.!।-]*)+/iu;

export const INSTEAD_OF_RE = /\b\d+(?:\.\d+)?\s*(?:[a-z]+\s+)?(?:ki|ke|की|के)\s+(?:jagah|jagha|जगह)\s+/iu;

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
