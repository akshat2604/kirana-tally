import { analyzeSpokenPack } from '@kirana/shared';
import { findSpokenPackAlternate } from '../units.js';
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
