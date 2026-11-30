import { extractSpokenRate } from '@kirana/shared';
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
