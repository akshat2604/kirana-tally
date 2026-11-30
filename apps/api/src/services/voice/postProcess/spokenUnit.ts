import { analyzeSpokenPack } from '@kirana/shared';
import { packGroupOf, spokenPackWord, findSpokenPackAlternate, spokenUnitDiffersFromItem } from '../units.js';
import { type LineWithItem, type PostProcessState, findBenchmarkForItem } from './context.js';

export function spokenUnitAndPack(line: LineWithItem, state: PostProcessState): 'done' | void {
  // itemMatch.decision === 'AUTO_MATCH'
  line.matchedItem = line.guessedFromAmbiguous
    ? line.itemMatch.candidates[0]!.item
    : line.itemMatch.bestMatch!;
  line.benchmark = findBenchmarkForItem(line.matchedItem, state.ctx.benchmarks);

  // "one sugar ₹500": for loose goods, "one" with a rupee amount is just an article, so the
  // quantity comes from the amount. A spoken measure ("1 kilo sugar 500") is respected.
  const pack = analyzeSpokenPack(`${line.rawText} ${line.raw.unit ?? ''}`);
  line.spokenPackText = `${line.rawText} ${line.raw.unit ?? ''}`;
  line.ownAlt = findSpokenPackAlternate(line.matchedItem, line.spokenPackText);
  if (line.ownAlt) {
    // "ek parle g carton": bill the item's own Carton (1 Carton = 48 Pkt) at its alternate rate.
    line.unit = line.ownAlt.unit;
    line.unitWasExplicit = true;
  } else if (
    line.matchedItem.isLooseItem &&
    line.spokenAmount !== undefined &&
    line.unitRate === undefined &&
    !pack.hasMeasure &&
    (line.qty === undefined || line.qty === 1)
  ) {
    line.qty = undefined;
    line.unit = undefined;
    line.unitWasExplicit = false;
    // A bag/box this item has no size for: bill by amount and ask the shopkeeper to check.
    if (pack.packUnit) line.guessedFromAmbiguous = `${line.itemText} (${pack.packUnit} size not set)`;
  }
}

export function spokenUnitCheck(line: LineWithItem, state: PostProcessState): 'done' | void {
  // Path B: Explicit quantity (or default 1) -> convert to base units & resolve rate deterministically
  line.finalQty = line.qty !== undefined && line.qty > 0 ? line.qty : 1;
  line.requestedUnit = line.unitWasExplicit && line.unit ? line.unit : line.matchedItem.baseUnit;
  if (line.rateOnlyGuess) {
    line.guessedFromAmbiguous = `${line.itemText} (qty not said, 1 ${line.requestedUnit} at ₹${line.unitRate})`;
  }

  // The speaker named a unit the item does not sell in ("1 bori cheeni" on a Kg item, "5 kilo atta"
  // on a 10Kg Bag item). The owner's rule: that unit is kept as said and the line is checked. No
  // conversion to a pack, a pack size or another unit, and no loose-item swap.
  line.spokenUnitMismatch =
    line.unitWasExplicit && line.unit !== undefined && !line.ownAlt && spokenUnitDiffersFromItem(line.unit, line.matchedItem);
  if (line.spokenUnitMismatch) {
    line.guessedFromAmbiguous = `${line.itemText} (unit differs from the item's unit)`;
  }

  // Spoken pack word the item has no alternate for ("2 carton" of a Kg item): flag, do not drop.
  const spokenWord = spokenPackWord(line.spokenPackText);
  if (
    spokenWord &&
    !line.ownAlt &&
    !line.guessedFromAmbiguous &&
    packGroupOf(line.matchedItem.baseUnit) !== spokenWord.group
  ) {
    line.guessedFromAmbiguous = `${line.itemText} (${spokenWord.word} size not set)`;
  }
}
