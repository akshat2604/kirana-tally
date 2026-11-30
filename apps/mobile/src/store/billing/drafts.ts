// Draft reconciliation, kacha 1-tap tagging, draft confirmation and the local draft builder.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { isProvisionalItemId, reconcileKachaBillLines } from '@kirana/shared';
import type { InvoiceLineInput, KachaBillPriceHint, PaymentMode, Shop } from '@kirana/shared';
import type { CartLine, DeviceRole, LocalCounterSequence, MobileDraft, PartyWithLive, StockItemWithLive } from '../../types';
import { assertCanWrite } from './permissions';
import { round3, makeClientId, getTodayIso } from './ids';
import { cartLinesToInvoiceInputs } from './cartLines';
import { draftVerificationChecks } from './verification';
import { finalizeOfflineInvoice } from './finalize';
import type { FinalizeInvoiceResult } from './finalize';

export function draftToCartLines(draft: MobileDraft): CartLine[] {
  return draft.lines.map((line, idx) => {
    const factor = line.conversionFactor ?? 1;
    const baseQty = line.baseQty ?? round3(line.qty * factor);
    const baseUnit = line.baseUnit ?? line.unit;
    return {
      lineId: `draft_${draft.id}_${idx}`,
      ...(isProvisionalItemId(line.itemId) ? { isNewItem: true } : {}),
      itemId: line.itemId,
      itemName: line.itemName,
      tallyItemName: line.tallyItemName ?? line.itemName,
      ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
      qty: line.qty,
      unit: line.unit,
      baseUnit,
      conversionFactor: factor,
      baseQty,
      rate: line.rate,
      isTaxInclusive: line.isTaxInclusive,
      gstSlab: line.gstSlab,
      ...(line.overrideLineTotal !== undefined
        ? { overrideLineTotal: line.overrideLineTotal }
        : {}),
      ...(factor !== 1 ? { note: `${line.qty} ${line.unit} = ${baseQty} ${baseUnit}` } : {}),
      // Drafts are GST bills already; the kacha split only applies to the counter cart.
      onPakkaBill: true,
    };
  });
}

/**
 * Applies a 1-tap `KachaBillPriceHint` to a price-only or needs-clarification line
 * on a kacha draft, adding the resolved `InvoiceLineInput` and updating `isGstReady`.
 */
export function applyKachaHintToDraft(
  draft: MobileDraft,
  lineIndex: number,
  hint: KachaBillPriceHint,
  items: readonly StockItemWithLive[],
): MobileDraft {
  if (!draft.kachaBillResult) return draft;
  const item = items.find((i) => i.id === hint.itemId);
  if (!item) return draft;

  const updatedKachaLines = draft.kachaBillResult.lines.map((line) => {
    if (line.lineIndex !== lineIndex) return line;
    return {
      ...line,
      status: 'AUTO_RESOLVED' as const,
      matchedItemId: item.id,
      matchedItemName: item.name,
      qty: hint.qty,
      unit: hint.unit,
      baseQty: hint.baseQty,
      conversionFactor: hint.conversionFactor,
      effectiveRate: hint.effectiveRate,
      candidateItemIds: [item.id],
      priceHints: [],
      reason: `Tagged: ${hint.reason}`,
    };
  });

  const resolvedCount = updatedKachaLines.filter((l) => l.status === 'AUTO_RESOLVED').length;
  const needsClarificationCount = updatedKachaLines.filter(
    (l) => l.status === 'NEEDS_CLARIFICATION',
  ).length;
  const priceOnlyCount = updatedKachaLines.filter((l) => l.status === 'PRICE_ONLY').length;
  const unknownItemCount = updatedKachaLines.filter((l) => l.status === 'UNKNOWN_ITEM').length;
  const isGstReady =
    updatedKachaLines.length > 0 && resolvedCount === updatedKachaLines.length;

  const rebuiltInvoiceLines: InvoiceLineInput[] = [];
  for (const kl of updatedKachaLines) {
    if (kl.status !== 'AUTO_RESOLVED' || !kl.matchedItemId) continue;
    const matched = items.find((i) => i.id === kl.matchedItemId);
    if (!matched) continue;
    rebuiltInvoiceLines.push({
      itemId: matched.id,
      itemName: matched.name,
      tallyItemName: matched.tallyName,
      ...(matched.hsnCode ? { hsnCode: matched.hsnCode } : {}),
      qty: kl.qty ?? 1,
      unit: kl.unit ?? matched.baseUnit,
      conversionFactor: kl.conversionFactor ?? 1,
      baseUnit: matched.baseUnit,
      baseQty: kl.baseQty ?? kl.qty ?? 1,
      rate: kl.effectiveRate ?? matched.sellingPrice,
      isTaxInclusive: matched.isTaxInclusive,
      gstSlab: matched.gstSlab,
      ...(matched.isLooseItem ? { overrideLineTotal: kl.amount } : {}),
    });
  }

  return {
    ...draft,
    lines: rebuiltInvoiceLines,
    kachaBillResult: {
      ...draft.kachaBillResult,
      resolvedCount,
      needsClarificationCount,
      priceOnlyCount,
      unknownItemCount,
      isGstReady,
      lines: updatedKachaLines,
    },
    status:
      isGstReady && !draft.partyCandidateIds?.length ? 'READY' : 'PENDING_CLARIFICATION',
    updatedAt: new Date().toISOString(),
  };
}

export function resolveDraftParty(
  draft: MobileDraft,
  party: PartyWithLive,
): MobileDraft {
  const kachaReady = draft.kachaBillResult ? draft.kachaBillResult.isGstReady : true;
  return {
    ...draft,
    partyId: party.id,
    partyName: party.name,
    ...(party.gstin ? { partyGstin: party.gstin } : {}),
    ...(party.stateCode ? { partyStateCode: party.stateCode } : {}),
    partyClarificationQuery: undefined,
    partyCandidateIds: undefined,
    status: kachaReady && draft.lines.length > 0 ? 'READY' : 'PENDING_CLARIFICATION',
    updatedAt: new Date().toISOString(),
  };
}

export interface ConfirmDraftResult extends FinalizeInvoiceResult {
  updatedDrafts: MobileDraft[];
}

export function confirmDraftLocally(params: {
  role: DeviceRole;
  shop: Shop;
  draft: MobileDraft;
  drafts: readonly MobileDraft[];
  items: readonly StockItemWithLive[];
  parties: readonly PartyWithLive[];
  counterSequence: LocalCounterSequence;
  paymentModeOverride?: PaymentMode;
  now?: string;
}): ConfirmDraftResult {
  assertCanWrite(params.role);

  if (params.draft.status === 'FINALIZED') {
    throw new Error(`Draft ${params.draft.id} is already finalized`);
  }
  if (params.draft.status === 'CANCELLED') {
    throw new Error(`Draft ${params.draft.id} has been cancelled`);
  }
  if (params.draft.kachaBillResult && !params.draft.kachaBillResult.isGstReady) {
    throw new Error(
      'All price-only kacha lines must be tagged with an item before confirming as a GST pakka bill',
    );
  }
  if (params.draft.lines.length === 0) {
    throw new Error('Draft has no billable lines');
  }
  if (draftVerificationChecks(params.draft).length > 0) {
    throw new Error('Draft has lines to verify before billing');
  }

  const cart = draftToCartLines(params.draft);
  const party = params.draft.partyId
    ? params.parties.find((p) => p.id === params.draft.partyId)
    : undefined;

  const finalized = finalizeOfflineInvoice({
    role: params.role,
    shop: params.shop,
    cart,
    items: params.items,
    parties: params.parties,
    counterSequence: params.counterSequence,
    options: {
      party,
      paymentMode: params.paymentModeOverride ?? params.draft.paymentMode ?? 'CASH',
      voucherType: params.draft.voucherType,
      invoiceDate: params.draft.invoiceDate,
      narration: params.draft.narration,
      channel: params.draft.channel,
      draftId: params.draft.id,
      skipStockDeduction: Boolean(params.draft.stockDeductedOnKacha),
    },
    now: params.now,
  });

  const now = params.now ?? new Date().toISOString();
  const updatedDrafts = params.drafts.map((d) =>
    d.id === params.draft.id
      ? { ...d, status: 'FINALIZED' as const, updatedAt: now }
      : d,
  );

  return {
    ...finalized,
    updatedDrafts,
  };
}

export interface SaveKachaSlipResult {
  draft: MobileDraft;
  updatedItems: StockItemWithLive[];
}

/**
 * Saves the counter cart as a Kacha Slip (`documentKind: 'KACHA_SLIP'`).
 * Never allocates a GST invoice number and never creates a Tally outbox event.
 * Optionally deducts internal shop stock in base units (tracked via `stockDeductedOnKacha`
 * so converting to Pakka later will not double-deduct stock).
 */
export function saveCartAsKachaSlipLocally(params: {
  role: DeviceRole;
  shop: Shop;
  cart: readonly CartLine[];
  items: readonly StockItemWithLive[];
  party?: PartyWithLive | null;
  paymentMode: PaymentMode;
  deductStock?: boolean;
  narration?: string;
  now?: string;
}): SaveKachaSlipResult {
  assertCanWrite(params.role);
  if (params.cart.length === 0) {
    throw new Error('Cart is empty');
  }

  const now = params.now ?? new Date().toISOString();
  const deductStock = params.deductStock ?? true;
  const lines = cartLinesToInvoiceInputs(params.cart);

  let updatedItems: StockItemWithLive[] = [...params.items];
  if (deductStock) {
    const deltaByItem = new Map<string, number>();
    for (const line of params.cart) {
      deltaByItem.set(
        line.itemId,
        round3((deltaByItem.get(line.itemId) ?? 0) - line.baseQty),
      );
    }
    updatedItems = params.items.map((item) => {
      const delta = deltaByItem.get(item.id);
      return delta !== undefined
        ? { ...item, liveStock: round3(item.liveStock + delta) }
        : item;
    });
  }

  const draft: MobileDraft = {
    id: makeClientId('kacha'),
    shopId: params.shop.id,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: getTodayIso(),
    ...(params.party ? { partyId: params.party.id, partyName: params.party.name } : {}),
    ...(params.party?.gstin ? { partyGstin: params.party.gstin } : {}),
    ...(params.party?.stateCode ? { partyStateCode: params.party.stateCode } : {}),
    paymentMode: params.paymentMode,
    lines,
    ...(params.narration?.trim() ? { narration: params.narration.trim() } : {}),
    status: 'READY',
    documentKind: 'KACHA_SLIP',
    deductStockOnKacha: deductStock,
    ...(deductStock ? { stockDeductedOnKacha: true } : {}),
    sourceLabel: 'KACHA_SLIP',
    createdAt: now,
    updatedAt: now,
  };

  return { draft, updatedItems };
}

export function reverseKachaStockLocally(
  draft: MobileDraft,
  items: readonly StockItemWithLive[],
): StockItemWithLive[] {
  if (!draft.stockDeductedOnKacha || draft.lines.length === 0) {
    return [...items];
  }
  const deltaByItem = new Map<string, number>();
  for (const line of draft.lines) {
    const baseQty = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    const reverseDelta = draft.voucherType === 'SALES' ? baseQty : -baseQty;
    deltaByItem.set(
      line.itemId,
      round3((deltaByItem.get(line.itemId) ?? 0) + reverseDelta),
    );
  }
  return items.map((item) => {
    const delta = deltaByItem.get(item.id);
    return delta !== undefined
      ? { ...item, liveStock: round3(item.liveStock + delta) }
      : item;
  });
}

export function buildLocalKachaDraftFromText(
  shopId: string,
  rawText: string,
  items: readonly StockItemWithLive[],
): MobileDraft {
  const rawLines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const amountMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:\/-|rs\.?|₹)?\s*$/i);
      const amount = amountMatch ? Number(amountMatch[1]) : 0;
      return amount > 0 ? { rawText: line, amount } : null;
    })
    .filter((entry): entry is { rawText: string; amount: number } => entry !== null);

  const kachaBillResult =
    rawLines.length > 0 ? reconcileKachaBillLines(rawLines, items) : undefined;
  const now = new Date().toISOString();

  const resolvedLines: InvoiceLineInput[] = [];
  if (kachaBillResult) {
    for (const line of kachaBillResult.lines) {
      if (line.status !== 'AUTO_RESOLVED' || !line.matchedItemId) continue;
      const item = items.find((i) => i.id === line.matchedItemId);
      if (!item) continue;
      resolvedLines.push({
        itemId: item.id,
        itemName: item.name,
        tallyItemName: item.tallyName,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        qty: line.qty ?? 1,
        unit: line.unit ?? item.baseUnit,
        conversionFactor: line.conversionFactor ?? 1,
        baseUnit: item.baseUnit,
        baseQty: line.baseQty ?? line.qty ?? 1,
        rate: line.effectiveRate ?? item.sellingPrice,
        isTaxInclusive: item.isTaxInclusive,
        gstSlab: item.gstSlab,
        ...(item.isLooseItem ? { overrideLineTotal: line.amount } : {}),
      });
    }
  }

  return {
    id: makeClientId('draft_kacha'),
    shopId,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: getTodayIso(),
    partyName: 'Walk-in Cash Customer',
    paymentMode: 'CASH',
    lines: resolvedLines,
    rawInputText: rawText,
    narration: 'Kacha Bill Capture',
    status: kachaBillResult?.isGstReady ? 'READY' : 'PENDING_CLARIFICATION',
    createdAt: now,
    updatedAt: now,
    kachaBillResult,
    sourceLabel: 'KACHA_PHOTO',
  };
}
