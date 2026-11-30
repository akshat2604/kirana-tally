import { findUnreadSpans } from './voiceCoverage.js';
import { VOICE_PROMPT_EXAMPLES } from './voicePromptExamples.js';
import { analyzeSpokenPack, buildProvisionalInvoiceLine, buildStockItemFromLine, canonicalProvisionalUnit, cleanSpokenItemName, extractSpokenRate, inferPricingFromSpokenAmount, matchCatalogItem, matchParty, parseIndianQuantity, phoneticSkeleton, reconcileKachaBillLines, reconcileQtyRateAmount, resolveUnitPrice, round2, suggestKiranaHsnGst, toBaseUnits, toPaise, type GlobalPriceBenchmark, type InvoiceLineInput, type InvoiceVoucherType, type KachaBillLineInput, type MatchDecision, type PaymentMode, type Shop, type StockItem } from '@kirana/shared';
import { estimateGeminiCostInr, type GeminiUsage } from './voice/cost.js';
import { todayIsoDate, normalizeMewariQuantityText, stripMewariLinkers, stripCodeFences, normalizePartyKey } from './voice/text.js';
import { type BillImageMode, type GeminiServiceOptions, type ShopCatalogContext, type VoiceOrderInput, type CartContextLine, type VoiceLineAction, type BillImageInput, type ParsedPartyResolution, type ItemCandidateSummary, type ParsedLineResolution, type AiParseResult, type RawExtractedLine, type RawGeminiExtraction } from './voice/types.js';
import { isPlainObject, readGeminiExtraction } from './voice/rawExtraction.js';
import { WEIGHT_VOLUME_UNIT_RE, packGroupOf, spokenPackWord, findSpokenPackAlternate, spokenUnitDisplay, GENERIC_COUNT_UNITS, spokenUnitDiffersFromItem, rateInUnit } from './voice/units.js';
import { stripPartyLabels, extractPartyAndCleanUtterance, resolvePartyDeterministically, looksLikePartyNotItem } from './voice/party.js';
import { detectSpokenCorrection, consolidateLineActions } from './voice/corrections.js';
import { CREDIT_HINT_RE, UPI_HINT_RE, DIMENSION_RE, PACK_SIZE_THEN_COUNT_RE, deterministicParseTextOrder, parseFallbackKachaTextToLines } from './voice/fallbackParser.js';
import { normalizeExtractedHsn, normalizeExtractedGstSlab, buildInvoiceLineInputFromItem, MIN_GUESS_SCORE, LOOSE_WINS_OVER_PACKET_SCORE, computeLineRecommendation, recoFieldsForResolution, joinFlags, newItemPriceFlag } from './voice/lineBuild.js';
import { deriveDraftStatus } from './voice/draftStatus.js';
export { detectSpokenCorrection, consolidateLineActions } from './voice/corrections.js';
export { readGeminiExtraction } from './voice/rawExtraction.js';
export type { BillImageMode, GeminiServiceOptions, ShopCatalogContext, VoiceOrderInput, CartContextLine, VoiceLineAction, BillImageInput, PartyCandidateSummary, ParsedPartyResolution, ItemCandidateSummary, ParsedLineResolution, AiParseResult, RawExtractedLine, RawGeminiExtraction } from './voice/types.js';
export { estimateGeminiCostInr } from './voice/cost.js';
export type { GeminiUsage } from './voice/cost.js';

// ---------------------------------------------------------------------------
// Public Service Types
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Raw Gemini JSON Extraction Schema
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Internal Helpers: Benchmarks, Mewari Normalization, Fallback Parsing
// ---------------------------------------------------------------------------

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

function findBenchmarkForItem(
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

/**
 * What the model sees of the shop: item names and aliases, as a spelling hint only. No prices,
 * units, packs, customers or GSTINs. Those are app decisions (spec 4.1).
 */
function buildCompactCatalogSummary(ctx: ShopCatalogContext): {
  items: Array<{ name: string; aliases: string[] }>;
} {
  const items = ctx.items.map((item) => ({
    name: item.name,
    aliases: item.aliases.slice(0, 8),
  }));
  return { items };
}

// ---------------------------------------------------------------------------
// Deterministic Offline Hindi / Mewari Fallback Parser
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Deterministic Post-Processing Engine (shared by Gemini + Fallback!)
// ---------------------------------------------------------------------------

/** Run-wide state shared by every line stage and the cross-line stages (refactor Phase 3b). */
interface PostProcessState {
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
interface LineContext {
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
function pushResolution(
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

function postProcessRawLines(
  rawLines: readonly RawExtractedLine[],
  ctx: ShopCatalogContext,
  options: {
    voucherType?: InvoiceVoucherType;
    fillUnresolved?: boolean;
    partyText?: string | null;
    /**
     * True for lines the AI read (spec 4.3): a field the AI gave is kept as it is, and phrase
     * patterns only fill fields the AI left empty.
     */
    trustAiFields?: boolean;
  } = {},
): {
  lines: ParsedLineResolution[];
  draftLines: InvoiceLineInput[];
  estimatedTotal: number;
  detectedPartyText?: string;
} {
  const state: PostProcessState = {
    ctx,
    options,
    isPurchase: options.voucherType === 'PURCHASE',
    normTargetPartyKey: options.partyText
      ? normalizePartyKey(stripPartyLabels(options.partyText).name)
      : '',
    resolutions: [],
    draftLines: [],
    totalPaise: 0,
    detectedPartyText: undefined,
  };

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    // @@stage intake
    const line = {
      idx,
      raw,
      action: raw.action ?? 'ADD',
      lineFlag: undefined,
      guessedFromAmbiguous: undefined,
      rawText: (raw.rawText || raw.itemText || '').trim(),
      itemText: raw.itemText?.trim() || undefined,
      qty: raw.qty ?? undefined,
      unit: raw.unit?.trim() || undefined,
      spokenAmount: raw.spokenAmount ?? undefined,
      unitRate: raw.unitRate ?? undefined,
      rateUnit: raw.rateUnit?.trim() || undefined,
      trust: Boolean(options.trustAiFields),
      extractedHsnCode: state.isPurchase ? normalizeExtractedHsn(raw.hsnCode) : undefined,
      extractedGstSlab: state.isPurchase ? normalizeExtractedGstSlab(raw.gstSlab) : undefined,
      unitWasExplicit: Boolean(raw.unit?.trim()),
    } as LineContext;

    // @@stage applySpokenRate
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

    // @@stage indianQuantityProbe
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

    // @@stage cleanSpokenItemName
    // Spoken product name only: no numbers, units or rate words ("kaju 250 gram kilo" -> "kaju").
    // A name that already matches the catalog as said ("7 up", "parle 20-20") is kept as is.
    // A size ("16 mm area") keeps its number: the number is part of the product name.
    if (line.itemText && (DIMENSION_RE.test(line.rawText) || PACK_SIZE_THEN_COUNT_RE.test(line.rawText))) {
      line.itemText = line.itemText.replace(/\s+/g, ' ').trim();
    } else if (line.itemText) {
      // Name cleanup only strips quantity and rate words from the name; it never changes qty or rate.
      const cleaned = cleanSpokenItemName(line.itemText);
      if (cleaned !== line.itemText && matchCatalogItem(line.itemText, ctx.items).decision !== 'AUTO_MATCH') {
        line.itemText = cleaned;
      }
    }

    // @@stage normalizeQtyUnit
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

    // @@stage reconcileQtyRate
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

    // @@stage requireItemText
    if (!line.itemText) {
      pushResolution(state, line, {
        lineIndex: idx,
        rawText: line.rawText,
        status: 'UNKNOWN',
        clarificationType: 'UNKNOWN_ITEM',
        reason: line.spokenAmount
          ? `Price-only entry (₹${line.spokenAmount}) with no item name`
          : 'No item name detected',
        itemCandidates: [],
        ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
      });
      if (line.spokenAmount !== undefined) state.totalPaise += toPaise(line.spokenAmount);
      continue;
    }

    // @@stage dropCustomerNameLine
    // Gemini sometimes returns a customer's name as an item line. A strong party match that is not an
    // exact item name (name, alias or whole word) becomes a customer suggestion, never an item.
    if (looksLikePartyNotItem(line.itemText, ctx.items, ctx.parties)) {
      if (!state.options.partyText && !state.detectedPartyText) {
        state.detectedPartyText = line.itemText;
      }
      continue;
    }

    // @@stage matchItem
    line.itemMatch = matchCatalogItem(line.itemText, ctx.items);
    // A spoken weight or volume ("2 Kg", "2 Ltr") is loose goods. A packet item that only shares
    // a word or sounds alike is never matched for it: a loose candidate that scores well wins,
    // otherwise the line becomes a new loose item with the packet offered as a candidate.
    const spokenWeightOrVolume = [line.raw.unit, line.unit, line.rateUnit].some(
      (u) => typeof u === 'string' && WEIGHT_VOLUME_UNIT_RE.test(u.trim()),
    );
    const topMatch = line.itemMatch.candidates[0];
    line.looseVsPacketGuard =
      spokenWeightOrVolume &&
      topMatch !== undefined &&
      !topMatch.item.isLooseItem &&
      // Only an exact name or alias ("doodh" taught for the packet) may match; a partial alias
      // ("aloo" against "aloo bhujia") or a look-alike does not.
      topMatch.matchedOn !== 'identifier' &&
      topMatch.matchedText.trim().toLowerCase().replace(/\s+/g, ' ') !==
        (line.itemText ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (line.looseVsPacketGuard) {
      const looseWinner = line.itemMatch.candidates
        .filter((c) => c.item.isLooseItem && c.score >= LOOSE_WINS_OVER_PACKET_SCORE)
        .sort((a, b) => b.score - a.score)[0];
      line.itemMatch = looseWinner
        ? { decision: 'AUTO_MATCH', bestMatch: looseWinner.item, candidates: line.itemMatch.candidates }
        : { decision: 'UNKNOWN', candidates: line.itemMatch.candidates };
      if (!looseWinner) {
        line.lineFlag = joinFlags(
          line.lineFlag,
          `Spoken weight "${line.itemText}" only resembles packet item "${topMatch.item.name}"`,
        );
      }
    }
    line.itemCandidates = line.itemMatch.candidates.map((c) => ({
      itemId: c.item.id,
      itemName: c.item.name,
      score: c.score,
      matchedOn: c.matchedOn,
      sellingPrice: c.item.sellingPrice,
      baseUnit: c.item.baseUnit,
    }));

    // A weak fuzzy guess ("chocolate" ~ "Colgate") is worse than a new item the owner can rename.
    line.topScore = line.itemMatch.candidates[0]?.score ?? 0;
    line.hasStrongItemMatch =
      line.itemMatch.decision === 'AUTO_MATCH' || line.topScore >= MIN_GUESS_SCORE;

    // @@stage dropBareCustomerLine
    // Drop spurious customer/party lines before creating a provisional item or weak match.
    const isBareNameLine =
      line.spokenAmount === undefined &&
      line.unitRate === undefined &&
      !line.unitWasExplicit &&
      (line.qty === undefined || line.qty === 1);
    if (isBareNameLine && !line.hasStrongItemMatch) {
      const cleanLineParty = stripPartyLabels(line.itemText).name;
      const linePartyKey = normalizePartyKey(cleanLineParty);
      const matchesPartyText = Boolean(
        state.normTargetPartyKey && linePartyKey && linePartyKey === state.normTargetPartyKey,
      );
      const partyProbe = matchParty(cleanLineParty, ctx.parties);
      const partyTopScore = partyProbe.candidates[0]?.score ?? 0;
      const matchesKnownParty =
        partyProbe.decision !== 'UNKNOWN' && partyTopScore >= MIN_GUESS_SCORE;
      if (matchesPartyText || matchesKnownParty) {
        if (!state.options.partyText && !state.detectedPartyText) {
          state.detectedPartyText = line.itemText;
        }
        continue;
      }
    }

    // @@stage newItemLine
    line.decision =
      state.options.fillUnresolved && line.itemMatch.decision === 'CLARIFY' && line.topScore < MIN_GUESS_SCORE
        ? 'UNKNOWN'
        : line.itemMatch.decision;

    if (line.decision === 'UNKNOWN') {
      const gstHint = suggestKiranaHsnGst(line.itemText);
      const provisionalUnit = canonicalProvisionalUnit(line.unitWasExplicit ? line.unit : undefined);
      const qtyForRate = line.qty !== undefined && line.qty > 0 ? line.qty : 1;
      const spokenRatePaise =
        line.unitRate !== undefined && line.unitRate >= 0
          ? toPaise(line.unitRate)
          : line.spokenAmount !== undefined && line.spokenAmount > 0
            ? toPaise(line.spokenAmount / qtyForRate)
            : undefined;
      const perUnitRate =
        line.unitRate !== undefined
          ? line.unitRate
          : line.spokenAmount !== undefined && line.spokenAmount > 0
            ? line.spokenAmount / qtyForRate
            : undefined;
      line.lineFlag = joinFlags(
        line.lineFlag,
        newItemPriceFlag(line.itemText, provisionalUnit, perUnitRate, ctx.benchmarks),
      );
      const recoRes = computeLineRecommendation({
        itemName: line.itemText,
        baseUnit: provisionalUnit,
        convFactor: 1,
        spokenRatePaise,
        extractedGstSlab: line.extractedGstSlab,
        applyRecoGstToLine: true,
        shopKnowledge: ctx.shopKnowledge,
        globalKnowledge: ctx.globalKnowledge,
      });

      const provisionalLine = state.options.fillUnresolved
        ? buildProvisionalInvoiceLine({
            spokenName: line.itemText,
            ...(line.qty !== undefined ? { qty: line.qty } : {}),
            unit: line.unitWasExplicit ? line.unit : undefined,
            ...(line.unitRate !== undefined ? { unitRate: line.unitRate } : {}),
            ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
            ...(line.extractedHsnCode ? { hsnCode: line.extractedHsnCode } : {}),
            ...(recoRes.effectiveGstSlab !== undefined ? { gstSlab: recoRes.effectiveGstSlab } : {}),
          })
        : undefined;
      if (
        provisionalLine &&
        provisionalLine.rate === 0 &&
        recoRes.suggestedRate !== undefined
      ) {
        provisionalLine.rate = recoRes.suggestedRate;
      }
      const recoFields = recoFieldsForResolution(recoRes);
      const resolvedSuggestedGstSlab = recoRes.recoGstSlab ?? gstHint?.gstSlab;
      pushResolution(state, line, {
        ...(provisionalLine
          ? { draftLine: provisionalLine, isNewItem: true, targetItemId: provisionalLine.itemId }
          : {}),
        lineIndex: idx,
        rawText: line.rawText,
        itemText: line.itemText,
        status: 'UNKNOWN',
        clarificationType: 'UNKNOWN_ITEM',
        reason: `Item "${line.itemText}" not found in shop catalog`,
        itemCandidates: line.looseVsPacketGuard ? line.itemCandidates : [],
        ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
        ...(line.qty !== undefined ? { parsedQty: line.qty } : {}),
        ...(line.unit !== undefined ? { parsedUnit: line.unit } : {}),
        ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
        ...(line.extractedGstSlab !== undefined ? { extractedGstSlab: line.extractedGstSlab } : {}),
        ...(gstHint
          ? {
              suggestedHsnCode: gstHint.hsnCode,
              suggestedGstCategory: gstHint.category,
              suggestedGstConfidence: gstHint.confidence,
            }
          : {}),
        ...recoFields,
        ...(resolvedSuggestedGstSlab !== undefined
          ? { suggestedGstSlab: resolvedSuggestedGstSlab }
          : {}),
      });
      if (line.spokenAmount !== undefined) state.totalPaise += toPaise(line.spokenAmount);
      continue;
    }

    // @@stage ambiguousMatchLine
    if (line.decision === 'CLARIFY' && state.options.fillUnresolved && line.itemMatch.candidates[0]) {
      line.guessedFromAmbiguous = line.itemText;
    } else if (line.decision === 'CLARIFY') {
      pushResolution(state, line, {
        lineIndex: idx,
        rawText: line.rawText,
        itemText: line.itemText,
        status: 'CLARIFY',
        clarificationType: 'ITEM_AMBIGUOUS',
        reason: `Multiple catalog matches for "${line.itemText}": ${line.itemCandidates
          .slice(0, 3)
          .map((c) => c.itemName)
          .join(', ')}`,
        itemCandidates: line.itemCandidates,
        ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
        ...(line.qty !== undefined ? { parsedQty: line.qty } : {}),
        ...(line.unit !== undefined ? { parsedUnit: line.unit } : {}),
        ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
        ...(line.extractedGstSlab !== undefined ? { extractedGstSlab: line.extractedGstSlab } : {}),
      });
      if (line.spokenAmount !== undefined) state.totalPaise += toPaise(line.spokenAmount);
      continue;
    }

    // @@stage spokenUnitAndPack
    // itemMatch.decision === 'AUTO_MATCH'
    line.matchedItem = line.guessedFromAmbiguous
      ? line.itemMatch.candidates[0]!.item
      : line.itemMatch.bestMatch!;
    line.benchmark = findBenchmarkForItem(line.matchedItem, ctx.benchmarks);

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

    // @@stage pricedByAmount
    // Path A: Spoken rupee amount without explicit qty -> run deterministic pricing inference!
    if (line.spokenAmount !== undefined && line.qty === undefined) {
      const pricing = inferPricingFromSpokenAmount({
        item: line.matchedItem,
        spokenAmount: line.spokenAmount,
        globalBenchmark: line.benchmark,
        hintedUnit: line.unitWasExplicit ? line.unit : undefined,
      });

      if (pricing.decision === 'AUTO_INFER' && pricing.selected) {
        const sel = pricing.selected;
        const recoRes = computeLineRecommendation({
          itemId: line.matchedItem.id,
          itemName: line.matchedItem.name,
          baseUnit: line.matchedItem.baseUnit,
          convFactor: sel.conversionFactor,
          extractedGstSlab: line.extractedGstSlab,
          applyRecoGstToLine: Boolean(line.matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        const isLoose = sel.kind === 'LOOSE_WEIGHT_RUPEE_BILLING';
        const rate = isLoose ? sel.referenceRate : sel.effectiveRate;
        const needsOverride = isLoose || round2(sel.qty * rate) !== sel.total;
        const draftLine = buildInvoiceLineInputFromItem({
          item: line.matchedItem,
          qty: sel.qty,
          unit: sel.unit,
          conversionFactor: sel.conversionFactor,
          baseQty: sel.baseQty,
          rate,
          ...(needsOverride ? { overrideLineTotal: sel.total } : {}),
          ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
        });
        state.draftLines.push(draftLine);
        state.totalPaise += toPaise(sel.total);

        pushResolution(state, line, {
          lineIndex: idx,
          rawText: line.rawText,
          itemText: line.itemText,
          status: 'AUTO_MATCH',
          reason: `Matched ${line.matchedItem.name}: ${sel.reason}`,
          matchedItem: line.matchedItem,
          draftLine,
          itemCandidates: line.itemCandidates,
          pricingInference: pricing,
          spokenAmount: line.spokenAmount,
          parsedQty: sel.qty,
          parsedUnit: sel.unit,
          ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
          ...recoFieldsForResolution(recoRes),
        });
      } else if (state.options.fillUnresolved) {
        const best = pricing.candidates[0];
        const recoRes = computeLineRecommendation({
          itemId: line.matchedItem.id,
          itemName: line.matchedItem.name,
          baseUnit: line.matchedItem.baseUnit,
          convFactor: best?.conversionFactor ?? 1,
          extractedGstSlab: line.extractedGstSlab,
          applyRecoGstToLine: Boolean(line.matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        const draftLine = best
          ? buildInvoiceLineInputFromItem({
              item: line.matchedItem,
              qty: best.qty,
              unit: best.unit,
              conversionFactor: best.conversionFactor,
              baseQty: best.baseQty,
              rate: best.effectiveRate,
              ...(round2(best.qty * best.effectiveRate) !== round2(line.spokenAmount)
                ? { overrideLineTotal: line.spokenAmount }
                : {}),
              ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
              ...(recoRes.effectiveGstSlab !== undefined
                ? { extractedGstSlab: recoRes.effectiveGstSlab }
                : {}),
            })
          : buildInvoiceLineInputFromItem({
              item: line.matchedItem,
              qty: 1,
              unit: line.matchedItem.baseUnit,
              conversionFactor: 1,
              baseQty: 1,
              rate: line.spokenAmount,
              ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
              ...(recoRes.effectiveGstSlab !== undefined
                ? { extractedGstSlab: recoRes.effectiveGstSlab }
                : {}),
            });
        state.totalPaise += toPaise(line.spokenAmount);
        pushResolution(state, line, {
          lineIndex: idx,
          rawText: line.rawText,
          itemText: line.itemText,
          status: 'CLARIFY',
          clarificationType: 'PRICING_AMBIGUOUS',
          reason: `Matched ${line.matchedItem.name}, guessed ${draftLine.qty} ${draftLine.unit} for ₹${line.spokenAmount}`,
          matchedItem: line.matchedItem,
          draftLine,
          itemCandidates: line.itemCandidates,
          pricingInference: pricing,
          spokenAmount: line.spokenAmount,
          ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
          ...(recoRes.effectiveGstSlab !== undefined
            ? { extractedGstSlab: recoRes.effectiveGstSlab }
            : {}),
          ...recoFieldsForResolution(recoRes),
        });
      } else {
        // Ambiguous pricing -> surface CLARIFY with ranked pricing candidates
        const recoRes = computeLineRecommendation({
          itemId: line.matchedItem.id,
          itemName: line.matchedItem.name,
          baseUnit: line.matchedItem.baseUnit,
          convFactor: 1,
          extractedGstSlab: line.extractedGstSlab,
          applyRecoGstToLine: Boolean(line.matchedItem.gstPending),
          shopKnowledge: ctx.shopKnowledge,
          globalKnowledge: ctx.globalKnowledge,
        });
        state.totalPaise += toPaise(line.spokenAmount);
        pushResolution(state, line, {
          lineIndex: idx,
          rawText: line.rawText,
          itemText: line.itemText,
          status: 'CLARIFY',
          clarificationType: 'PRICING_AMBIGUOUS',
          reason: `Matched ${line.matchedItem.name}, confirm qty/pack for ₹${line.spokenAmount}`,
          matchedItem: line.matchedItem,
          itemCandidates: line.itemCandidates,
          pricingInference: pricing,
          spokenAmount: line.spokenAmount,
          ...recoFieldsForResolution(recoRes),
        });
      }
      continue;
    }

    // @@stage spokenUnitCheck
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

    // @@stage convertToBaseUnit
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

    // @@stage resolveLineRate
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
          line.itemMatch.bestMatch === line.matchedItem ? line.benchmark : findBenchmarkForItem(line.matchedItem, ctx.benchmarks),
        );
        line.rate =
          resolved.catalogPrice > 0 ? resolved.catalogPrice : resolved.referencePrice;
      } catch {
        line.rate = round2(line.matchedItem.sellingPrice * line.convFactor);
      }
    }

    // @@stage buildPricedLine
    const spokenRatePaise =
      line.lineUnitRate !== undefined && line.lineUnitRate >= 0
        ? toPaise(line.lineUnitRate / (line.convFactor || 1))
        : line.spokenAmount !== undefined && line.spokenAmount > 0
          ? toPaise(line.spokenAmount / (line.baseQty || 1))
          : undefined;
    const recoRes = computeLineRecommendation({
      itemId: line.matchedItem.id,
      itemName: line.matchedItem.name,
      baseUnit: line.matchedItem.baseUnit,
      convFactor: line.convFactor,
      spokenRatePaise,
      extractedGstSlab: line.extractedGstSlab,
      applyRecoGstToLine: Boolean(line.matchedItem.gstPending),
      shopKnowledge: ctx.shopKnowledge,
      globalKnowledge: ctx.globalKnowledge,
    });

    let filledRateFromReco = false;
    if (!line.rateUnitBlock && line.rate <= 0 && recoRes.suggestedRate !== undefined) {
      line.rate = recoRes.suggestedRate;
      filledRateFromReco = true;
    }
    if (line.rateUnitBlock) line.lineFlag = joinFlags(line.lineFlag, line.rateUnitBlock);

    const draftLine = buildInvoiceLineInputFromItem({
      item: line.matchedItem,
      qty: line.convQty,
      unit: line.convUnit,
      conversionFactor: line.convFactor,
      baseQty: line.baseQty,
      rate: line.rate,
      ...(line.overrideLineTotal !== undefined ? { overrideLineTotal: line.overrideLineTotal } : {}),
      ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
      ...(recoRes.effectiveGstSlab !== undefined
        ? { extractedGstSlab: recoRes.effectiveGstSlab }
        : {}),
    });
    state.draftLines.push(draftLine);
    const lineAmount = line.overrideLineTotal ?? round2(line.convQty * line.rate);
    state.totalPaise += toPaise(lineAmount);

    pushResolution(state, line, {
      lineIndex: idx,
      rawText: line.rawText,
      itemText: line.itemText,
      status: filledRateFromReco ? 'CLARIFY' : 'AUTO_MATCH',
      ...(filledRateFromReco ? { clarificationType: 'PRICING_AMBIGUOUS' as const } : {}),
      reason: filledRateFromReco
        ? `Matched ${line.matchedItem.name}: suggested rate ₹${line.rate}/${line.convUnit} from ${recoRes.reco.source === 'SHOP' ? 'shop' : 'global'} history (verify price)`
        : `Matched ${line.matchedItem.name}: ${line.convQty} ${line.convUnit} (${line.baseQty} ${line.matchedItem.baseUnit}) @ ₹${line.rate}/${line.convUnit}`,
      matchedItem: line.matchedItem,
      draftLine,
      itemCandidates: line.itemCandidates,
      ...(line.spokenAmount !== undefined ? { spokenAmount: line.spokenAmount } : {}),
      parsedQty: line.convQty,
      parsedUnit: line.convUnit,
      ...(line.extractedHsnCode ? { extractedHsnCode: line.extractedHsnCode } : {}),
      ...(recoRes.effectiveGstSlab !== undefined
        ? { extractedGstSlab: recoRes.effectiveGstSlab }
        : {}),
      ...recoFieldsForResolution(recoRes),
    });
  }

  // @@stage consolidateCorrections
  // draftLines/totalPaise above are rebuilt after corrections are applied.
  const consolidated = consolidateLineActions(state.resolutions);
  // @@stage attachDetectedParty
  return state.detectedPartyText ? { ...consolidated, detectedPartyText: state.detectedPartyText } : consolidated;
}

/**
 * New items already on the cart are not in the catalog yet; add them for matching so a later
 * "kurkure 3 kar do" lands on the same line.
 */
function withCartItemsForMatching(
  ctx: ShopCatalogContext,
  cart?: readonly CartContextLine[],
): ShopCatalogContext {
  const known = new Set(ctx.items.map((i) => i.id));
  const extra: StockItem[] = (cart ?? [])
    .filter((l) => !known.has(l.itemId))
    .map((l) => ({
      ...buildStockItemFromLine(ctx.shop?.id ?? 'cart', {
        itemId: l.itemId,
        itemName: l.itemName,
        gstSlab: 0,
        unit: l.unit,
        rate: 0,
        qty: l.qty,
        isTaxInclusive: true,
      }),
    }));
  return extra.length > 0 ? { ...ctx, items: [...ctx.items, ...extra] } : ctx;
}

// ---------------------------------------------------------------------------
// GeminiService Class
// ---------------------------------------------------------------------------

export class GeminiService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly onUsage: ((usage: GeminiUsage) => void) | undefined;

  constructor(options: GeminiServiceOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
    this.model = options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
    this.apiBaseUrl = options.apiBaseUrl ?? DEFAULT_GEMINI_BASE_URL;
    this.fetchFn = options.fetchFn ?? fetch;
    this.onUsage = options.onUsage;
  }

  public get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  /**
   * Builds a compact Dukaan Dictionary grounded prompt for Hindi, Mewari, and Hinglish
   * kirana voice notes or text orders.
   */
  public buildVoicePrompt(
    ctx: ShopCatalogContext,
    voucherTypeHint?: InvoiceVoucherType,
    currentCart?: readonly CartContextLine[],
  ): string {
    const dict = buildCompactCatalogSummary(ctx);
    const cartSummary = (currentCart ?? []).map((l) => `${l.itemName}: ${l.qty} ${l.unit}`);
    return [
      'You are Kiran, an expert Indian kirana shop billing assistant fluent in Hindi, Mewari (Udaipur/Rajasthan dialect: ra/ri/re, mhane, khata mein, pao, chhatak, peti, dabba, bori, katta, rupiya), and Hinglish.',
      'Extract the spoken/written order into strict JSON ONLY. DO NOT calculate GST or multiply prices yourself — extract exact spoken/written phrases, quantities, units, and spoken rupee totals.',
      voucherTypeHint ? `Hinted voucherType: ${voucherTypeHint}.` : '',
      '',
      'Shop Dukaan Dictionary (Items, spelling hints only):',
      JSON.stringify(dict.items),
      '',
      cartSummary.length > 0
        ? `Items ALREADY on the bill from earlier recordings: ${JSON.stringify(cartSummary)}`
        : 'The bill is empty so far.',
      '',
      'Rules:',
      '- NEVER put a customer/person name or party name in `lines[]`; put customer/party names ONLY in `partyText`.',
      '- Items NOT in the dictionary are still sold: output them like any other line with the name as spoken (never drop a line because the item is unknown).',
      '',
      'Corrections — shopkeepers often change their mind while reciting a bill:',
      '- Within this recording, output the FINAL state only. "2 kilo cheeni... nahi nahi 3 kilo" -> ONE cheeni line with qty 3. "maggi bhi... nahi maggi rehne do" -> no maggi line.',
      '- action "ADD" (default) = new item for the bill.',
      '- action "SET" = the speaker changes an item that is ALREADY on the bill (listed above): give the full new qty/unit/amount, not the difference. "cheeni 3 kilo kar do" -> SET cheeni qty 3 Kg. "atta 2 ki jagah 5" -> SET atta qty 5.',
      '- action "REMOVE" = drop an item already on the bill: "maggi hata do", "tel cancel", "sabun nahi chahiye".',
      '- "ek aur maggi" / "2 aur atta" adds more: use ADD with only the extra qty.',
      '- Naming the same item again is NOT a correction. Without words like "nahi", "ki jagah", "kar do", "hata do", each mention is its own ADD line: "cheeni 500 ki, aur ek cheeni ki bori 5000" -> TWO ADD lines.',
      '- Keep the pack word (bag, bori, katta, peti, dabba) in "rawText", and "unit": that word. "ek"/"one" before an item with a rupee amount is not a weight: leave unit null unless a unit was said.',
      '- Output each spoken item exactly ONCE. Do not add a translated or transliterated copy of a line. Write itemText as spoken.',
      '- Each item appears ONCE in lines. Never output the same item again under another name, synonym, translation or spelling (e.g. "cheeni" and "sugar" are one item; "चीनी" and "cheeni" are one item).',
      '- Meaning, not arithmetic: give qty, unit, unitRate, rateUnit and spokenAmount exactly as said. Do not multiply or convert anything yourself.',
      '- A per-unit price is unitRate, and rateUnit is the unit it is per ("1 kilo kela 50 rupe" -> unitRate 50, rateUnit "Kg"). Otherwise rateUnit is null.',
      '- Names: write itemText as heard; never replace it with a dictionary name, and keep sizes in it ("16 mm sariya", "500 ml tel").',
      '- rawText: copy rawText from your transcript, in the same script, so it can be matched back to the words said.',
      '- Parts you heard but could not turn into a line go in "unreadText" (array of strings).',
      '',
      'Output JSON schema:',
      '{',
      '  "transcript": "verbatim Hindi/Hinglish transcript",',
      '  "voucherType": "SALES" | "PURCHASE",',
      '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
      '  "partyText": "exact spoken party name or null (use CREDIT when user says khata mein / udhaar / baaki)",',
      '  "partyGstin": "15-char GSTIN or null",',
      '  "invoiceDate": "YYYY-MM-DD or null",',
      '  "lines": [',
      '    {',
      '      "rawText": "original phrase for this line",',
      '      "action": "ADD" | "SET" | "REMOVE",',
      '      "itemText": "spoken item name/alias (keep phonetic spelling if uncertain)",',
      '      "qty": number_or_null,',
      '      "unit": "spoken unit e.g. Kg, gm, Ltr, Pcs, Pkt, Box, peti, pao, chhatak, darjan or null",',
      '      "spokenAmount": rupee_total_if_spoken_else_null,',
      '      "unitRate": explicit_per_unit_rate_if_spoken_else_null,',
      '      "rateUnit": "unit the rate is per (Kg, Ltr, Pcs ...) or null"',
      '    }',
      '  ],',
      '  "unreadText": ["heard words no line uses"]',
      '}',
      '',
      'Examples:',
      '- "forchun tel 2 packet" -> itemText: "forchun tel", qty: 2, unit: "packet", spokenAmount: null',
      '- "ek pao cheeni" -> itemText: "cheeni", qty: 0.25, unit: "Kg", spokenAmount: null',
      '- "pachas rupiya ri cheeni" -> itemText: "cheeni", qty: null, unit: null, spokenAmount: 50',
      '- "item A 1950" -> itemText: "item A", qty: null, unit: null, spokenAmount: 1950',
      '- "shrma ji ra khata mein" -> paymentMode: "CREDIT", partyText: "shrma ji"',
      '- "do kurkure bees ke" (not in dictionary) -> itemText: "kurkure", qty: 2, spokenAmount: 20, action: "ADD"',
      '- "cheeni 3 kilo kar do" (cheeni already on bill) -> itemText: "cheeni", qty: 3, unit: "Kg", action: "SET"',
      '',
      'Worked examples (said -> output):',
      ...VOICE_PROMPT_EXAMPLES.map((e) => `- said: "${e.said}" -> ${JSON.stringify(e.output)}`),
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Builds a grounded multimodal prompt for ORDER lists, PURCHASE wholesaler bills,
   * or KACHA_BILL rough handwritten slips.
   */
  public buildImagePrompt(
    mode: BillImageMode,
    ctx: ShopCatalogContext,
    caption?: string,
  ): string {
    const dict = buildCompactCatalogSummary(ctx);
    const modeInstructions: Record<BillImageMode, string> = {
      ORDER:
        'This image is a customer handwritten grocery order list (Hindi/Mewari/English). Extract each requested item, quantity, unit, and any spoken/written rupee amount. Set voucherType="SALES".',
      PURCHASE:
        'This image is a wholesaler/distributor purchase invoice (printed or handwritten). Extract supplier partyText, partyGstin (if visible), invoiceDate (YYYY-MM-DD if visible), and each line with itemText, qty, unit, unitRate, line total as spokenAmount, plus printed hsnCode (4-8 digits) and gstSlab (total GST %: 0, 5, 12, 18, 28 or 40 — sum CGST%+SGST% if split) whenever visible. Set voucherType="PURCHASE".',
      KACHA_BILL:
        'This image is a rough handwritten kirana KACHA BILL / PARCHI. Some lines may ONLY have a rupee price (e.g. "50", "220/-") with NO item name, while other lines have an item name + total price (e.g. "forchun tel 290", "cheeni 50"). NEVER hallucinate an item name for a price-only line — set itemText: null and spokenAmount: <number> so Kiran computes an instant grand total safely! Exclude bottom "Total" summary rows from lines[].',
    };

    return [
      'You are Kiran, an expert Indian kirana OCR & billing assistant.',
      modeInstructions[mode],
      caption ? `Shopkeeper caption/note: "${caption}"` : '',
      'Return strict JSON ONLY matching the schema below. Do NOT compute GST or sum totals yourself.',
      '',
      'Shop Dukaan Dictionary (Items, spelling hints only):',
      JSON.stringify(dict.items),
      '',
      'Output JSON schema:',
      '{',
      '  "transcript": "plain text summary of all lines read from image",',
      '  "voucherType": "SALES" | "PURCHASE",',
      '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
      '  "partyText": "party name if written or null",',
      '  "partyGstin": "15-char GSTIN if written or null",',
      '  "invoiceDate": "YYYY-MM-DD if written or null",',
      '  "paymentCue": "PAID if the slip shows paid / jama / cash received, CREDIT if it shows udhaar / baki / khata / credit, else null",',
      '  "lines": [',
      '    {',
      '      "rawText": "exact handwritten/printed line",',
      '      "itemText": "item text or null for price-only lines",',
      '      "qty": number_or_null,',
      '      "unit": "unit string or null",',
      '      "spokenAmount": number_or_null,',
      '      "unitRate": number_or_null,',
      '      "rateUnit": "unit the rate is per or null",',
      '      "hsnCode": "4-to-8-digit HSN/SAC string if printed on bill else null",',
      '      "gstSlab": "total GST slab number (0 | 5 | 12 | 18 | 28 | 40) if printed on bill else null"',
      '    }',
      '  ]',
      '}',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Sends one Gemini request. Retries exactly once (two calls in total) on a
   * network error or a 5xx reply. A 4xx reply is returned as-is, never retried.
   */
  private async sendGeminiRequest(url: string, body: string): Promise<Response> {
    const send = () =>
      this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    let response: Response;
    try {
      response = await send();
    } catch {
      return send();
    }
    return response.status >= 500 ? send() : response;
  }

  private async callGeminiJson(
    parts: Array<Record<string, unknown>>,
    shopId?: string,
  ): Promise<RawGeminiExtraction> {
    const url = `${this.apiBaseUrl}/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.1,
      },
    });
    // One retry (spec 4.5): on a network error or a 5xx reply. Never on 4xx or a bad reply body.
    const response = await this.sendGeminiRequest(url, body);

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `Gemini API error (${response.status}): ${errBody.slice(0, 300)}`,
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    // Usage hook: optional, never throws, skipped when Gemini omits usageMetadata.
    const usageMeta = payload.usageMetadata;
    if (this.onUsage && usageMeta) {
      const promptTokens = Number(usageMeta.promptTokenCount ?? 0) || 0;
      const outputTokens = Number(usageMeta.candidatesTokenCount ?? 0) || 0;
      const totalTokens =
        Number(usageMeta.totalTokenCount ?? promptTokens + outputTokens) || 0;
      try {
        this.onUsage({
          ...(shopId ? { shopId } : {}),
          model: this.model,
          promptTokens,
          outputTokens,
          totalTokens,
          estimatedCostInr: estimateGeminiCostInr(this.model, promptTokens, outputTokens),
        });
      } catch {
        // A logging hook must not break parsing.
      }
    }

    const rawText = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini API returned empty content');
    }

    const cleaned = stripCodeFences(rawText);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(cleaned);
    } catch {
      // Not JSON: keep the whole reply as one "Not understood" entry (spec 4.2).
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: cleaned };
    }
    if (!isPlainObject(parsedJson)) {
      return { transcript: '', lines: [], unreadText: [cleaned], rawReply: parsedJson };
    }
    return { ...readGeminiExtraction(parsedJson), rawReply: parsedJson };
  }

  /**
   * Parses a Hindi/Mewari/Hinglish voice note (base64 audio) or text transcript,
   * then runs deterministic `@kirana/shared` matching, Indian unit conversion, and
   * spoken price-to-qty/pack inference.
   */
  public async parseVoiceOrder(
    input: VoiceOrderInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const plainText = (input.transcript ?? input.text ?? '').trim();
    const hasAudio = Boolean(input.audioBase64 && input.audioBase64.trim().length > 0);
    const invoiceDate = input.invoiceDate ?? todayIsoDate();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && (hasAudio || plainText.length > 0)) {
      const prompt = this.buildVoicePrompt(ctx, input.voucherTypeHint, input.currentCart);
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];

      if (hasAudio) {
        parts.push({
          inlineData: {
            mimeType: input.mimeType ?? 'audio/ogg',
            data: input.audioBase64!.trim(),
          },
        });
      }
      if (plainText) {
        parts.push({ text: `Utterance: ${plainText}` });
      }

      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else if (plainText.length > 0) {
      rawExtraction = deterministicParseTextOrder(
        plainText,
        ctx,
        input.voucherTypeHint,
        invoiceDate,
      );
      source = 'FALLBACK';
    } else if (hasAudio) {
      // Offline dev mock when GEMINI_API_KEY is unset and only audio bytes were sent
      rawExtraction = {
        transcript: '[Offline dev mode: set GEMINI_API_KEY to transcribe audio]',
        voucherType: input.voucherTypeHint ?? 'SALES',
        paymentMode: 'CASH',
        partyText: null,
        invoiceDate,
        lines: [],
      };
      source = 'FALLBACK';
    } else {
      throw new Error('Either audioBase64 or transcript/text must be provided');
    }

    if (source === 'GEMINI') {
      // Words the transcript has but no line, party or AI "unreadText" accounts for (spec 4.4).
      const usedTexts = [
        ...rawExtraction.lines.map((l) => l.rawText),
        rawExtraction.partyText ?? '',
        ...(rawExtraction.unreadText ?? []),
      ].filter((t) => t.trim().length > 0);
      const uncovered = findUnreadSpans(rawExtraction.transcript || plainText, usedTexts);
      rawExtraction.unreadText = [...new Set([...(rawExtraction.unreadText ?? []), ...uncovered])];
    }

    const { lines, draftLines, estimatedTotal, detectedPartyText } = postProcessRawLines(
      rawExtraction.lines,
      withCartItemsForMatching(ctx, input.currentCart),
      {
        fillUnresolved: Boolean(input.fillUnresolvedLines),
        partyText: rawExtraction.partyText,
        trustAiFields: source === 'GEMINI',
      },
    );
    const party = resolvePartyDeterministically(
      rawExtraction.partyText || detectedPartyText,
      ctx.parties,
      {
        utterance: rawExtraction.transcript || plainText,
        lineItemTexts: lines.map((l) => l.itemText ?? '').filter(Boolean),
        items: ctx.items,
        requireCue: true,
      },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: 'VOICE',
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || plainText,
      voucherType:
        rawExtraction.voucherType ?? input.voucherTypeHint ?? 'SALES',
      paymentMode: rawExtraction.paymentMode ?? 'CASH',
      invoiceDate: rawExtraction.invoiceDate ?? invoiceDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
    };
  }

  /**
   * Parses a handwritten grocery list (`ORDER`), wholesaler bill (`PURCHASE`), or
   * rough handwritten slip (`KACHA_BILL`). For `KACHA_BILL`, reconciles all lines via
   * `@kirana/shared`'s `reconcileKachaBillLines(...)` to return an instant grand total
   * immediately plus 1-tap hints for price-only lines.
   */
  public async parseBillImage(
    input: BillImageInput,
    ctx: ShopCatalogContext,
  ): Promise<AiParseResult> {
    const invoiceDate = input.invoiceDate ?? todayIsoDate();
    const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
    const fallbackText = (input.fallbackText ?? input.caption ?? '').trim();

    let rawExtraction: RawGeminiExtraction;
    let source: 'GEMINI' | 'FALLBACK';

    if (this.isConfigured && hasImage) {
      const prompt = this.buildImagePrompt(input.mode, ctx, input.caption);
      const parts: Array<Record<string, unknown>> = [
        { text: prompt },
        {
          inlineData: {
            mimeType: input.mimeType ?? 'image/jpeg',
            data: input.imageBase64!.trim(),
          },
        },
      ];
      rawExtraction = await this.callGeminiJson(parts, ctx.shop?.id);
      source = 'GEMINI';
    } else {
      source = 'FALLBACK';
      if (input.mode === 'KACHA_BILL') {
        const kachaRawLines =
          input.rawKachaLines ??
          (fallbackText ? parseFallbackKachaTextToLines(fallbackText) : []);
        rawExtraction = {
          transcript: fallbackText || kachaRawLines.map((l) => l.rawText ?? String(l.amount)).join('\n'),
          voucherType: 'SALES',
          paymentMode: CREDIT_HINT_RE.test(fallbackText)
            ? 'CREDIT'
            : UPI_HINT_RE.test(fallbackText)
              ? 'UPI'
              : 'CASH',
          partyText: extractPartyAndCleanUtterance(fallbackText, ctx.parties, ctx.items).partyText,
          invoiceDate: input.invoiceDate ?? null,
          lines: kachaRawLines.map((kl) => ({
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            itemText: kl.itemText ?? null,
            qty: kl.qty ?? null,
            unit: kl.unit ?? null,
            spokenAmount: kl.amount,
            unitRate: null,
          })),
        };
      } else {
        rawExtraction = deterministicParseTextOrder(
          fallbackText,
          ctx,
          input.mode === 'PURCHASE' ? 'PURCHASE' : 'SALES',
          invoiceDate,
        );
      }
    }

    const party = resolvePartyDeterministically(rawExtraction.partyText, ctx.parties, {
      lineItemTexts: rawExtraction.lines.map((l) => l.itemText ?? '').filter(Boolean),
      items: ctx.items,
    });
    const voucherType: InvoiceVoucherType =
      input.mode === 'PURCHASE'
        ? 'PURCHASE'
        : rawExtraction.voucherType ?? 'SALES';
    const paymentMode: PaymentMode = rawExtraction.paymentMode ?? 'CASH';
    const resolvedDate = rawExtraction.invoiceDate ?? invoiceDate;

    // Special path for KACHA_BILL: deterministic reconciliation via @kirana/shared!
    if (input.mode === 'KACHA_BILL') {
      const kachaInputs: KachaBillLineInput[] = [];

      if (source === 'FALLBACK' && input.rawKachaLines && input.rawKachaLines.length > 0) {
        kachaInputs.push(...input.rawKachaLines);
      } else {
        for (let i = 0; i < rawExtraction.lines.length; i++) {
          const rl = rawExtraction.lines[i];
          const amount =
            rl.spokenAmount ??
            (rl.qty && rl.unitRate ? round2(rl.qty * rl.unitRate) : undefined);
          if (amount === undefined || amount <= 0) continue;
          kachaInputs.push({
            lineId: `kacha_${i + 1}`,
            rawText: rl.rawText || `${rl.itemText ?? ''} ${amount}`.trim(),
            ...(rl.itemText?.trim() ? { itemText: rl.itemText.trim() } : {}),
            ...(rl.qty !== undefined && rl.qty !== null ? { qty: rl.qty } : {}),
            ...(rl.unit?.trim() ? { unit: rl.unit.trim() } : {}),
            amount: round2(amount),
          });
        }
      }

      const kachaBillResult = reconcileKachaBillLines(
        kachaInputs,
        ctx.items,
        ctx.benchmarks ?? [],
      );

      const itemById = new Map(ctx.items.map((it) => [it.id, it]));
      const lines: ParsedLineResolution[] = [];
      const draftLines: InvoiceLineInput[] = [];

      for (const kl of kachaBillResult.lines) {
        const matchedItem = kl.matchedItemId
          ? itemById.get(kl.matchedItemId)
          : undefined;

        if (kl.status === 'AUTO_RESOLVED' && matchedItem && kl.qty && kl.unit) {
          const rate = kl.effectiveRate ?? matchedItem.sellingPrice;
          const isLoose = Boolean(matchedItem.isLooseItem);
          const needsOverride = isLoose || round2(kl.qty * rate) !== kl.amount;
          const draftLine = buildInvoiceLineInputFromItem({
            item: matchedItem,
            qty: kl.qty,
            unit: kl.unit,
            conversionFactor: kl.conversionFactor ?? 1,
            baseQty: kl.baseQty ?? kl.qty,
            rate: isLoose ? matchedItem.sellingPrice : rate,
            ...(needsOverride ? { overrideLineTotal: kl.amount } : {}),
          });
          draftLines.push(draftLine);

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status: 'AUTO_MATCH',
            reason: kl.reason,
            matchedItem,
            draftLine,
            itemCandidates: [
              {
                itemId: matchedItem.id,
                itemName: matchedItem.name,
                score: 1,
                matchedOn: 'exact',
                sellingPrice: matchedItem.sellingPrice,
                baseUnit: matchedItem.baseUnit,
              },
            ],
            spokenAmount: kl.amount,
            parsedQty: kl.qty,
            parsedUnit: kl.unit,
          });
        } else {
          const candidateSummaries: ItemCandidateSummary[] = kl.priceHints.map((h) => {
            const it = itemById.get(h.itemId);
            return {
              itemId: h.itemId,
              itemName: h.itemName,
              score: h.confidence,
              matchedOn: h.matchQuality,
              sellingPrice: it?.sellingPrice ?? h.effectiveRate,
              baseUnit: it?.baseUnit ?? h.unit,
            };
          });

          const status: MatchDecision =
            kl.status === 'UNKNOWN_ITEM' && candidateSummaries.length === 0
              ? 'UNKNOWN'
              : 'CLARIFY';

          lines.push({
            lineIndex: kl.lineIndex,
            action: 'ADD',
            rawText: kl.rawText ?? `${kl.itemText ?? ''} ${kl.amount}`.trim(),
            ...(kl.itemText ? { itemText: kl.itemText } : {}),
            status,
            clarificationType:
              kl.status === 'NEEDS_CLARIFICATION'
                ? kl.matchedItemId
                  ? 'PRICING_AMBIGUOUS'
                  : 'ITEM_AMBIGUOUS'
                : 'UNKNOWN_ITEM',
            reason: kl.reason,
            ...(matchedItem ? { matchedItem } : {}),
            itemCandidates: candidateSummaries,
            spokenAmount: kl.amount,
            ...(kl.suggestedHsnCode ? { suggestedHsnCode: kl.suggestedHsnCode } : {}),
            ...(kl.suggestedGstSlab !== undefined
              ? { suggestedGstSlab: kl.suggestedGstSlab }
              : {}),
          });
        }
      }

      const { draftStatus, needsClarification } = deriveDraftStatus(
        party,
        lines,
        kachaBillResult,
      );

      return {
        mode: 'KACHA_BILL',
        source,
        rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
        transcript: rawExtraction.transcript || fallbackText,
        voucherType,
        paymentMode,
        invoiceDate: resolvedDate,
        party,
        lines,
        draftLines,
        draftStatus,
        needsClarification,
        estimatedTotal: kachaBillResult.instantGrandTotal,
        kachaBillResult,
        invoiceDateRead: rawExtraction.invoiceDate ?? null,
        ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
      };
    }

    // Standard ORDER or PURCHASE image flow
    const { lines, draftLines, estimatedTotal } = postProcessRawLines(
      rawExtraction.lines,
      ctx,
      { voucherType, partyText: rawExtraction.partyText, trustAiFields: source === 'GEMINI' },
    );
    const { draftStatus, needsClarification } = deriveDraftStatus(party, lines);

    return {
      mode: input.mode,
      source,
      rawModelOutput: rawExtraction.rawReply ?? rawExtraction,
      unreadText: rawExtraction.unreadText ?? [],
      transcript: rawExtraction.transcript || fallbackText,
      voucherType,
      paymentMode,
      invoiceDate: resolvedDate,
      party,
      lines,
      draftLines,
      draftStatus,
      needsClarification,
      estimatedTotal,
      invoiceDateRead: rawExtraction.invoiceDate ?? null,
      ...(rawExtraction.paymentCue ? { paymentCue: rawExtraction.paymentCue } : {}),
    };
  }
}

export async function parseVoiceOrder(
  input: VoiceOrderInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseVoiceOrder(input, ctx);
}

export async function parseBillImage(
  input: BillImageInput,
  ctx: ShopCatalogContext,
  options?: GeminiServiceOptions,
): Promise<AiParseResult> {
  return new GeminiService(options).parseBillImage(input, ctx);
}
