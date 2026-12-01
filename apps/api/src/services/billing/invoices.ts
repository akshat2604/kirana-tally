import { type KiranStoreOperations } from '../../db/repository.js';
import { AppError, type InvoiceListFilter, type ShopRecord } from '../../types.js';
import { logItemCreatedAtCounter } from '../correctionEvents.js';
import { type BillingDeps, ensureShop, round3 } from './common.js';
import { outboxStatusForShop } from './outboxStatus.js';
import { provisionalStockItem } from './provisionalItem.js';
import { updatePriceIntelligence } from './sideEffects.js';
import {
  type FinalizedInvoice,
  type InvoiceChannel,
  type InvoiceLineInput,
  type InvoiceVoucherType,
  type Party,
  type PaymentMode,
  type StockItem,
  calculateGstInvoice,
  formatInvoiceNumber,
  getIndianFinancialYear,
  getInvoiceSeriesForChannel,
  isProvisionalItemId,
  isValidGstInvoiceNumber,
  parseInvoiceNumber,
  round2,
  toBaseUnits,
} from '@kirana/shared';
import { deterministicTallyGuid } from '@kirana/tally-xml';
import { randomUUID } from 'node:crypto';

export async function enrichLines(
  deps: BillingDeps,
  tx: KiranStoreOperations,
  shopId: string,
  rawLines: readonly InvoiceLineInput[],
): Promise<{ enriched: InvoiceLineInput[]; itemMap: Map<string, StockItem> }> {
  const itemMap = new Map<string, StockItem>();
  const enriched: InvoiceLineInput[] = [];

  for (const line of rawLines) {
    let item = itemMap.get(line.itemId);
    if (!item) {
      const fetched = await tx.getStockItem(shopId, line.itemId);
      if (fetched) {
        item = fetched;
        itemMap.set(line.itemId, fetched);
      } else if (isProvisionalItemId(line.itemId)) {
        // A new item heard in a voice order: save it to inventory now that it is being billed.
        // gstPending makes the Tally preflight ask for its GST rate before export.
        const created = await tx.upsertStockItem(await provisionalStockItem(tx, shopId, line));
        await logItemCreatedAtCounter(deps.correctionLog, shopId, created, { heardName: line.itemName });
        item = created;
        itemMap.set(line.itemId, created);
      }
    }

    let conversionFactor = line.conversionFactor;
    let baseUnit = line.baseUnit;
    let baseQty = line.baseQty;

    if (item && (conversionFactor === undefined || baseQty === undefined)) {
      try {
        const conv = toBaseUnits(line.qty, line.unit, item);
        conversionFactor = conversionFactor ?? conv.conversionFactor;
        baseUnit = baseUnit ?? conv.baseUnit;
        baseQty = baseQty ?? conv.baseQty;
      } catch {
        conversionFactor = conversionFactor ?? 1;
        baseUnit = baseUnit ?? item.baseUnit;
        baseQty = baseQty ?? round3(line.qty * conversionFactor);
      }
    } else {
      conversionFactor = conversionFactor ?? 1;
      baseUnit = baseUnit ?? item?.baseUnit ?? line.unit;
      baseQty = baseQty ?? round3(line.qty * conversionFactor);
    }

    enriched.push({
      ...line,
      // A catalog item's own Tally name always wins: the phone may send the cleaned display name.
      tallyItemName: item?.tallyName ?? line.tallyItemName ?? line.itemName,
      ...(line.hsnCode ?? item?.hsnCode
        ? { hsnCode: line.hsnCode ?? item?.hsnCode }
        : {}),
      conversionFactor,
      baseUnit,
      baseQty,
    });
  }

  return { enriched, itemMap };
}

export async function finalizeInvoiceInTx(
  deps: BillingDeps,
  tx: KiranStoreOperations,
  params: { shop: ShopRecord; channel: InvoiceChannel; voucherType: InvoiceVoucherType; invoiceDate: string; requestedInvoiceNumber?: string; partyId?: string; partyName?: string; partyGstin?: string; partyStateCode?: string; paymentMode: PaymentMode; creditAmount?: number; lines: readonly InvoiceLineInput[]; narration?: string; enableRoundOff?: boolean; clientEventId: string; skipStockDeduction?: boolean; /** Draft confirm in practice mode (tally send off) holds the Tally row instead of queueing it. */ outboxStatus?: 'PENDING' | 'HELD_PRACTICE'; },
): Promise<FinalizedInvoice> {
  if (params.lines.length === 0) {
    throw new AppError(400, 'EMPTY_LINES', 'Invoice must contain at least one line item');
  }

  const now = new Date().toISOString();
  let party: Party | null = null;
  if (params.partyId) {
    party = await tx.getParty(params.shop.id, params.partyId);
    if (!party) {
      throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${params.partyId}" not found`);
    }
  }

  const resolvedPartyName =
    party?.name ??
    params.partyName?.trim() ??
    (params.paymentMode === 'CASH' ? 'Cash' : 'Walk-in Customer');
  const resolvedTallyPartyName =
    party?.tallyName ??
    (params.paymentMode === 'CASH' && !party
      ? 'Cash'
      : params.paymentMode === 'UPI' && !party
        ? 'Bank Account'
        : resolvedPartyName);
  const resolvedPartyGstin = params.partyGstin ?? party?.gstin;
  const resolvedPartyStateCode = params.partyStateCode ?? party?.stateCode;

  const { enriched, itemMap } = await enrichLines(deps, tx, params.shop.id, params.lines);

  const calc = calculateGstInvoice(enriched, {
    gstMode: params.shop.gstMode,
    shopStateCode: params.shop.stateCode,
    ...(resolvedPartyStateCode ? { partyStateCode: resolvedPartyStateCode } : {}),
    ...(resolvedPartyGstin ? { partyGstin: resolvedPartyGstin } : {}),
    enableRoundOff: params.enableRoundOff ?? true,
  });

  const financialYear = getIndianFinancialYear(params.invoiceDate);
  const invoiceSeries = getInvoiceSeriesForChannel(params.channel);

  let invoiceNumber: string;
  const reqNo = params.requestedInvoiceNumber?.trim();
  const parsedReq = reqNo ? parseInvoiceNumber(reqNo) : null;

  if (
    reqNo &&
    isValidGstInvoiceNumber(reqNo) &&
    parsedReq &&
    parsedReq.series === invoiceSeries &&
    parsedReq.financialYear === financialYear &&
    !(await tx.getInvoiceByNumber(params.shop.id, reqNo))
  ) {
    invoiceNumber = reqNo;
    await tx.ensureSequenceAtLeast(
      params.shop.id,
      financialYear,
      invoiceSeries,
      parsedReq.sequence,
    );
  } else {
    const seq = await tx.allocateSequence(params.shop.id, financialYear, invoiceSeries);
    invoiceNumber = formatInvoiceNumber({
      financialYear,
      series: invoiceSeries,
      sequence: seq,
    });
  }

  const tallyGuid = deterministicTallyGuid(
    `invoice:${params.shop.id}:${params.clientEventId}`,
  );

  const invoice: FinalizedInvoice = {
    id: `inv_${randomUUID()}`,
    shopId: params.shop.id,
    channel: params.channel,
    invoiceSeries,
    invoiceNumber,
    financialYear,
    voucherType: params.voucherType,
    invoiceDate: params.invoiceDate,
    ...(party ? { partyId: party.id } : {}),
    partyName: resolvedPartyName,
    tallyPartyName: resolvedTallyPartyName,
    ...(resolvedPartyGstin ? { partyGstin: resolvedPartyGstin } : {}),
    ...(resolvedPartyStateCode ? { partyStateCode: resolvedPartyStateCode } : {}),
    paymentMode: params.paymentMode,
    lines: calc.lines,
    gstSummary: calc.gstSummary,
    hsnSummary: calc.hsnSummary,
    totalTaxableValue: calc.totalTaxableValue,
    totalCgst: calc.totalCgst,
    totalSgst: calc.totalSgst,
    totalIgst: calc.totalIgst,
    roundOff: calc.roundOff,
    grandTotal: calc.grandTotal,
    ...(params.narration ? { narration: params.narration } : {}),
    clientEventId: params.clientEventId,
    tallyGuid,
    createdAt: now,
  };

  await tx.insertInvoice(invoice);

  // Append stock ledger entries strictly in canonical BASE UNITS (unless already deducted on Kacha Slip)
  for (const line of invoice.lines) {
    const catalogItem = itemMap.get(line.itemId);
    const cf = line.conversionFactor ?? 1;
    const baseQty = line.baseQty ?? round3(line.qty * cf);
    const baseUnit = line.baseUnit ?? catalogItem?.baseUnit ?? line.unit;
    const qtyDelta = params.voucherType === 'SALES' ? -baseQty : baseQty;

    if (!params.skipStockDeduction) {
      await tx.appendStockLedgerEntry({
        id: `sle_${randomUUID()}`,
        shopId: params.shop.id,
        itemId: line.itemId,
        channel: params.channel,
        sourceType: params.voucherType,
        sourceId: invoice.id,
        qtyDelta: round3(qtyDelta),
        unit: baseUnit,
        rate: line.rate,
        clientEventId: params.clientEventId,
        createdAt: now,
      });
    }

    if (params.voucherType === 'SALES' && catalogItem) {
      await updatePriceIntelligence(tx, catalogItem, line, now);
    } else if (params.voucherType === 'PURCHASE' && catalogItem) {
      const shouldLearnHsn = Boolean(line.hsnCode && line.hsnCode !== catalogItem.hsnCode);
      const shouldClearPending = Boolean(catalogItem.gstPending);
      const shouldUpdateGst = shouldClearPending && line.gstSlab !== catalogItem.gstSlab;

      if (shouldLearnHsn || shouldClearPending || shouldUpdateGst) {
        const learnedItem: StockItem = {
          ...catalogItem,
          ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
          ...(shouldClearPending ? { gstSlab: line.gstSlab, gstPending: false } : {}),
        };
        await tx.upsertStockItem(learnedItem);
        itemMap.set(catalogItem.id, learnedItem);
      }
    }
  }

  // Append party ledger entry for Credit/Udhaar (or credit portion of Mixed)
  if (party) {
    let udhaarAmount = 0;
    if (params.paymentMode === 'CREDIT') {
      udhaarAmount = invoice.grandTotal;
    } else if (
      params.paymentMode === 'MIXED' &&
      params.creditAmount !== undefined &&
      params.creditAmount > 0
    ) {
      udhaarAmount = round2(params.creditAmount);
    }

    if (udhaarAmount > 0) {
      const amountDelta =
        params.voucherType === 'SALES' ? round2(udhaarAmount) : round2(-udhaarAmount);
      await tx.appendPartyLedgerEntry({
        id: `ple_${randomUUID()}`,
        shopId: params.shop.id,
        partyId: party.id,
        channel: params.channel,
        sourceType: params.voucherType,
        sourceId: invoice.id,
        amountDelta,
        clientEventId: params.clientEventId,
        createdAt: now,
      });
    }
  }

  // Enqueue durable Tally sync outbox event
  await tx.enqueueTallySyncEvent({
    eventId: `tse_${randomUUID()}`,
    shopId: params.shop.id,
    entityType: 'INVOICE',
    entityId: invoice.id,
    tallyGuid: invoice.tallyGuid,
    status: params.outboxStatus ?? outboxStatusForShop(params.shop),
    payload: {
      invoiceNumber: invoice.invoiceNumber,
      voucherType: invoice.voucherType,
      invoiceDate: invoice.invoiceDate,
      channel: invoice.channel,
      paymentMode: invoice.paymentMode,
      grandTotal: invoice.grandTotal,
    },
    attemptCount: 0,
    createdAt: now,
    updatedAt: now,
  });

  return invoice;
}

export async function listInvoices(
  deps: BillingDeps,
  shopId: string,
  filter?: InvoiceListFilter,
): Promise<FinalizedInvoice[]> {
  await ensureShop(deps.repo, shopId);
  return deps.repo.listInvoices(shopId, filter);
}

export async function getInvoice(
  deps: BillingDeps,
  shopId: string,
  invoiceId: string,
): Promise<FinalizedInvoice | null> {
  await ensureShop(deps.repo, shopId);
  return deps.repo.getInvoice(shopId, invoiceId);
}
