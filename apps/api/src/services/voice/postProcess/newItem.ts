import { buildProvisionalInvoiceLine, canonicalProvisionalUnit, suggestKiranaHsnGst, toPaise } from '@kirana/shared';
import { MIN_GUESS_SCORE, computeLineRecommendation, recoFieldsForResolution, joinFlags, newItemPriceFlag } from '../lineBuild.js';
import { type LineWithItem, type PostProcessState, pushResolution } from './context.js';

export function newItemLine(line: LineWithItem, state: PostProcessState): 'done' | void {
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
      newItemPriceFlag(line.itemText, provisionalUnit, perUnitRate, state.ctx.benchmarks),
    );
    const recoRes = computeLineRecommendation({
      itemName: line.itemText,
      baseUnit: provisionalUnit,
      convFactor: 1,
      spokenRatePaise,
      extractedGstSlab: line.extractedGstSlab,
      applyRecoGstToLine: true,
      shopKnowledge: state.ctx.shopKnowledge,
      globalKnowledge: state.ctx.globalKnowledge,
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
      lineIndex: line.idx,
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
    return 'done';
  }
}

export function ambiguousMatchLine(line: LineWithItem, state: PostProcessState): 'done' | void {
  if (line.decision === 'CLARIFY' && state.options.fillUnresolved && line.itemMatch.candidates[0]) {
    line.guessedFromAmbiguous = line.itemText;
  } else if (line.decision === 'CLARIFY') {
    pushResolution(state, line, {
      lineIndex: line.idx,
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
    return 'done';
  }
}
