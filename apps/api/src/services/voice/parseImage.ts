import { buildProvisionalInvoiceLine, reconcileKachaBillLines, round2, type InvoiceLineInput, type InvoiceVoucherType, type KachaBillLineInput, type MatchDecision, type PaymentMode } from '@kirana/shared';
import { todayIsoDate } from './text.js';
import { type ShopCatalogContext, type BillImageInput, type ItemCandidateSummary, type ParsedLineResolution, type AiParseResult, type RawExtractedLine, type RawGeminiExtraction, type GeminiJsonTransport } from './types.js';
import { extractPartyAndCleanUtterance, resolvePartyDeterministically } from './party.js';
import { CREDIT_HINT_RE, UPI_HINT_RE, deterministicParseTextOrder, parseFallbackKachaTextToLines } from './fallbackParser.js';
import { buildInvoiceLineInputFromItem } from './lineBuild.js';
import { deriveDraftStatus } from './draftStatus.js';
import { buildImagePrompt } from './prompts.js';
import { postProcessRawLines } from './postProcess/index.js';
import { applyNameChecks, cleanPhotoLines } from './photoLines.js';

/**
 * Qty for a provisional new-item line: the reconciliation input's qty, else the photo's own qty,
 * else amount / unitRate when that is a whole number of units. Undefined means the line is billed
 * as 1 at the amount.
 */
function provisionalQtyFor(
  kacha: KachaBillLineInput | undefined,
  src: RawExtractedLine | undefined,
  amount: number,
): number | undefined {
  if (kacha?.qty !== undefined) return kacha.qty;
  if (src?.qty !== undefined && src.qty !== null) return src.qty;
  if (src?.unitRate && src.unitRate > 0) {
    const units = amount / src.unitRate;
    if (Number.isInteger(round2(units)) && round2(units) > 0) return round2(units);
  }
  return undefined;
}

/**
 * Parses a handwritten grocery list (`ORDER`), wholesaler bill (`PURCHASE`), or
 * rough handwritten slip (`KACHA_BILL`). For `KACHA_BILL`, reconciles all lines via
 * `@kirana/shared`'s `reconcileKachaBillLines(...)` to return an instant grand total
 * immediately plus 1-tap hints for price-only lines.
 */
export async function executeParseBillImage(
  transport: GeminiJsonTransport,
  input: BillImageInput,
  ctx: ShopCatalogContext,
): Promise<AiParseResult> {
  const invoiceDate = input.invoiceDate ?? todayIsoDate();
  const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
  const fallbackText = (input.fallbackText ?? input.caption ?? '').trim();

  let rawExtraction: RawGeminiExtraction;
  let source: 'GEMINI' | 'FALLBACK';

  if (transport.isConfigured && hasImage) {
    const prompt = buildImagePrompt(input.mode, ctx, input.caption, { photoRules: input.photoRules });
    const parts: Array<Record<string, unknown>> = [
      { text: prompt },
      {
        inlineData: {
          mimeType: input.mimeType ?? 'image/jpeg',
          data: input.imageBase64!.trim(),
        },
      },
    ];
    rawExtraction = await transport.callGeminiJson(parts, ctx.shop?.id);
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

  // Photo lines only (AI reads): payment notes dropped, HSN checked, unsupported names flagged.
  const photoCleanup = source === 'GEMINI' ? cleanPhotoLines(rawExtraction.lines) : undefined;
  if (photoCleanup) rawExtraction = { ...rawExtraction, lines: photoCleanup.lines };
  const nameChecks = photoCleanup?.nameChecks ?? new Map<number, string>();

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
    const kachaChecks = new Map<number, string>();
    // The Gemini line behind each kachaInputs entry (photo only): keeps its qty, unit and rate for
    // a provisional new item, which the reconciliation input does not carry.
    const kachaSource: Array<RawExtractedLine | undefined> = [];

    if (source === 'FALLBACK' && input.rawKachaLines && input.rawKachaLines.length > 0) {
      kachaInputs.push(...input.rawKachaLines);
    } else {
      for (let i = 0; i < rawExtraction.lines.length; i++) {
        const rl = rawExtraction.lines[i];
        const amount =
          rl.spokenAmount ??
          (rl.qty && rl.unitRate ? round2(rl.qty * rl.unitRate) : undefined);
        if (amount === undefined || amount <= 0) continue;
        const check = nameChecks.get(i);
        if (check !== undefined) kachaChecks.set(kachaInputs.length, check);
        kachaSource.push(rl);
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

        // Counter app: a named item the shop does not stock is billed as a provisional new item.
        // PRICE_ONLY lines are never converted (no name to bill).
        const rawKacha = kachaInputs[kl.lineIndex];
        let provisionalLine: ReturnType<typeof buildProvisionalInvoiceLine> | undefined;
        const src = kachaSource[kl.lineIndex];
        const provisionalQty = provisionalQtyFor(rawKacha, src, kl.amount);
        const provisionalUnit = rawKacha?.unit ?? src?.unit?.trim() ?? undefined;
        if (
          Boolean(input.fillUnresolvedLines) &&
          kl.status === 'UNKNOWN_ITEM' &&
          Boolean(kl.itemText?.trim())
        ) {
          provisionalLine = buildProvisionalInvoiceLine({
            spokenName: kl.itemText!.trim(),
            ...(provisionalQty !== undefined ? { qty: provisionalQty } : {}),
            ...(provisionalUnit ? { unit: provisionalUnit } : {}),
            spokenAmount: kl.amount,
            ...(kl.suggestedHsnCode ? { hsnCode: kl.suggestedHsnCode } : {}),
            ...(kl.suggestedGstSlab !== undefined ? { gstSlab: kl.suggestedGstSlab } : {}),
          });
          draftLines.push(provisionalLine);
        }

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
          ...(provisionalLine
            ? {
                draftLine: provisionalLine,
                isNewItem: true,
                targetItemId: provisionalLine.itemId,
                ...(provisionalQty !== undefined ? { parsedQty: provisionalQty } : {}),
                ...(provisionalUnit ? { parsedUnit: provisionalUnit } : {}),
              }
            : {}),
        });
      }
    }

    applyNameChecks(lines, kachaChecks);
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
    {
      voucherType,
      partyText: rawExtraction.partyText,
      trustAiFields: source === 'GEMINI',
      // A photo name not in the catalog is billed as a new item (AGENTS section 1), as on the kacha path.
      fillUnresolved: Boolean(input.fillUnresolvedLines),
    },
  );
  applyNameChecks(lines, nameChecks);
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
