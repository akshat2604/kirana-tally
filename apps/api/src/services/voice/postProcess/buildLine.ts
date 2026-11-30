import { resolveUnitPrice, round2, toBaseUnits } from '@kirana/shared';
import { spokenUnitDisplay, GENERIC_COUNT_UNITS, rateInUnit } from '../units.js';
import { type LineWithItem, type PostProcessState, findBenchmarkForItem } from './context.js';

export function convertToBaseUnit(line: LineWithItem, state: PostProcessState): 'done' | void {
  line.convQty = line.finalQty;
  line.convUnit = line.matchedItem.baseUnit;
  line.convFactor = 1;
  line.baseQty = line.finalQty;

  if (line.spokenUnitMismatch && line.unit) {
    // Kept as spoken (qty, unit); no stock conversion is known, so baseQty equals qty and the line is checked.
    line.convUnit = spokenUnitDisplay(line.unit);
  } else {
    try {
      const conv = toBaseUnits(line.finalQty, line.requestedUnit, line.matchedItem);
      line.convQty = conv.qty;
      line.convUnit = conv.unit;
      line.convFactor = conv.conversionFactor;
      line.baseQty = conv.baseQty;
    } catch {
      // Unrecognized spoken unit (e.g. "packet" on an item whose baseUnit is "Pcs") -> use baseUnit safely
      const conv = toBaseUnits(line.finalQty, line.matchedItem.baseUnit, line.matchedItem);
      line.convQty = conv.qty;
      line.convUnit = conv.unit;
      line.convFactor = conv.conversionFactor;
      line.baseQty = conv.baseQty;
    }
  }
}

export function resolveLineRate(line: LineWithItem, state: PostProcessState): 'done' | void {
  // A rate per a unit the speaker named ("1 kilo kela 50 rupe") is restated per the unit the line
  // bills in. A unit that cannot be converted to the billed unit blocks the line (total 0, Check).
  // A kept-as-spoken unit takes the spoken rate as it is.
  let rateUnitBlock: string | undefined;
  line.lineUnitRate = line.unitRate;
  if (line.unitRate !== undefined && line.rateUnit && !line.spokenUnitMismatch) {
    line.lineUnitRate = rateInUnit(line.unitRate, line.rateUnit, line.convUnit);
    if (line.lineUnitRate === undefined) {
      rateUnitBlock = `Rate is per ${line.rateUnit} but item is sold per ${line.convUnit}`;
      line.lineUnitRate = 0;
    }
  }
  line.rateUnitBlock = rateUnitBlock;

  line.rate = line.matchedItem.sellingPrice;
  line.overrideLineTotal = undefined;

  if (line.lineUnitRate !== undefined && line.lineUnitRate >= 0) {
    line.rate = round2(line.lineUnitRate);
  } else if (line.spokenAmount !== undefined && line.spokenAmount > 0) {
    line.rate = round2(line.spokenAmount / line.convQty);
    if (round2(line.convQty * line.rate) !== round2(line.spokenAmount)) {
      line.overrideLineTotal = round2(line.spokenAmount);
    }
  } else if (line.spokenUnitMismatch) {
    // A generic count word ("packet", "piece", "bottle") takes the item's selling price as a flagged
    // suggestion. A size unit (Kg, Bag, Box) has no price for it: 0, the owner sets it (or a suggestion fills it below).
    const countWord = GENERIC_COUNT_UNITS.has(spokenUnitDisplay(line.unit ?? ''));
    line.rate = countWord ? line.matchedItem.sellingPrice : 0;
  } else {
    try {
      const resolved = resolveUnitPrice(
        line.matchedItem,
        line.convUnit,
        line.itemMatch.bestMatch === line.matchedItem ? line.benchmark : findBenchmarkForItem(line.matchedItem, state.ctx.benchmarks),
      );
      line.rate =
        resolved.catalogPrice > 0 ? resolved.catalogPrice : resolved.referencePrice;
    } catch {
      line.rate = round2(line.matchedItem.sellingPrice * line.convFactor);
    }
  }
}
