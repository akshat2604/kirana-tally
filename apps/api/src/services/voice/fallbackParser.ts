import { type StockItem, extractSpokenRate, parseIndianQuantity, matchCatalogItem, round2, type InvoiceVoucherType, type PaymentMode, matchParty, type KachaBillLineInput } from '@kirana/shared';
import { type RawExtractedLine, type ShopCatalogContext, type RawGeminiExtraction, type VoiceLineAction } from './types.js';
import { normalizeMewariQuantityText, EXPLICIT_RUPEE_RE, stripMewariLinkers, todayIsoDate } from './text.js';
import { EXPLICIT_UNIT_TOKEN_RE, stripTrailingPackPhrase } from './units.js';
import { extractPartyAndCleanUtterance, looksLikeCatalogItem } from './party.js';
import { detectSpokenCorrection } from './corrections.js';

export const CREDIT_HINT_RE =
  /\b(?:khata|khate|udhaar|udhar|baaki|baki|credit|account\s+mein|likh\s+(?:do|lo|dena))\b|खात[ेा]|उधार|बाकी/i;

export const UPI_HINT_RE =
  /\b(?:upi|phonepe|phone\s*pay|gpay|google\s*pay|paytm|online|qr|scan)\b|यूपीआई/i;

export const PURCHASE_HINT_RE =
  /\b(?:purchase|kharid|kharida|stock\s*in|maal\s+aaya|wholesaler|distributor|supplier\s+bill|inward)\b|खरीद/i;

/** A length/size word after a number: 16 mm, 2 inch, 3 ft, 10 cm. */
export const DIMENSION_RE = /\b\d+(?:\.\d+)?\s*(?:mm|cm|inch|inches|ft|feet|m)\b/i;

/**
 * A pack size, the item, then a count of packs: "500 ml oil 2 bottle" = 2 bottles of 500 ml oil.
 * The size stays in the product name; the count is the quantity.
 */
export const PACK_SIZE_THEN_COUNT_RE =
  /^\s*(\d+(?:\.\d+)?\s*(?:kgs|kg|kilos|kilo|grams|gram|gms|gm|g|ltrs|ltr|litres|litre|liters|liter|ml|l)\b)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+(?:bottles?|packets?|pkts?|packs?|pouch(?:es)?|tins?|dabba|dibba|boxes|box|bags?)\s*$/i;

export function parseSingleFallbackLine(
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

export function deterministicParseTextOrder(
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

export function parseFallbackKachaTextToLines(text: string): KachaBillLineInput[] {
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
