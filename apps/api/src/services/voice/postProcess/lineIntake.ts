import { cleanSpokenItemName, extractSpokenRate, matchCatalogItem, parseIndianQuantity, reconcileQtyRateAmount } from '@kirana/shared';
import { normalizeMewariQuantityText, stripMewariLinkers } from '../text.js';
import { DIMENSION_RE, PACK_SIZE_THEN_COUNT_RE } from '../fallbackParser.js';
import { type LineContext, type PostProcessState } from './context.js';

export function applySpokenRate(line: LineContext, state: PostProcessState): 'done' | void {
  // A per-unit rate spoken with the item ("kaju 250 gram 1000 rupaye kilo") is a rate, not an
  // amount, and never part of the name. Looked for in the item text first, then the utterance.
  const aiRateGiven = line.trust && line.unitRate !== undefined;
  const rateInItem =
    line.itemText && !aiRateGiven ? extractSpokenRate(line.itemText) : undefined;
  line.spokenRate = aiRateGiven ? undefined : (rateInItem ?? extractSpokenRate(line.rawText));
  line.rateRemainder = rateInItem ? rateInItem.remainingText : undefined;
  if (line.spokenRate) {
    if (line.unitRate === undefined) line.unitRate = line.spokenRate.rate;
    if (line.spokenAmount !== undefined && line.spokenAmount === line.spokenRate.rate) {
      line.spokenAmount = undefined;
    }
    if (line.spokenRate.perUnit && !line.unit) {
      line.unit = line.spokenRate.perUnit;
      line.unitWasExplicit = true;
    }
    if (rateInItem) line.itemText = line.rateRemainder || undefined;
  }
}

export function indianQuantityProbe(line: LineContext, state: PostProcessState): 'done' | void {
  // Deterministically parse Indian quantities / rupee phrases if Gemini left them raw
  const probeText = normalizeMewariQuantityText(
    line.spokenRate ? line.spokenRate.remainingText : line.rawText || line.itemText || '',
  );
  const probeNeeded = line.trust
    ? line.qty === undefined && line.spokenAmount === undefined
    : (line.qty === undefined && line.spokenAmount === undefined) ||
      Boolean(line.unit && /^(?:pao|pav|paav|chhatak|chhatank|chatak|darjan|dozen|gm|gram|grams|ml)$/i.test(line.unit));
  if (probeText && probeNeeded) {
    const pq = parseIndianQuantity(probeText);
    if (pq) {
      if (pq.rupeeAmount !== undefined && line.spokenAmount === undefined) {
        line.spokenAmount = pq.rupeeAmount;
        const rem = stripMewariLinkers(pq.remainingText);
        if (rem) line.itemText = rem;
      } else if (pq.qty > 0 && pq.unit !== 'INR') {
        if (line.qty === undefined || (!line.trust && line.unit && pq.rawUnit)) {
          line.qty = pq.qty;
          if (pq.rawUnit) {
            line.unit = pq.unit;
            line.unitWasExplicit = true;
          }
        }
        const rem = stripMewariLinkers(pq.remainingText);
        // An item name that is just the whole phrase (the AI gave no name) is replaced by what is left.
        if (rem && (!line.itemText || line.itemText === line.rawText || line.itemText === line.rateRemainder)) {
          line.itemText = rem;
        }
      }
    }
  }
}

export function cleanSpokenName(line: LineContext, state: PostProcessState): 'done' | void {
  // Spoken product name only: no numbers, units or rate words ("kaju 250 gram kilo" -> "kaju").
  // A name that already matches the catalog as said ("7 up", "parle 20-20") is kept as is.
  // A size ("16 mm area") keeps its number: the number is part of the product name.
  if (line.itemText && (DIMENSION_RE.test(line.rawText) || PACK_SIZE_THEN_COUNT_RE.test(line.rawText))) {
    line.itemText = line.itemText.replace(/\s+/g, ' ').trim();
  } else if (line.itemText) {
    // Name cleanup only strips quantity and rate words from the name; it never changes qty or rate.
    const cleaned = cleanSpokenItemName(line.itemText);
    if (cleaned !== line.itemText && matchCatalogItem(line.itemText, state.ctx.items).decision !== 'AUTO_MATCH') {
      line.itemText = cleaned;
    }
  }
}

export function normalizeQtyUnit(line: LineContext, state: PostProcessState): 'done' | void {
  // A rate with no quantity and no amount: one unit at that rate, flagged for the owner to check.
  line.rateOnlyGuess = Boolean(line.spokenRate) && line.qty === undefined && line.spokenAmount === undefined;

  // Also normalize if Gemini supplied `qty: 250, unit: "gm"` or `qty: 1, unit: "pao"`
  if (line.qty !== undefined && line.unit) {
    const unitCheck = parseIndianQuantity(`${line.qty} ${line.unit}`);
    if (unitCheck && unitCheck.qty > 0 && unitCheck.unit !== 'INR' && unitCheck.rawUnit) {
      // Keep alternate pack units (Box/Pkt/Bag) intact, convert metric/pao/darjan cleanly
      const lowerU = line.unit.toLowerCase();
      if (
        /^(?:g|gm|gms|grm|gram|grams|ml|pao|pav|paav|chhatak|chhatank|chatak|darjan|dozen|doz|dz)$/.test(
          lowerU,
        )
      ) {
        line.qty = unitCheck.qty;
        line.unit = unitCheck.unit;
        line.unitWasExplicit = true;
      }
    }
  }
}

export function reconcileQtyRate(line: LineContext, state: PostProcessState): 'done' | void {
  // Spoken qty x rate must equal the spoken amount. A mismatch keeps qty and rate (the total
  // follows them) and flags the line. A missing qty comes from amount / rate.
  const qtyRate = reconcileQtyRateAmount({ qty: line.qty, unitRate: line.unitRate, amount: line.spokenAmount });
  if (qtyRate.mismatch) {
    line.lineFlag = qtyRate.mismatch;
    line.unitRate = qtyRate.rate;
    line.spokenAmount = qtyRate.total;
  } else if (line.qty === undefined && line.unitRate !== undefined && qtyRate.qty !== undefined) {
    line.qty = qtyRate.qty;
  }
}
