import { extractSpokenRate, parseIndianQuantity } from '@kirana/shared';
import { normalizeMewariQuantityText, stripMewariLinkers } from '../text.js';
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
