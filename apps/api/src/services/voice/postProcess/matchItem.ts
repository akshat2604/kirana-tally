import { matchCatalogItem, matchParty, toPaise } from '@kirana/shared';
import { normalizePartyKey } from '../text.js';
import { WEIGHT_VOLUME_UNIT_RE } from '../units.js';
import { stripPartyLabels, looksLikePartyNotItem } from '../party.js';
import { MIN_GUESS_SCORE, LOOSE_WINS_OVER_PACKET_SCORE, joinFlags } from '../lineBuild.js';
import { type LineContext, type LineWithItem, type PostProcessState, pushResolution } from './context.js';

export function requireItemText(line: LineContext, state: PostProcessState): void {
    pushResolution(state, line, {
      lineIndex: line.idx,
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
}

export function dropCustomerNameLine(line: LineWithItem, state: PostProcessState): 'done' | void {
  // Gemini sometimes returns a customer's name as an item line. A strong party match that is not an
  // exact item name (name, alias or whole word) becomes a customer suggestion, never an item.
  if (looksLikePartyNotItem(line.itemText, state.ctx.items, state.ctx.parties)) {
    if (!state.options.partyText && !state.detectedPartyText) {
      state.detectedPartyText = line.itemText;
    }
    return 'done';
  }
}

export function matchItem(line: LineWithItem, state: PostProcessState): 'done' | void {
  line.itemMatch = matchCatalogItem(line.itemText, state.ctx.items);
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
}

export function dropBareCustomerLine(line: LineWithItem, state: PostProcessState): 'done' | void {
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
    const partyProbe = matchParty(cleanLineParty, state.ctx.parties);
    const partyTopScore = partyProbe.candidates[0]?.score ?? 0;
    const matchesKnownParty =
      partyProbe.decision !== 'UNKNOWN' && partyTopScore >= MIN_GUESS_SCORE;
    if (matchesPartyText || matchesKnownParty) {
      if (!state.options.partyText && !state.detectedPartyText) {
        state.detectedPartyText = line.itemText;
      }
      return 'done';
    }
  }
}
