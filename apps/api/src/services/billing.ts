import { randomUUID } from 'node:crypto';
import {
  GstSlabSchema,
  buildStockItemFromLine,
  canonicalPriceKey,
  calculateGstInvoice,
  formatInvoiceNumber,
  getIndianFinancialYear,
  getInvoiceSeriesForChannel,
  isProvisionalItemId,
  linesNeedingVerification,
  suggestKiranaHsnGst,
  isValidGstInvoiceNumber,
  parseInvoiceNumber,
  phoneticSkeleton,
  round2,
  toBaseUnits,
  type DraftBillStatus,
  type FinalizedInvoice,
  type GlobalPriceBenchmark,
  type InvoiceChannel,
  type InvoiceLineInput,
  type InvoiceLineItem,
  type InvoiceVoucherType,
  type Party,
  type PaymentMode,
  type ReceiptVoucher,
  type StockItem,
} from '@kirana/shared';
import { deterministicTallyGuid } from '@kirana/tally-xml';
import { labelFromFinalBill, type VoiceLogFinalLine, type VoiceLogStore } from '@kirana/knowledge';
import { recordCorrection, type CorrectionLogStore } from './correctionLog.js';
import { diffConfirmedLines, type ConfirmedDraftLine } from './lineCorrections.js';
import type { KiranRepository, KiranStoreOperations } from '../db/repository.js';
import { MemoryAdminStore, type AdminStore } from '../db/adminStore.js';
import { recordInvoicePrices, recordKachaPrices, refreshGlobalBenchmarks } from './priceStats.js';
import { readUsualGst, type UsualGstReading } from './knowledge.js';
import { resolvePhoneParty } from './phoneParty.js';
import { logItemCreatedAtCounter } from './correctionEvents.js';

/**
 * Stock item for a new item heard in a bill. Its GST comes from the global knowledge base when that
 * knows the item with at least MEDIUM confidence (GST is then not pending); otherwise the line's
 * own slab is kept and GST stays pending for the Tally preflight.
 */
async function provisionalStockItem(
  tx: KiranStoreOperations,
  shopId: string,
  line: InvoiceLineInput,
): Promise<StockItem> {
  const item = buildStockItemFromLine(shopId, line);
  const [global] = await tx.listGlobalKnowledge([canonicalPriceKey(line.itemName, line.baseUnit ?? line.unit)]);
  const slab = GstSlabSchema.safeParse(global?.usualGstSlab);
  if (global && slab.success && global.confidence !== 'LOW') {
    return { ...item, gstSlab: slab.data, gstPending: false };
  }
  return item;
}
import {
  AppError,
  type BillingService,
  type ConfirmDraftOptions,
  type ConfirmDraftResult,
  type CounterSyncBatchResult,
  type CounterSyncInvoiceInput,
  type CounterSyncItemResult,
  type CreateDraftInput,
  type CreateReceiptInput,
  type DraftBillRecord,
  type InvoiceListFilter,
  type ReceiptListFilter,
  type ShopRecord,
  type UpdateDraftInput,
} from '../types.js';

/** Counter key for draft short references ("D-<n>"); not a real financial year, so it cannot clash with invoice counters. */
export const DRAFT_REF_COUNTER_YEAR = 'DRAFT';
export const DRAFT_REF_COUNTER_SERIES = 'D';

export function formatDraftShortRef(shortRef: number | undefined): string | undefined {
  return shortRef === undefined ? undefined : `D-${shortRef}`;
}

function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/** Human-readable list of what still needs a person's check on a draft (empty = ready). */
export function draftVerificationChecks(
  draft: Pick<DraftBillRecord, 'lines' | 'clarificationMeta' | 'partyId'>,
): string[] {
  const checks: string[] = [];
  const meta = draft.clarificationMeta;
  const unclear = meta?.lineClarifications?.length ?? 0;
  if (unclear > 0) checks.push(`${unclear} unclear item${unclear === 1 ? '' : 's'} to pick`);
  if (meta?.rawPartyText && !draft.partyId) checks.push(`customer "${meta.rawPartyText}" to confirm`);
  for (const issue of linesNeedingVerification(draft.lines)) {
    checks.push(
      issue.reason === 'NEW_ITEM' ? `${issue.itemName} (new item)` : `${issue.itemName} (no price)`,
    );
  }
  for (const line of draft.lines as DraftStoredLine[]) {
    const gst = line as Partial<DraftLineWithGst>;
    if (gst.gstSource && gst.gstSource !== 'ITEM' && gst.gstApproved !== true) {
      checks.push(`GST not approved: ${line.itemName}`);
    }
  }
  return checks;
}

/** GST source of a draft line: ITEM = catalog item with its own GST (approved on read). */
export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';

/** A draft line as stored. `gstApproved` is set by the owner's approve-GST action. */
export type DraftStoredLine = InvoiceLineInput & { gstApproved?: boolean };

/** A draft line as returned by the drafts routes (GST source and approval computed on read). */
export type DraftLineWithGst = InvoiceLineInput & {
  gstSource: DraftGstSource;
  gstApproved: boolean;
};

type GstReadOps = Pick<KiranStoreOperations, 'listStockItems' | 'listShopKnowledge' | 'listGlobalKnowledge'>;

/** Pure: GST source and approval for one line, given its catalog item (if any) and usual GST. */
export function resolveDraftLineGst(
  line: DraftStoredLine,
  stock: StockItem | undefined,
  usual: UsualGstReading | null,
): DraftLineWithGst {
  if (stock && !stock.gstPending) {
    return { ...line, gstSource: 'ITEM', gstApproved: true };
  }
  const approved = line.gstApproved === true;
  const suggested = usual ? usual.slab : suggestKiranaHsnGst(line.itemName)?.gstSlab;
  const gstSource: DraftGstSource = usual ? 'KNOWLEDGE' : suggested !== undefined ? 'SUGGESTED' : 'UNKNOWN';
  const gstSlab = approved || suggested === undefined ? line.gstSlab : (suggested as InvoiceLineInput['gstSlab']);
  return { ...line, gstSlab, gstSource, gstApproved: approved };
}

/** Resolves GST source and approval for every line of a draft (read-only). */
export async function resolveDraftGst(
  ops: GstReadOps,
  shopId: string,
  lines: readonly DraftStoredLine[],
  adminStore: AdminStore,
): Promise<DraftLineWithGst[]> {
  const stockById = new Map((await ops.listStockItems(shopId)).map((i) => [i.id, i]));
  const out: DraftLineWithGst[] = [];
  for (const line of lines) {
    const stock = stockById.get(line.itemId);
    if (stock && !stock.gstPending) {
      out.push(resolveDraftLineGst(line, stock, null));
      continue;
    }
    const usual = await readUsualGst(
      ops,
      shopId,
      { itemId: line.itemId, itemName: line.itemName, unit: line.unit },
      adminStore,
    );
    out.push(resolveDraftLineGst(line, stock, usual));
  }
  return out;
}

/** A draft with its lines' GST source and approval filled in, for the drafts routes. */
export async function draftWithGst(
  repo: KiranRepository,
  shopId: string,
  draft: DraftBillRecord,
  adminStore: AdminStore,
): Promise<Omit<DraftBillRecord, 'lines'> & { lines: DraftLineWithGst[] }> {
  return { ...draft, lines: await resolveDraftGst(repo, shopId, draft.lines, adminStore) };
}

/**
 * Owner approves the GST rate of one draft line. Stores the rate on the line and marks it approved;
 * when the line's catalog item still has GST pending, that item takes the same rate and is cleared.
 */
export async function approveDraftLineGst(
  repo: KiranRepository,
  shopId: string,
  draftId: string,
  lineIndex: number,
  gstSlab: InvoiceLineInput['gstSlab'],
): Promise<DraftBillRecord> {
  return repo.withShopTransaction(shopId, async (tx) => {
    const draft = await tx.getDraftForUpdate(shopId, draftId);
    if (!draft) {
      throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft "${draftId}" not found`);
    }
    if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
      throw new AppError(409, 'DRAFT_NOT_EDITABLE', `Draft "${draftId}" is no longer open`);
    }
    const target = draft.lines[lineIndex];
    if (!target) {
      throw new AppError(404, 'DRAFT_LINE_NOT_FOUND', `Draft line ${lineIndex} not found`);
    }
    const stock = await tx.getStockItem(shopId, target.itemId);
    if (stock && stock.gstPending) {
      await tx.upsertStockItem({ ...stock, gstSlab, gstPending: false });
    }
    const lines: DraftStoredLine[] = draft.lines.map((l, i) =>
      i === lineIndex ? { ...l, gstSlab, gstApproved: true } : l,
    );
    return tx.upsertDraft({ ...draft, lines, updatedAt: new Date().toISOString() });
  });
}

/**
 * Edited draft lines arrive without GST bookkeeping (the schema strips it). A line that keeps its
 * item and was already approved stays approved at its approved rate.
 */
function carryGstApprovals(
  existing: readonly DraftStoredLine[],
  incoming: readonly InvoiceLineInput[],
): DraftStoredLine[] {
  return incoming.map((line, i) => {
    const before = existing[i];
    if (before?.gstApproved && before.itemId === line.itemId) {
      return { ...line, gstSlab: before.gstSlab, gstApproved: true };
    }
    return line;
  });
}

/** Strips the GST bookkeeping fields before lines go onto an invoice. */
function stripDraftGstFields(line: DraftStoredLine): InvoiceLineInput {
  const { gstApproved: _approved, ...rest } = line;
  return rest;
}

/**
 * Tally outbox status for a finalized bill or receipt written on the counter path. Practice mode
 * (tallySendEnabled not true) keeps the row but never sends it to TallyPrime.
 */
export function outboxStatusForShop(shop: { tallySendEnabled?: boolean }): 'PENDING' | 'HELD_PRACTICE' {
  return shop.tallySendEnabled === true ? 'PENDING' : 'HELD_PRACTICE';
}

/** Stock/party ledger clientEventId for a kacha part of a counter sync item (distinct from the invoice id). */
export function kachaLedgerEventId(clientEventId: string): string {
  return `kacha:${clientEventId}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export class BillingServiceImpl implements BillingService {
  constructor(
    private readonly repo: KiranRepository,
    private readonly voiceLog?: VoiceLogStore,
    private readonly adminStore: AdminStore = new MemoryAdminStore(),
    private readonly correctionLog?: CorrectionLogStore,
  ) {}

  private async ensureShop(
    tx: KiranStoreOperations,
    shopId: string,
  ): Promise<ShopRecord> {
    const shop = await tx.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    return shop;
  }

  private async enrichLines(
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
          await logItemCreatedAtCounter(this.correctionLog, shopId, created, { heardName: line.itemName });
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
        tallyItemName: line.tallyItemName ?? item?.tallyName ?? line.itemName,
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

  private async updatePriceIntelligence(
    tx: KiranStoreOperations,
    item: StockItem,
    line: InvoiceLineItem,
    now: string,
  ): Promise<void> {
    if (line.lineTotal <= 0 || line.qty <= 0) return;
    const observedUnitPrice = round2(line.lineTotal / line.qty);
    if (observedUnitPrice <= 0) return;

    const canonicalKey = phoneticSkeleton(item.name) || item.name.trim().toLowerCase();
    const existingBench = await tx.findGlobalPriceBenchmark({
      ...(item.barcode && (line.conversionFactor ?? 1) === 1
        ? { barcode: item.barcode }
        : {}),
      canonicalKey,
      unit: line.unit,
    });

    let updatedBenchmark: GlobalPriceBenchmark;
    if (existingBench) {
      const nextSamples = existingBench.sampleCount + 1;
      const nextAvg = round2(
        (existingBench.avgSellingPrice * existingBench.sampleCount + observedUnitPrice) /
          nextSamples,
      );
      updatedBenchmark = {
        ...existingBench,
        avgSellingPrice: nextAvg,
        minPrice: round2(Math.min(existingBench.minPrice, observedUnitPrice)),
        maxPrice: round2(Math.max(existingBench.maxPrice, observedUnitPrice)),
        sampleCount: nextSamples,
        updatedAt: now,
      };
    } else {
      updatedBenchmark = {
        id: `bench_${randomUUID()}`,
        ...(item.barcode && (line.conversionFactor ?? 1) === 1
          ? { barcode: item.barcode }
          : {}),
        canonicalKey,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        unit: line.unit,
        avgSellingPrice: observedUnitPrice,
        minPrice: observedUnitPrice,
        maxPrice: observedUnitPrice,
        shopCount: 1,
        sampleCount: 1,
        updatedAt: now,
      };
    }
    await tx.upsertGlobalPriceBenchmark(updatedBenchmark);

    // Update per-shop rolling priceStats for base-unit sales
    const isBaseUnitSale =
      (line.conversionFactor ?? 1) === 1 &&
      line.unit.trim().toLowerCase() === item.baseUnit.trim().toLowerCase();

    if (isBaseUnitSale) {
      const prevSamples = item.priceStats?.sampleCount ?? 0;
      const prevAvg = item.priceStats?.shopAvgSellingPrice ?? item.sellingPrice;
      const nextSamples = prevSamples + 1;
      const nextShopAvg =
        prevSamples > 0
          ? round2((prevAvg * prevSamples + observedUnitPrice) / nextSamples)
          : observedUnitPrice;

      await tx.upsertStockItem({
        ...item,
        priceStats: {
          shopAvgSellingPrice: nextShopAvg,
          shopLastSellingPrice: observedUnitPrice,
          globalAvgSellingPrice: updatedBenchmark.avgSellingPrice,
          sampleCount: nextSamples,
        },
      });
    }
  }

  private async finalizeInvoiceInTx(
    tx: KiranStoreOperations,
    params: {
      shop: ShopRecord;
      channel: InvoiceChannel;
      voucherType: InvoiceVoucherType;
      invoiceDate: string;
      requestedInvoiceNumber?: string;
      partyId?: string;
      partyName?: string;
      partyGstin?: string;
      partyStateCode?: string;
      paymentMode: PaymentMode;
      creditAmount?: number;
      lines: readonly InvoiceLineInput[];
      narration?: string;
      enableRoundOff?: boolean;
      clientEventId: string;
      skipStockDeduction?: boolean;
      /** Draft confirm in practice mode (tally send off) holds the Tally row instead of queueing it. */
      outboxStatus?: 'PENDING' | 'HELD_PRACTICE';
    },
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

    const { enriched, itemMap } = await this.enrichLines(tx, params.shop.id, params.lines);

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
        await this.updatePriceIntelligence(tx, catalogItem, line, now);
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

  // -------------------------------------------------------------------------
  // Counter Offline Batch Sync (Idempotent on clientEventId)
  // -------------------------------------------------------------------------

  async syncCounterInvoices(
    shopId: string,
    invoicesInput: CounterSyncInvoiceInput[],
  ): Promise<CounterSyncBatchResult> {
    const results: CounterSyncItemResult[] = [];
    let syncedCount = 0;
    let duplicateCount = 0;
    let failedCount = 0;

    for (const input of invoicesInput) {
      const pakkaLines = input.lines ?? [];
      const kachaLines = input.kachaLines ?? [];
      const save = this.repo.withShopTransaction(shopId, async (tx) => {
        const shop = await this.ensureShop(tx, shopId);
        const existing = await tx.getInvoiceByClientEventId(shopId, input.clientEventId);
        if (existing) {
          return {
            clientEventId: input.clientEventId,
            status: 'DUPLICATE' as const,
            invoice: existing,
          };
        }
        if (pakkaLines.length === 0) {
          // All-kacha bill: no invoice row exists, so dedupe on the kacha stock movements.
          if (kachaLines.length === 0) {
            throw new AppError(400, 'EMPTY_LINES', 'Bill must contain at least one line item');
          }
          if (await tx.hasStockLedgerClientEventId(shopId, kachaLedgerEventId(input.clientEventId))) {
            return { clientEventId: input.clientEventId, status: 'DUPLICATE' as const };
          }
        }

        const partyId = input.partyId
          ? await resolvePhoneParty(tx, shop, {
              partyId: input.partyId,
              ...(input.partyName ? { partyName: input.partyName } : {}),
              role: input.voucherType === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER',
              ...(input.partyGstin ? { gstin: input.partyGstin } : {}),
              ...(input.partyStateCode ? { stateCode: input.partyStateCode } : {}),
            }, this.correctionLog)
          : undefined;

        let created: FinalizedInvoice | undefined;
        if (pakkaLines.length > 0) {
          created = await this.finalizeInvoiceInTx(tx, {
            shop,
            channel: 'COUNTER_APP',
            voucherType: input.voucherType ?? 'SALES',
            invoiceDate: input.invoiceDate,
            ...(input.invoiceNumber ? { requestedInvoiceNumber: input.invoiceNumber } : {}),
            ...(partyId ? { partyId } : {}),
            ...(input.partyName ? { partyName: input.partyName } : {}),
            ...(input.partyGstin ? { partyGstin: input.partyGstin } : {}),
            ...(input.partyStateCode ? { partyStateCode: input.partyStateCode } : {}),
            paymentMode: input.paymentMode ?? 'CASH',
            ...(input.creditAmount !== undefined ? { creditAmount: input.creditAmount } : {}),
            lines: pakkaLines,
            ...(input.narration ? { narration: input.narration } : {}),
            ...(input.enableRoundOff !== undefined
              ? { enableRoundOff: input.enableRoundOff }
              : {}),
            clientEventId: input.clientEventId,
          });
        }

        if (kachaLines.length > 0) {
          await this.recordKachaSlipInTx(tx, {
            shop,
            clientEventId: input.clientEventId,
            voucherType: input.voucherType ?? 'SALES',
            invoiceDate: input.invoiceDate,
            ...(partyId ? { partyId } : {}),
            paymentMode: input.paymentMode ?? 'CASH',
            lines: kachaLines,
          });
        }

        return {
          clientEventId: input.clientEventId,
          status: 'CREATED' as const,
          ...(created ? { invoice: created } : {}),
        };
      });

      let outcome: Awaited<typeof save>;
      try {
        outcome = await save;
      } catch (err) {
        // A bill the server refuses (its transaction rolled back) must not hold up the bills after it.
        // Server faults still fail the request so the phone retries the batch.
        if (!(err instanceof AppError) || err.statusCode >= 500) throw err;
        failedCount += 1;
        results.push({
          clientEventId: input.clientEventId,
          status: 'FAILED',
          error: err.code,
          message: err.message,
        });
        continue;
      }

      if (outcome.status === 'CREATED') {
        syncedCount += 1;
        if (outcome.invoice) {
          await this.recordPricesSafely(shopId, outcome.invoice);
          await this.labelVoiceLogsSafely(shopId, input.voiceLogIds, outcome.invoice);
        }
        if (input.kachaLines && input.kachaLines.length > 0 && (input.voucherType ?? 'SALES') === 'SALES') {
          try {
            await recordKachaPrices(this.repo, shopId, {
              clientEventId: input.clientEventId,
              lines: input.kachaLines,
              observedAt: new Date().toISOString(),
            });
          } catch (err) {
            console.error('[price-stats] failed to record kacha prices', input.clientEventId, err);
          }
        }
      } else {
        duplicateCount += 1;
      }
      results.push(outcome);
    }

    return { syncedCount, duplicateCount, failedCount, results };
  }

  /**
   * Kacha lines (sold but not on the GST bill): deduct stock in base units and record udhaar
   * for a CREDIT sale with a party. No invoice number is allocated and NO Tally outbox row is
   * written. Whether kacha sales are exported to Tally (e.g. as a daily cash summary) is an open
   * CA decision (AGENTS.md section 6), so turnover must still be reported some other way.
   * Cash is not a separate ledger in Kiran; it is implicit, as for invoices.
   */
  private async recordKachaSlipInTx(
    tx: KiranStoreOperations,
    params: {
      shop: ShopRecord;
      clientEventId: string;
      voucherType: InvoiceVoucherType;
      invoiceDate: string;
      partyId?: string;
      paymentMode: PaymentMode;
      lines: readonly InvoiceLineInput[];
      /** True when a kacha slip already deducted this stock (draft created with deductStockOnKacha). */
      skipStockDeduction?: boolean;
    },
  ): Promise<string> {
    const now = new Date().toISOString();
    const slipId = `kacha_${randomUUID()}`;
    const ledgerEventId = kachaLedgerEventId(params.clientEventId);
    let party: Party | null = null;
    if (params.partyId) {
      party = await tx.getParty(params.shop.id, params.partyId);
      if (!party) {
        throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${params.partyId}" not found`);
      }
    }

    const { enriched, itemMap } = await this.enrichLines(tx, params.shop.id, params.lines);
    let total = 0;
    for (const line of enriched) {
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
          channel: 'COUNTER_APP',
          sourceType: params.voucherType,
          sourceId: slipId,
          qtyDelta: round3(qtyDelta),
          unit: baseUnit,
          rate: line.rate,
          clientEventId: ledgerEventId,
          createdAt: now,
        });
      }
      total += line.overrideLineTotal ?? round2(line.qty * line.rate);
    }

    if (party && params.paymentMode === 'CREDIT') {
      const amount = round2(total);
      if (amount > 0) {
        await tx.appendPartyLedgerEntry({
          id: `ple_${randomUUID()}`,
          shopId: params.shop.id,
          partyId: party.id,
          channel: 'COUNTER_APP',
          sourceType: params.voucherType,
          sourceId: slipId,
          amountDelta: params.voucherType === 'SALES' ? amount : -amount,
          clientEventId: ledgerEventId,
          createdAt: now,
        });
      }
    }
    return slipId;
  }

  // -------------------------------------------------------------------------
  // Draft Bills CRUD & Atomic Finalization
  // -------------------------------------------------------------------------

  async listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]> {
    await this.ensureShop(this.repo, shopId);
    return this.repo.listDrafts(shopId, filter);
  }

  async getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null> {
    await this.ensureShop(this.repo, shopId);
    return this.repo.getDraft(shopId, draftId);
  }

  async createDraft(shopId: string, input: CreateDraftInput): Promise<DraftBillRecord> {
    return this.repo.withShopTransaction(shopId, async (tx) => {
      await this.ensureShop(tx, shopId);
      const now = new Date().toISOString();
      const draftId = `draft_${randomUUID()}`;
      // Short "D-<n>" reference: a shop-wide running number shared by every channel. Uses the same
      // per-shop counter table as invoice numbers, under a financial-year key no invoice uses.
      const shortRef = await tx.allocateSequence(shopId, DRAFT_REF_COUNTER_YEAR, DRAFT_REF_COUNTER_SERIES);
      const voucherType = input.voucherType ?? 'SALES';
      const shouldDeductKachaStock =
        input.documentKind === 'KACHA_SLIP' &&
        input.deductStockOnKacha === true &&
        input.lines.length > 0;

      let linesToSave = input.lines;
      if (shouldDeductKachaStock) {
        const { enriched, itemMap } = await this.enrichLines(tx, shopId, input.lines);
        linesToSave = enriched;
        for (const line of enriched) {
          const catalogItem = itemMap.get(line.itemId);
          const cf = line.conversionFactor ?? 1;
          const baseQty = line.baseQty ?? round3(line.qty * cf);
          const baseUnit = line.baseUnit ?? catalogItem?.baseUnit ?? line.unit;
          const qtyDelta = voucherType === 'SALES' ? -baseQty : baseQty;

          await tx.appendStockLedgerEntry({
            id: `sle_${randomUUID()}`,
            shopId,
            itemId: line.itemId,
            channel: input.channel,
            sourceType: 'ADJUSTMENT',
            sourceId: draftId,
            qtyDelta: round3(qtyDelta),
            unit: baseUnit,
            rate: line.rate,
            clientEventId: `kacha-stock:${draftId}`,
            createdAt: now,
          });
        }
      }

      const draft: DraftBillRecord = {
        id: draftId,
        shopId,
        channel: input.channel,
        voucherType,
        invoiceDate: input.invoiceDate ?? todayIsoDate(),
        ...(input.partyId ? { partyId: input.partyId } : {}),
        ...(input.partyName ? { partyName: input.partyName } : {}),
        ...(input.partyGstin ? { partyGstin: input.partyGstin } : {}),
        ...(input.partyStateCode ? { partyStateCode: input.partyStateCode } : {}),
        paymentMode: input.paymentMode ?? 'CASH',
        lines: linesToSave,
        ...(input.rawInputText ? { rawInputText: input.rawInputText } : {}),
        ...(input.narration ? { narration: input.narration } : {}),
        status: input.status ?? 'DRAFT',
        ...(input.documentKind ? { documentKind: input.documentKind } : {}),
        ...(input.deductStockOnKacha !== undefined
          ? { deductStockOnKacha: input.deductStockOnKacha }
          : {}),
        ...(shouldDeductKachaStock ? { stockDeductedOnKacha: true } : {}),
        ...(input.kachaBillResult ? { kachaBillResult: input.kachaBillResult } : {}),
        ...(input.clarificationMeta ? { clarificationMeta: input.clarificationMeta } : {}),
        ...(input.sourcePhone ? { sourcePhone: input.sourcePhone } : {}),
        shortRef,
        createdAt: now,
        updatedAt: now,
      };

      return tx.upsertDraft(draft);
    });
  }

  async updateDraft(
    shopId: string,
    draftId: string,
    patch: UpdateDraftInput,
  ): Promise<DraftBillRecord> {
    return this.repo.withShopTransaction(shopId, async (tx) => {
      await this.ensureShop(tx, shopId);
      const existing = await tx.getDraftForUpdate(shopId, draftId);
      if (!existing) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft "${draftId}" not found`);
      }
      if (existing.status === 'FINALIZED') {
        throw new AppError(
          409,
          'DRAFT_ALREADY_FINALIZED',
          'Cannot modify a draft that has already been finalized',
          { invoiceId: existing.finalizedInvoiceId },
        );
      }

      const updated: DraftBillRecord = {
        ...existing,
        ...(patch.voucherType !== undefined ? { voucherType: patch.voucherType } : {}),
        ...(patch.invoiceDate !== undefined ? { invoiceDate: patch.invoiceDate } : {}),
        ...(patch.paymentMode !== undefined ? { paymentMode: patch.paymentMode } : {}),
        ...(patch.walkIn !== undefined ? { walkIn: patch.walkIn } : {}),
        ...(patch.lines !== undefined ? { lines: carryGstApprovals(existing.lines, patch.lines) } : {}),
        ...(patch.rawInputText !== undefined ? { rawInputText: patch.rawInputText } : {}),
        ...(patch.narration !== undefined ? { narration: patch.narration } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.documentKind !== undefined ? { documentKind: patch.documentKind } : {}),
        ...(patch.deductStockOnKacha !== undefined
          ? { deductStockOnKacha: patch.deductStockOnKacha }
          : {}),
        ...(patch.kachaBillResult !== undefined
          ? { kachaBillResult: patch.kachaBillResult }
          : {}),
        ...(patch.clarificationMeta !== undefined
          ? { clarificationMeta: patch.clarificationMeta }
          : {}),
        ...(patch.botMessageIds !== undefined ? { botMessageIds: patch.botMessageIds } : {}),
        updatedAt: new Date().toISOString(),
      };

      if (patch.partyId === null) {
        delete updated.partyId;
      } else if (patch.partyId !== undefined) {
        updated.partyId = patch.partyId;
      }
      if (patch.partyName === null) {
        delete updated.partyName;
      } else if (patch.partyName !== undefined) {
        updated.partyName = patch.partyName;
      }
      if (patch.partyGstin === null) {
        delete updated.partyGstin;
      } else if (patch.partyGstin !== undefined) {
        updated.partyGstin = patch.partyGstin;
      }
      if (patch.partyStateCode === null) {
        delete updated.partyStateCode;
      } else if (patch.partyStateCode !== undefined) {
        updated.partyStateCode = patch.partyStateCode;
      }

      return tx.upsertDraft(updated);
    });
  }

  async deleteDraft(shopId: string, draftId: string): Promise<DraftBillRecord> {
    return this.repo.withShopTransaction(shopId, async (tx) => {
      await this.ensureShop(tx, shopId);
      const existing = await tx.getDraftForUpdate(shopId, draftId);
      if (!existing) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft "${draftId}" not found`);
      }
      if (existing.status === 'FINALIZED') {
        throw new AppError(
          409,
          'DRAFT_ALREADY_FINALIZED',
          'Cannot cancel a draft that has already been finalized',
          { invoiceId: existing.finalizedInvoiceId },
        );
      }

      const now = new Date().toISOString();
      if (existing.stockDeductedOnKacha && existing.lines.length > 0 && existing.status !== 'CANCELLED') {
        const { enriched, itemMap } = await this.enrichLines(tx, shopId, existing.lines);
        for (const line of enriched) {
          const catalogItem = itemMap.get(line.itemId);
          const cf = line.conversionFactor ?? 1;
          const baseQty = line.baseQty ?? round3(line.qty * cf);
          const baseUnit = line.baseUnit ?? catalogItem?.baseUnit ?? line.unit;
          const reverseDelta = existing.voucherType === 'SALES' ? baseQty : -baseQty;

          await tx.appendStockLedgerEntry({
            id: `sle_${randomUUID()}`,
            shopId,
            itemId: line.itemId,
            channel: existing.channel,
            sourceType: 'ADJUSTMENT',
            sourceId: existing.id,
            qtyDelta: round3(reverseDelta),
            unit: baseUnit,
            rate: line.rate,
            clientEventId: `kacha-cancel:${existing.id}`,
            createdAt: now,
          });
        }
      }

      const cancelled: DraftBillRecord = {
        ...existing,
        status: 'CANCELLED',
        ...(existing.stockDeductedOnKacha ? { stockDeductedOnKacha: false } : {}),
        updatedAt: now,
      };
      return tx.upsertDraft(cancelled);
    });
  }

  /**
   * Price database write after a bill is committed. Never fails the billing call:
   * errors are logged and the bill stands.
   */
  private async recordPricesSafely(shopId: string, invoice: FinalizedInvoice): Promise<void> {
    try {
      await recordInvoicePrices(this.repo, { id: shopId }, invoice);
    } catch (err) {
      console.error('[price-stats] failed to record prices for invoice', invoice.id, err);
      return;
    }
    // Cross-shop benchmarks follow the observations. Runs after the bill's transaction has
    // committed (never inside it) and is isolated so a benchmark failure cannot fail the bill.
    try {
      await refreshGlobalBenchmarks(this.repo);
    } catch (err) {
      console.error('[price-stats] failed to refresh global benchmarks after invoice', invoice.id, err);
    }
  }

  /**
   * Labels the voice-log records behind a synced bill with the final lines the owner approved.
   * A record already labeled (by an earlier bill) is left alone. Never fails the billing call.
   */
  private async labelVoiceLogsSafely(
    shopId: string,
    voiceLogIds: string[] | undefined,
    invoice: FinalizedInvoice,
  ): Promise<void> {
    const finalLines = invoice.lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      lineTotal: l.lineTotal,
    }));
    await this.labelVoiceRecordsSafely(shopId, voiceLogIds, finalLines, {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
    });
  }

  /** Writes the final-bill label onto each voice-log record that has none yet. Never throws. */
  private async labelVoiceRecordsSafely(
    shopId: string,
    voiceLogIds: string[] | undefined,
    finalLines: VoiceLogFinalLine[],
    meta: { invoiceId: string; invoiceNumber: string },
  ): Promise<void> {
    if (!this.voiceLog || !voiceLogIds?.length) return;
    for (const id of new Set(voiceLogIds)) {
      try {
        const record = await this.voiceLog.get(shopId, id);
        if (!record || record.label) continue;
        const label = labelFromFinalBill(record, finalLines, meta);
        await this.voiceLog.attachLabel(shopId, id, label);
      } catch (err) {
        console.error('[voice-log] failed to label record', id, 'for invoice', meta.invoiceId, err);
      }
    }
  }

  async confirmDraft(
    shopId: string,
    draftId: string,
    options: ConfirmDraftOptions = {},
  ): Promise<ConfirmDraftResult> {
    // Set inside the transaction when this confirm writes the bill; used after it commits.
    let confirmedForLog:
      | { lines: ConfirmedDraftLine[]; labelLines: VoiceLogFinalLine[] }
      | undefined;
    const result = await this.repo.withShopTransaction(shopId, async (tx) => {
      const shop = await this.ensureShop(tx, shopId);
      const draft = await tx.getDraftForUpdate(shopId, draftId);
      if (!draft) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft "${draftId}" not found`);
      }

      if (draft.status === 'CANCELLED') {
        throw new AppError(
          409,
          'DRAFT_CANCELLED',
          `Draft "${draftId}" has been cancelled`,
        );
      }

      if (draft.status === 'FINALIZED') {
        const existingInvoice = draft.finalizedInvoiceId
          ? await tx.getInvoice(shopId, draft.finalizedInvoiceId)
          : null;

        // Idempotent retry when the exact same clientEventId is replayed
        if (
          options.clientEventId &&
          existingInvoice &&
          existingInvoice.clientEventId === options.clientEventId
        ) {
          return {
            invoice: existingInvoice,
            draft,
            alreadyFinalized: true,
          };
        }

        // An all-kacha draft has no invoice; its retry is recognised by the kacha stock movements.
        if (
          options.clientEventId &&
          !draft.finalizedInvoiceId &&
          (await tx.hasStockLedgerClientEventId(shopId, kachaLedgerEventId(options.clientEventId)))
        ) {
          return { draft, alreadyFinalized: true };
        }

        throw new AppError(
          409,
          'DRAFT_ALREADY_FINALIZED',
          `Draft "${draftId}" was already finalized as invoice ${existingInvoice?.invoiceNumber ?? draft.finalizedInvoiceId ?? ''}`.trim(),
          {
            ...(draft.finalizedInvoiceId
              ? { invoiceId: draft.finalizedInvoiceId }
              : {}),
            ...(existingInvoice ? { invoice: existingInvoice } : {}),
          },
        );
      }

      if (draft.lines.length === 0) {
        throw new AppError(
          400,
          'DRAFT_NOT_GST_READY',
          'Draft has no resolved line items ready for GST invoice finalization',
        );
      }

      // Every line must be verified before a bill is made: unanswered questions would silently
      // drop items, new items need a person to accept them, and ₹0 lines are never billed.
      const gstLines = await resolveDraftGst(tx, shopId, draft.lines, this.adminStore);
      const checks = draftVerificationChecks({ ...draft, lines: gstLines });
      if (checks.length > 0) {
        throw new AppError(
          409,
          'DRAFT_NEEDS_VERIFICATION',
          `Check before billing: ${checks.join('; ')}`,
          { checks },
        );
      }

      const channel = options.channel ?? draft.channel;
      const clientEventId = options.clientEventId ?? `draft-confirm:${draft.id}`;

      // Kacha lines (not on the GST bill) become a kacha slip; pakka lines become the invoice.
      // Verification above already covered every line, kacha included.
      const { itemMap } = await this.enrichLines(tx, shopId, draft.lines);
      const isKachaLine = (line: DraftStoredLine): boolean => {
        if (line.onPakkaBill === false) return true;
        return line.onPakkaBill === undefined && itemMap.get(line.itemId)?.onPakkaBillByDefault === false;
      };
      const pakkaLines = draft.lines.filter((line) => !isKachaLine(line)).map(stripDraftGstFields);
      const kachaLines = draft.lines.filter(isKachaLine).map(stripDraftGstFields);
      const skipStockDeduction = Boolean(draft.stockDeductedOnKacha);
      const invoiceDate = options.invoiceDate ?? draft.invoiceDate;
      const paymentMode = options.paymentMode ?? draft.paymentMode;
      const partyId = options.partyId ?? draft.partyId;

      const invoice =
        pakkaLines.length > 0
          ? await this.finalizeInvoiceInTx(tx, {
              shop,
              channel,
              voucherType: draft.voucherType,
              invoiceDate,
              ...(partyId ? { partyId } : {}),
              ...(options.partyName ?? draft.partyName
                ? { partyName: options.partyName ?? draft.partyName }
                : {}),
              ...(draft.partyGstin ? { partyGstin: draft.partyGstin } : {}),
              ...(draft.partyStateCode ? { partyStateCode: draft.partyStateCode } : {}),
              paymentMode,
              lines: pakkaLines,
              ...(options.narration ?? draft.narration
                ? { narration: options.narration ?? draft.narration }
                : {}),
              ...(options.enableRoundOff !== undefined
                ? { enableRoundOff: options.enableRoundOff }
                : {}),
              clientEventId,
              skipStockDeduction,
              // Practice mode (tally send off) keeps the Tally row but never sends it to TallyPrime.
              outboxStatus: outboxStatusForShop(shop),
            })
          : undefined;

      const kachaSlipId =
        kachaLines.length > 0
          ? await this.recordKachaSlipInTx(tx, {
              shop,
              clientEventId,
              voucherType: draft.voucherType,
              invoiceDate,
              ...(partyId ? { partyId } : {}),
              paymentMode,
              lines: kachaLines,
              skipStockDeduction,
            })
          : undefined;

      const finalizedDraft: DraftBillRecord = {
        ...draft,
        status: 'FINALIZED',
        ...(invoice ? { finalizedInvoiceId: invoice.id } : {}),
        updatedAt: new Date().toISOString(),
      };
      await tx.upsertDraft(finalizedDraft);

      // Every confirmed line (pakka and kacha) is the owner's final reading of the bill.
      confirmedForLog = {
        lines: gstLines.map((l) => ({
          itemId: l.itemId,
          qty: l.qty,
          unit: l.unit,
          rate: l.rate,
          gstSlab: l.gstSlab,
          onPakkaBill: !isKachaLine(l),
        })),
        labelLines: gstLines.map((l) => ({
          itemId: l.itemId,
          itemName: l.itemName,
          qty: l.qty,
          unit: l.unit,
          rate: l.rate,
          lineTotal: l.overrideLineTotal ?? round2(l.qty * l.rate),
        })),
      };

      return {
        ...(invoice ? { invoice } : {}),
        ...(kachaSlipId ? { kachaSlipId } : {}),
        draft: finalizedDraft,
        alreadyFinalized: false,
      };
    });

    if (!result.alreadyFinalized && result.invoice) {
      await this.recordPricesSafely(shopId, result.invoice);
    }
    if (!result.alreadyFinalized && confirmedForLog) {
      await this.labelAndLogDraftSafely(shopId, result.draft, result.invoice?.id, result.invoice?.invoiceNumber, confirmedForLog);
    }
    return result;
  }

  /**
   * Confirm of a draft made from a voice or photo: labels its voice-log record with the final
   * lines, and logs each line the owner corrected against the parser's first proposal.
   * Never fails the confirm.
   */
  private async labelAndLogDraftSafely(
    shopId: string,
    draft: DraftBillRecord,
    invoiceId: string | undefined,
    invoiceNumber: string | undefined,
    confirmed: { lines: ConfirmedDraftLine[]; labelLines: VoiceLogFinalLine[] },
  ): Promise<void> {
    if (!draft.mediaRef) return;
    await this.labelVoiceRecordsSafely(shopId, [draft.mediaRef], confirmed.labelLines, {
      invoiceId: invoiceId ?? '',
      invoiceNumber: invoiceNumber ?? '',
    });
    try {
      const diff = diffConfirmedLines(draft.aiLines, confirmed.lines);
      const context = { draftId: draft.id, mediaRef: draft.mediaRef, invoiceId: invoiceId ?? null };
      for (const c of diff.corrected) {
        await recordCorrection({ correctionLog: this.correctionLog }, {
          shopId,
          kind: 'LINE_CORRECTED',
          entity: { type: 'draft_line', id: `${draft.id}:${c.lineIndex}` },
          before: c.before,
          after: c.after,
          context,
        });
      }
      for (const t of diff.pakkaToggled) {
        await recordCorrection({ correctionLog: this.correctionLog }, {
          shopId,
          kind: 'LINE_PAKKA_TOGGLED',
          entity: { type: 'draft_line', id: `${draft.id}:${t.lineIndex}` },
          before: t.before,
          after: t.after,
          context,
        });
      }
    } catch (err) {
      console.error('[correction-log] failed to log corrections for draft', draft.id, err);
    }
  }

  // -------------------------------------------------------------------------
  // Invoices & Receipts
  // -------------------------------------------------------------------------

  async listInvoices(
    shopId: string,
    filter?: InvoiceListFilter,
  ): Promise<FinalizedInvoice[]> {
    await this.ensureShop(this.repo, shopId);
    return this.repo.listInvoices(shopId, filter);
  }

  async getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null> {
    await this.ensureShop(this.repo, shopId);
    return this.repo.getInvoice(shopId, invoiceId);
  }

  async listReceipts(
    shopId: string,
    filter?: ReceiptListFilter,
  ): Promise<ReceiptVoucher[]> {
    await this.ensureShop(this.repo, shopId);
    return this.repo.listReceipts(shopId, filter);
  }

  async createReceipt(
    shopId: string,
    input: CreateReceiptInput,
  ): Promise<{ receipt: ReceiptVoucher; duplicate: boolean }> {
    const clientEventId = input.clientEventId?.trim() || `rcpt_${randomUUID()}`;
    const amount = round2(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Receipt/payment amount must be positive');
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const shop = await this.ensureShop(tx, shopId);

      const existing = await tx.getReceiptByClientEventId(shopId, clientEventId);
      if (existing) {
        return { receipt: existing, duplicate: true };
      }

      const partyId = await resolvePhoneParty(tx, shop, {
        partyId: input.partyId,
        ...(input.partyName ? { partyName: input.partyName } : {}),
        role: input.voucherType === 'PAYMENT' ? 'SUPPLIER' : 'CUSTOMER',
      }, this.correctionLog);
      const party = await tx.getParty(shopId, partyId);
      if (!party) {
        throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${input.partyId}" not found`);
      }

      const fy = getIndianFinancialYear(input.voucherDate);
      const series = input.voucherType === 'RECEIPT' ? 'R' : 'P';
      const seq = await tx.allocateSequence(shopId, fy, series);
      const voucherNumber = `${fy}/${series}-${String(seq).padStart(4, '0')}`;
      const tallyGuid = deterministicTallyGuid(
        `${input.voucherType.toLowerCase()}:${shopId}:${clientEventId}`,
      );
      const now = new Date().toISOString();

      const receipt: ReceiptVoucher = {
        id: `rcpt_${randomUUID()}`,
        shopId,
        voucherNumber,
        voucherDate: input.voucherDate,
        voucherType: input.voucherType,
        partyId: party.id,
        partyName: party.name,
        tallyPartyName: party.tallyName,
        amount,
        paymentMode: input.paymentMode,
        ...(input.bankLedgerName ? { bankLedgerName: input.bankLedgerName } : {}),
        ...(input.narration ? { narration: input.narration } : {}),
        clientEventId,
        tallyGuid,
      };

      await tx.insertReceipt(receipt);

      // RECEIPT reduces customer receivable (-amount); PAYMENT reduces supplier payable (+amount)
      const amountDelta =
        input.voucherType === 'RECEIPT' ? round2(-amount) : round2(amount);
      await tx.appendPartyLedgerEntry({
        id: `ple_${randomUUID()}`,
        shopId,
        partyId: party.id,
        channel: input.channel ?? 'COUNTER_APP',
        sourceType: input.voucherType,
        sourceId: receipt.id,
        amountDelta,
        clientEventId,
        createdAt: now,
      });

      await tx.enqueueTallySyncEvent({
        eventId: `tse_${randomUUID()}`,
        shopId,
        entityType: input.voucherType,
        entityId: receipt.id,
        tallyGuid: receipt.tallyGuid,
        status: outboxStatusForShop(shop),
        payload: {
          voucherNumber: receipt.voucherNumber,
          voucherDate: receipt.voucherDate,
          voucherType: receipt.voucherType,
          partyName: receipt.partyName,
          amount: receipt.amount,
          paymentMode: receipt.paymentMode,
        },
        attemptCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      return { receipt, duplicate: false };
    });
  }
}
