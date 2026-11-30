// Unit spellings, unit change and unit chips for cart lines.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { COMMON_UNITS, canonicalUnitSpelling, sameUnit } from '@kirana/shared';
import type { Language } from '../../types';
import { round3 } from './ids';

const UNIT_WORDS: Record<string, { en: string; hi: string }> = {
  kg: { en: 'kg', hi: 'किलो' },
  kgs: { en: 'kg', hi: 'किलो' },
  l: { en: 'L', hi: 'लीटर' },
  ltr: { en: 'L', hi: 'लीटर' },
  litre: { en: 'L', hi: 'लीटर' },
  liter: { en: 'L', hi: 'लीटर' },
  pcs: { en: 'pcs', hi: 'नग' },
  pc: { en: 'pcs', hi: 'नग' },
  nos: { en: 'pcs', hi: 'नग' },
  pkt: { en: 'pkt', hi: 'पैकेट' },
  packet: { en: 'pkt', hi: 'पैकेट' },
};

/** Unit as the shopkeeper reads it: kg / L / pcs / pkt (Hindi: किलो / लीटर / नग / पैकेट). */
export function unitWord(unit: string, lang: Language): string {
  const known = UNIT_WORDS[unit.trim().toLowerCase()];
  return known ? known[lang === 'hi' ? 'hi' : 'en'] : unit;
}

/** Check reason set when a line's unit is not the item's own unit or an alternate unit of it. */
export const UNIT_DIFFERS_CHECK_REASON = "Unit differs from the item's unit";

/** The fields of a bill line (cart or kacha draft) that a unit change touches. */
export interface UnitEditableLine {
  qty: number;
  rate: number;
  unit: string;
  baseUnit?: string;
  conversionFactor?: number;
  baseQty?: number;
  overrideLineTotal?: number;
  needsCheck?: boolean;
  checkReason?: string;
  note?: string;
}

/**
 * Shopkeeper names the unit of a line ("bag", "kg", "dozen", or any typed word). The quantity is
 * never converted: a bag is written as bag. An item's own alternate unit (e.g. 1 Bag = 30 Kg)
 * takes that unit's price and pack conversion. Any other unit is kept as typed and flagged to check.
 */
export function changeLineUnit<T extends UnitEditableLine>(
  line: T,
  unitText: string,
  item?: { baseUnit: string; alternateUnits?: readonly { unit: string; conversionFactor: number; sellingPrice: number }[] },
): T {
  const typed = unitText.trim();
  if (!typed) return line;
  const baseUnit = line.baseUnit ?? item?.baseUnit ?? line.unit;
  const alt = item?.alternateUnits?.find((a) => sameUnit(a.unit, typed));
  const unit = alt ? alt.unit : (canonicalUnitSpelling(typed) ?? typed);
  // A unit mismatch flag set by an earlier unit change is re-decided here; any other check stays.
  const ownFlag = line.checkReason === UNIT_DIFFERS_CHECK_REASON;
  const { checkReason: _reason, needsCheck: _check, ...rest } = line;
  const keptCheck = ownFlag ? {} : { needsCheck: line.needsCheck, checkReason: line.checkReason };
  const base = { ...rest, ...keptCheck, unit, baseUnit, overrideLineTotal: undefined, note: undefined };

  if (alt) {
    const baseQty = round3(line.qty * alt.conversionFactor);
    return {
      ...base,
      rate: alt.sellingPrice,
      conversionFactor: alt.conversionFactor,
      baseQty,
      note: `${line.qty} ${unit} = ${baseQty} ${baseUnit}`,
    } as T;
  }
  if (sameUnit(unit, baseUnit)) {
    return { ...base, conversionFactor: 1, baseQty: line.qty } as T;
  }
  return {
    ...base,
    conversionFactor: 1,
    baseQty: line.qty,
    needsCheck: true,
    checkReason: UNIT_DIFFERS_CHECK_REASON,
  } as T;
}

/**
 * Unit choices for a line's Unit row: the item's own base unit and alternate units first, then
 * the common units. Synonyms are shown once (sameUnit).
 */
export function unitChipsForItem(
  item?: { baseUnit: string; alternateUnits?: readonly { unit: string }[] },
): string[] {
  const own = item ? [item.baseUnit, ...(item.alternateUnits ?? []).map((a) => a.unit)] : [];
  const chips: string[] = [];
  for (const unit of [...own, ...COMMON_UNITS]) {
    if (!chips.some((c) => sameUnit(c, unit))) chips.push(unit);
  }
  return chips;
}
