import { buildStockItemFromLine, type InvoiceLineInput, type InvoiceVoucherType, type StockItem } from '@kirana/shared';
import { normalizePartyKey } from '../text.js';
import { type ShopCatalogContext, type CartContextLine, type RawExtractedLine, type ParsedLineResolution } from '../types.js';
import { stripPartyLabels } from '../party.js';
import { normalizeExtractedHsn, normalizeExtractedGstSlab } from '../lineBuild.js';
import { type LineContext, type PostProcessState, hasItemText } from './context.js';
import { applySpokenRate, indianQuantityProbe, cleanSpokenName, normalizeQtyUnit, reconcileQtyRate } from './lineIntake.js';
import { requireItemText, dropCustomerNameLine, matchItem, dropBareCustomerLine } from './matchItem.js';
import { newItemLine, ambiguousMatchLine } from './newItem.js';
import { spokenUnitAndPack, spokenUnitCheck } from './spokenUnit.js';
import { pricedByAmount } from './pricing.js';
import { convertToBaseUnit, resolveLineRate, buildPricedLine } from './buildLine.js';
import { attachDetectedParty, consolidateCorrections } from './crossLine.js';

export function postProcessRawLines(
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

    applySpokenRate(line, state);

    indianQuantityProbe(line, state);

    cleanSpokenName(line, state);

    normalizeQtyUnit(line, state);

    reconcileQtyRate(line, state);

    if (!hasItemText(line)) {
      requireItemText(line, state);
      continue;
    }

    if (dropCustomerNameLine(line, state) === 'done') continue;

    matchItem(line, state);

    if (dropBareCustomerLine(line, state) === 'done') continue;

    if (newItemLine(line, state) === 'done') continue;

    if (ambiguousMatchLine(line, state) === 'done') continue;

    spokenUnitAndPack(line, state);

    if (pricedByAmount(line, state) === 'done') continue;

    spokenUnitCheck(line, state);

    convertToBaseUnit(line, state);

    resolveLineRate(line, state);

    buildPricedLine(line, state);
  }

  // draftLines/totalPaise above are rebuilt after corrections are applied.
  return attachDetectedParty(consolidateCorrections(state), state);
}

/**
 * New items already on the cart are not in the catalog yet; add them for matching so a later
 * "kurkure 3 kar do" lands on the same line.
 */
export function withCartItemsForMatching(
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
