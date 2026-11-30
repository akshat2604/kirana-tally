import { inferPricingFromSpokenAmount, round2, toPaise } from '@kirana/shared';
import { buildInvoiceLineInputFromItem, computeLineRecommendation, recoFieldsForResolution } from '../lineBuild.js';
import { type LineWithItem, type PostProcessState, pushResolution } from './context.js';

export function pricedByAmount(line: LineWithItem, state: PostProcessState): 'done' | void {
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
        shopKnowledge: state.ctx.shopKnowledge,
        globalKnowledge: state.ctx.globalKnowledge,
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
        lineIndex: line.idx,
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
        shopKnowledge: state.ctx.shopKnowledge,
        globalKnowledge: state.ctx.globalKnowledge,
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
        lineIndex: line.idx,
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
        shopKnowledge: state.ctx.shopKnowledge,
        globalKnowledge: state.ctx.globalKnowledge,
      });
      state.totalPaise += toPaise(line.spokenAmount);
      pushResolution(state, line, {
        lineIndex: line.idx,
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
    return 'done';
  }
}
