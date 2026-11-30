import { spokenTokens } from './text.js';
import { type StockItem, type AlternateUnit, canonicalUnitSpelling, sameUnit } from '@kirana/shared';

export const EXPLICIT_UNIT_TOKEN_RE =
  /\b(?:kg|kgs|kilo|kilos|kilogram|g|gm|gms|grm|gram|grams|chhatak|chhatank|chatak|pao|pav|paav|l|lt|ltr|ltrs|litre|liter|ml|darjan|dozen|doz|nag|pc|pcs|piece|pieces|nos|packet|packets|pkt|pkts|pack|packs|thaili|theli|pudiya|pouch|dabba|dibba|box|boxes|peti|tin|bori|bora|katta|bag|bags)\b|किलो|ग्राम|पाव|छटांक|लीटर|मिली|दर्जन|पीस|नग|पैकेट|थैली|डब्बा|पेटी|बोरी|कट्टा/i;

/** Spoken measure units (weight or volume). A packet item never silently matches one of these. */
export const WEIGHT_VOLUME_UNIT_RE =
  /^(?:kg|kgs|kilo|kilos|kilogram|kilograms|g|gm|gms|gram|grams|ltr|ltrs|l|lt|litre|litres|liter|liters|ml|pao|pav|paav|chhatak|chhatank|chatak)$/i;

export interface MeasureUnit {
  family: 'MASS' | 'VOLUME';
  /** Multiplier to the family base (Kg for MASS, Ltr for VOLUME). */
  toBase: number;
}

export const MEASURE_UNITS: Readonly<Record<string, MeasureUnit | undefined>> = {
  kg: { family: 'MASS', toBase: 1 },
  kgs: { family: 'MASS', toBase: 1 },
  kilo: { family: 'MASS', toBase: 1 },
  kilos: { family: 'MASS', toBase: 1 },
  kilogram: { family: 'MASS', toBase: 1 },
  kilograms: { family: 'MASS', toBase: 1 },
  g: { family: 'MASS', toBase: 0.001 },
  gm: { family: 'MASS', toBase: 0.001 },
  gms: { family: 'MASS', toBase: 0.001 },
  gram: { family: 'MASS', toBase: 0.001 },
  grams: { family: 'MASS', toBase: 0.001 },
  ltr: { family: 'VOLUME', toBase: 1 },
  ltrs: { family: 'VOLUME', toBase: 1 },
  l: { family: 'VOLUME', toBase: 1 },
  lt: { family: 'VOLUME', toBase: 1 },
  litre: { family: 'VOLUME', toBase: 1 },
  litres: { family: 'VOLUME', toBase: 1 },
  liter: { family: 'VOLUME', toBase: 1 },
  liters: { family: 'VOLUME', toBase: 1 },
  ml: { family: 'VOLUME', toBase: 0.001 },
  millilitre: { family: 'VOLUME', toBase: 0.001 },
  milliliter: { family: 'VOLUME', toBase: 0.001 },
};

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Pack words that name a box-like or bag-like alternate unit (carton, peti, bori...). */
export const PACK_WORD_GROUPS: Readonly<Record<'BOX' | 'BAG', readonly string[]>> = {
  BOX: ['box', 'boxes', 'dabba', 'carton', 'cartons', 'peti', 'पेटी', 'डब्बा', 'बॉक्स'],
  BAG: ['bag', 'bags', 'bori', 'bora', 'katta', 'katte', 'बोरी', 'बोरा', 'कट्टा', 'बैग'],
};

export function packGroupOf(word: string): 'BOX' | 'BAG' | undefined {
  const w = word.toLowerCase();
  if (PACK_WORD_GROUPS.BOX.includes(w)) return 'BOX';
  if (PACK_WORD_GROUPS.BAG.includes(w)) return 'BAG';
  return undefined;
}

/** The first box/bag-type pack word spoken in the text ("carton", "bori"), with its group. */
export function spokenPackWord(text: string): { word: string; group: 'BOX' | 'BAG' } | undefined {
  for (const word of spokenTokens(text)) {
    const group = packGroupOf(word);
    if (group) return { word, group };
  }
  return undefined;
}

/**
 * An alternate unit the speaker asked for ("ek parle g carton" -> the "Carton" alternate of
 * Parle-G): matched by the unit name, an alias, or the same box/bag family as a spoken pack word.
 */
export function findSpokenPackAlternate(item: StockItem, text: string): AlternateUnit | undefined {
  const alts = item.alternateUnits ?? [];
  if (alts.length === 0) return undefined;
  const words = spokenTokens(text);
  const spokenGroups = new Set(words.map(packGroupOf).filter((g): g is 'BOX' | 'BAG' => g !== undefined));
  for (const alt of alts) {
    const names = [alt.unit, ...alt.aliases].map((n) => n.toLowerCase());
    if (words.some((w) => names.includes(w))) return alt;
  }
  for (const alt of alts) {
    const group = packGroupOf(alt.unit);
    if (group && spokenGroups.has(group)) return alt;
  }
  return undefined;
}

/** Display spelling of a unit the speaker named ("kilo" -> "Kg", "bori" -> "Bag"); unknown words keep their text. */
export function spokenUnitDisplay(unit: string): string {
  const word = unit.trim();
  return canonicalUnitSpelling(word) ?? (word ? word.charAt(0).toUpperCase() + word.slice(1) : unit);
}

/** Generic count words: with no price said, the item's selling price is suggested (flagged). */
export const GENERIC_COUNT_UNITS: ReadonlySet<string> = new Set(['Pkt', 'Pcs', 'Bottle']);

/**
 * True when the spoken unit is not the item's base unit, one of its alternate units, or a metric
 * sub-unit of the same family ("500 gm" on a Kg item). Such a unit is kept as spoken, never converted.
 */
export function spokenUnitDiffersFromItem(unit: string, item: StockItem): boolean {
  if (sameUnit(unit, item.baseUnit)) return false;
  if ((item.alternateUnits ?? []).some((a) => sameUnit(unit, a.unit))) return false;
  const spoken = MEASURE_UNITS[unit.trim().toLowerCase()];
  const base = MEASURE_UNITS[item.baseUnit.trim().toLowerCase()];
  return !(spoken && base && spoken.family === base.family);
}

/** Pack-word linkers Hindi speakers put before a pack word: "parle g ka carton" -> "parle g". */
export const TRAILING_PACK_PHRASE_RE =
  /\s+(?:(?:ka|ki|ke|ra|ri|re|का|की|के|री|रा|रे)\s+)?(?:carton|cartons|box|boxes|peti|dabba|bag|bags|bori|bora|katta|पेटी|डब्बा|बोरी|बोरा|कट्टा)$/iu;

export function stripTrailingPackPhrase(itemText: string | null): string | null {
  if (!itemText) return itemText;
  const stripped = itemText.replace(TRAILING_PACK_PHRASE_RE, '').trim();
  return stripped || itemText;
}

/**
 * A price per `rateUnit` restated per `lineUnit` (50 per Kg -> 0.05 per gm). Undefined when the
 * two units are not the same kind of measure (e.g. a rate per Kg for an item sold per Pcs).
 */
export function rateInUnit(rate: number, rateUnit: string, lineUnit: string): number | undefined {
  const rateKey = rateUnit.toLowerCase();
  const lineKey = lineUnit.toLowerCase();
  if (rateKey === lineKey) return rate;
  const per = MEASURE_UNITS[rateKey];
  const line = MEASURE_UNITS[lineKey];
  if (!per || !line || per.family !== line.family) return undefined;
  return rate * (line.toBase / per.toBase);
}
