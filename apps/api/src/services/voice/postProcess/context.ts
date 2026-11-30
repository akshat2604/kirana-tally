import { extractSpokenRate, matchCatalogItem, phoneticSkeleton, type GlobalPriceBenchmark, type InvoiceLineInput, type InvoiceVoucherType, type MatchDecision, type StockItem } from '@kirana/shared';
import { type ShopCatalogContext, type VoiceLineAction, type ItemCandidateSummary, type ParsedLineResolution, type RawExtractedLine } from '../types.js';
import { findSpokenPackAlternate } from '../units.js';
import { normalizeExtractedGstSlab } from '../lineBuild.js';

/** Run-wide state shared by every line stage and the cross-line stages (refactor Phase 3b). */
export interface PostProcessState {
  ctx: ShopCatalogContext;
  options: {
    voucherType?: InvoiceVoucherType;
    fillUnresolved?: boolean;
    partyText?: string | null;
    trustAiFields?: boolean;
  };
  isPurchase: boolean;
  normTargetPartyKey: string;
  resolutions: ParsedLineResolution[];
  draftLines: InvoiceLineInput[];
  totalPaise: number;
  detectedPartyText: string | undefined;
}

/**
 * One raw line's working state. Stages read and write it in call order; a field is filled by the
 * stage that owns it (see the stage comments), so a later stage can rely on an earlier one.
 */
export interface LineContext {
  idx: number;
  raw: RawExtractedLine;
  action: VoiceLineAction;
  /** Why this line is a checked guess (qty x rate mismatch, unusual new-item price). */
  lineFlag: string | undefined;
  guessedFromAmbiguous: string | undefined;
  rawText: string;
  itemText: string | undefined;
  qty: number | undefined;
  unit: string | undefined;
  spokenAmount: number | undefined;
  unitRate: number | undefined;
  rateUnit: string | undefined;
  trust: boolean;
  extractedHsnCode: string | undefined;
  extractedGstSlab: ReturnType<typeof normalizeExtractedGstSlab>;
  unitWasExplicit: boolean;
  spokenRate: NonNullable<ReturnType<typeof extractSpokenRate>> | undefined;
  rateRemainder: string | undefined;
  rateOnlyGuess: boolean;
  itemMatch: ReturnType<typeof matchCatalogItem>;
  itemCandidates: ItemCandidateSummary[];
  looseVsPacketGuard: boolean;
  topScore: number;
  hasStrongItemMatch: boolean;
  decision: MatchDecision;
  matchedItem: StockItem;
  benchmark: GlobalPriceBenchmark | undefined;
  spokenPackText: string;
  ownAlt: ReturnType<typeof findSpokenPackAlternate>;
  spokenUnitMismatch: boolean;
  finalQty: number;
  requestedUnit: string;
  convQty: number;
  convUnit: string;
  convFactor: number;
  baseQty: number;
  rateUnitBlock: string | undefined;
  lineUnitRate: number | undefined;
  rate: number;
  overrideLineTotal: number | undefined;
}

/** Adds one resolved line. Verbatim from the old closure `pushRes`. */
export function pushResolution(
  state: PostProcessState,
  line: LineContext,
  r: Omit<ParsedLineResolution, 'action'>,
): void {
  const resolved: ParsedLineResolution = { ...r, action: line.action };
  if (line.guessedFromAmbiguous && resolved.status === 'AUTO_MATCH') {
    resolved.status = 'CLARIFY';
    resolved.clarificationType = 'ITEM_AMBIGUOUS';
    resolved.reason = `Best guess for "${line.guessedFromAmbiguous}": ${resolved.reason}`;
  }
  if (line.lineFlag) {
    // A flagged line is still billed; it is a checked guess until the owner confirms it.
    if (resolved.status !== 'CLARIFY') {
      resolved.status = 'CLARIFY';
      resolved.clarificationType = resolved.clarificationType ?? 'PRICING_AMBIGUOUS';
    }
    resolved.reason = `${line.lineFlag}. ${resolved.reason}`;
  }
  state.resolutions.push(resolved);
}


export function findBenchmarkForItem(
  item: StockItem,
  benchmarks: readonly GlobalPriceBenchmark[] = [],
): GlobalPriceBenchmark | undefined {
  if (benchmarks.length === 0) return undefined;
  if (item.barcode) {
    const bc = item.barcode.trim().toLowerCase();
    const byBarcode = benchmarks.find(
      (b) => b.barcode && b.barcode.trim().toLowerCase() === bc,
    );
    if (byBarcode) return byBarcode;
  }
  const itemSkel = phoneticSkeleton(item.name);
  return benchmarks.find(
    (b) =>
      phoneticSkeleton(b.canonicalKey) === itemSkel &&
      b.unit.trim().toLowerCase() === item.baseUnit.trim().toLowerCase(),
  );
}

export type LineWithItem = LineContext & { itemText: string };

/** True once the line has a spoken item name; the stages after the gate take a LineWithItem. */
export function hasItemText(line: LineContext): line is LineWithItem {
  return Boolean(line.itemText);
}
