import { toBaseUnits } from '@kirana/shared';
import { spokenUnitDisplay } from '../units.js';
import { type LineWithItem, type PostProcessState } from './context.js';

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
