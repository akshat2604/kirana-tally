// Offline bill finalization: stock and udhaar ledger deltas, and the finalized offline invoice.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { getIndianFinancialYear, nextInvoiceNumber, round2 } from '@kirana/shared';
import type { FinalizedInvoice, InvoiceChannel, Shop, TallySyncEvent } from '@kirana/shared';
import type { BillingFinalizeOptions, CartLine, DeviceRole, KachaSlip, LocalCounterSequence, PartyWithLive, PendingSyncInvoice, StockItemWithLive } from '../../types';
import { assertCanWrite } from './permissions';
import { round3, makeClientId, getTodayIso } from './ids';
import { addMissingItemsForBill, cartPakkaLines, cartKachaLines, cartKachaTotal, cartLinesToInvoiceInputs, computeCartTotals } from './cartLines';

export interface FinalizeInvoiceResult {
  /** The GST invoice. Absent when every cart line is kacha (no GST bill is created). */
  invoice?: FinalizedInvoice;
  /** The kacha lines of the bill (not on the GST bill). Absent when every line is pakka. */
  kachaSlip?: KachaSlip;
  nextCounterSequence: LocalCounterSequence;
  updatedItems: StockItemWithLive[];
  updatedParties: PartyWithLive[];
  pendingSync: PendingSyncInvoice;
  /** Tally outbox event for the GST invoice. Kacha slips get none (Tally treatment is a CA decision). */
  outboxEvent?: TallySyncEvent;
}

export function applyInvoiceStockAndPartyDeltas(
  invoice: FinalizedInvoice,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
): { updatedItems: StockItemWithLive[]; updatedParties: PartyWithLive[] } {
  const stockDeltaByItem = new Map<string, number>();
  const sign = invoice.voucherType === 'SALES' ? -1 : 1;

  for (const line of invoice.lines) {
    const baseDelta = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    stockDeltaByItem.set(
      line.itemId,
      round3((stockDeltaByItem.get(line.itemId) ?? 0) + sign * baseDelta),
    );
  }

  const updatedItems = items.map((item) => {
    const delta = stockDeltaByItem.get(item.id);
    if (!delta) return item;
    return {
      ...item,
      liveStock: round3(item.liveStock + delta),
    };
  });

  let updatedParties = [...parties];
  if (invoice.partyId && invoice.paymentMode === 'CREDIT') {
    const balanceDelta =
      invoice.voucherType === 'SALES' ? invoice.grandTotal : -invoice.grandTotal;
    updatedParties = parties.map((p) =>
      p.id === invoice.partyId
        ? { ...p, liveBalance: round2(p.liveBalance + balanceDelta) }
        : p,
    );
  }

  return { updatedItems, updatedParties };
}

/** Local mirror of the server's kacha handling: stock in base units, udhaar on CREDIT. */
export function applyKachaSlipDeltas(
  slip: KachaSlip,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[],
  voucherType: 'SALES' | 'PURCHASE' = 'SALES',
): { updatedItems: StockItemWithLive[]; updatedParties: PartyWithLive[] } {
  const sign = voucherType === 'SALES' ? -1 : 1;
  const stockDeltaByItem = new Map<string, number>();
  for (const line of slip.lines) {
    const baseDelta = line.baseQty ?? round3(line.qty * (line.conversionFactor ?? 1));
    stockDeltaByItem.set(
      line.itemId,
      round3((stockDeltaByItem.get(line.itemId) ?? 0) + sign * baseDelta),
    );
  }
  const updatedItems = items.map((item) => {
    const delta = stockDeltaByItem.get(item.id);
    return delta ? { ...item, liveStock: round3(item.liveStock + delta) } : item;
  });

  let updatedParties = [...parties];
  if (slip.partyId && slip.paymentMode === 'CREDIT') {
    const balanceDelta = voucherType === 'SALES' ? slip.total : -slip.total;
    updatedParties = parties.map((p) =>
      p.id === slip.partyId ? { ...p, liveBalance: round2(p.liveBalance + balanceDelta) } : p,
    );
  }
  return { updatedItems, updatedParties };
}

/**
 * Finalizes a bill completely on-device (offline-first!):
 * - Guards against Read-Only Staff writes (`assertCanWrite`).
 * - Pakka lines (`onPakkaBill`) go on a GST invoice with a GST Rule 46 counter number (`FY/C-XXXX`).
 * - Kacha lines (not on the GST bill) become a `KachaSlip`: no invoice number, no Tally outbox row.
 *   If every line is kacha, no GST invoice is created at all.
 * - Deducts exact `baseQty` from `liveStock` for both kinds (e.g. 1 Box Lux = -12 Pcs!).
 * - Updates party Udhaar balance on CREDIT for both kinds.
 * - Enqueues an idempotent `PendingSyncInvoice` (carrying the invoice and/or kacha lines).
 *
 * Open CA decision (AGENTS.md section 6): whether kacha sales are exported to Tally, e.g. as a
 * daily cash summary. Until then turnover from kacha sales is not in the Tally export.
 */
export function finalizeOfflineInvoice(params: {
  role: DeviceRole;
  shop: Shop;
  cart: readonly CartLine[];
  items: readonly StockItemWithLive[];
  parties: readonly PartyWithLive[];
  counterSequence: LocalCounterSequence;
  options: BillingFinalizeOptions;
  now?: string;
}): FinalizeInvoiceResult {
  assertCanWrite(params.role);

  if (params.cart.length === 0) {
    throw new Error('Cannot finalize an empty bill');
  }

  const now = params.now ?? new Date().toISOString();
  const invoiceDate = params.options.invoiceDate ?? getTodayIso();
  const voucherType = params.options.voucherType ?? 'SALES';
  const channel: InvoiceChannel = params.options.channel ?? 'COUNTER_APP';
  const party = params.options.party;
  const clientEventId = makeClientId('evt_counter');

  const pakkaCart = cartPakkaLines(params.cart);
  const kachaCart = cartKachaLines(params.cart);

  const itemsWithNew = addMissingItemsForBill(params.shop.id, params.cart, params.items);
  let stockItems: StockItemWithLive[] = itemsWithNew;
  let updatedParties: PartyWithLive[] = [...params.parties];

  let invoice: FinalizedInvoice | undefined;
  let nextCounterSequence = params.counterSequence;
  let outboxEvent: TallySyncEvent | undefined;

  if (pakkaCart.length > 0) {
    const fy = getIndianFinancialYear(invoiceDate);
    const currentLastSeq =
      params.counterSequence.financialYear === fy ? params.counterSequence.lastSequence : 0;
    const seqInfo = nextInvoiceNumber({
      date: invoiceDate,
      channel,
      lastSequence: currentLastSeq,
    });
    const gstCalc = computeCartTotals(pakkaCart, params.shop, party);
    const invoiceId = makeClientId('inv');
    const tallyGuid = `kiran-inv-${invoiceId}`;

    invoice = {
      id: invoiceId,
      shopId: params.shop.id,
      channel,
      invoiceSeries: seqInfo.invoiceSeries,
      invoiceNumber: seqInfo.invoiceNumber,
      financialYear: seqInfo.financialYear,
      voucherType,
      invoiceDate,
      ...(party ? { partyId: party.id } : {}),
      partyName: party?.name ?? 'Cash Walk-in Customer',
      tallyPartyName: party?.tallyName ?? 'Cash',
      ...(party?.gstin ? { partyGstin: party.gstin } : {}),
      ...(party?.stateCode ? { partyStateCode: party.stateCode } : {}),
      paymentMode: params.options.paymentMode,
      lines: gstCalc.lines,
      gstSummary: gstCalc.gstSummary,
      hsnSummary: gstCalc.hsnSummary,
      totalTaxableValue: gstCalc.totalTaxableValue,
      totalCgst: gstCalc.totalCgst,
      totalSgst: gstCalc.totalSgst,
      totalIgst: gstCalc.totalIgst,
      roundOff: gstCalc.roundOff,
      grandTotal: gstCalc.grandTotal,
      ...(params.options.narration ? { narration: params.options.narration } : {}),
      clientEventId,
      tallyGuid,
      createdAt: now,
    };

    const invoiceDeltas = applyInvoiceStockAndPartyDeltas(invoice, stockItems, updatedParties);
    stockItems = invoiceDeltas.updatedItems;
    updatedParties = invoiceDeltas.updatedParties;

    nextCounterSequence = {
      financialYear: fy,
      lastSequence: seqInfo.sequence,
    };

    outboxEvent = {
      eventId: makeClientId('outbox'),
      shopId: params.shop.id,
      entityType: 'INVOICE',
      entityId: invoice.id,
      tallyGuid,
      status: 'PENDING',
      payload: {
        invoiceNumber: invoice.invoiceNumber,
        grandTotal: invoice.grandTotal,
        partyName: invoice.partyName,
      },
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  let kachaSlip: KachaSlip | undefined;
  if (kachaCart.length > 0) {
    kachaSlip = {
      id: makeClientId('kacha'),
      clientEventId,
      date: invoiceDate,
      lines: cartLinesToInvoiceInputs(kachaCart),
      total: cartKachaTotal(kachaCart),
      ...(party ? { partyId: party.id, partyName: party.name } : {}),
      paymentMode: params.options.paymentMode,
      createdAt: now,
    };
    const kachaDeltas = applyKachaSlipDeltas(kachaSlip, stockItems, updatedParties, voucherType);
    stockItems = kachaDeltas.updatedItems;
    updatedParties = kachaDeltas.updatedParties;
  }

  // Skipping stock deduction means a kacha draft already took its stock (see saveCartAsKachaSlipLocally).
  const updatedItems = params.options.skipStockDeduction ? itemsWithNew : stockItems;

  const pendingSync: PendingSyncInvoice = {
    clientEventId,
    ...(invoice ? { invoice } : {}),
    ...(kachaSlip ? { kachaSlip } : {}),
    queuedAt: now,
    attempts: 0,
    ...(params.options.draftId ? { draftId: params.options.draftId } : {}),
    ...(params.options.voiceLogIds?.length ? { voiceLogIds: [...params.options.voiceLogIds] } : {}),
  };

  return {
    ...(invoice ? { invoice } : {}),
    ...(kachaSlip ? { kachaSlip } : {}),
    nextCounterSequence,
    updatedItems,
    updatedParties,
    pendingSync,
    ...(outboxEvent ? { outboxEvent } : {}),
  };
}
