import { type AdminStore, MemoryAdminStore } from '../db/adminStore.js';
import { type KiranRepository } from '../db/repository.js';
import {
  AppError,
  type BillingService,
  type ConfirmDraftOptions,
  type ConfirmDraftResult,
  type CounterSyncBatchResult,
  type CounterSyncInvoiceInput,
  type CreateDraftInput,
  type CreateReceiptInput,
  type DraftBillRecord,
  type InvoiceListFilter,
  type ReceiptListFilter,
  type UpdateDraftInput,
} from '../types.js';
import { type BillingDeps, ensureShop } from './billing/common.js';
import { recordKachaSlipInTx, syncCounterInvoices } from './billing/counterSync.js';
import { draftVerificationChecks } from './billing/draftChecks.js';
import { type DraftStoredLine, resolveDraftGst, stripDraftGstFields } from './billing/draftGst.js';
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  updateDraft,
} from './billing/drafts.js';
import {
  enrichLines,
  finalizeInvoiceInTx,
  getInvoice,
  listInvoices,
} from './billing/invoices.js';
import { kachaLedgerEventId, outboxStatusForShop } from './billing/outboxStatus.js';
import { labelAndLogDraftSafely, recordPricesSafely } from './billing/sideEffects.js';
import { type CorrectionLogStore } from './correctionLog.js';
import { type ConfirmedDraftLine } from './lineCorrections.js';
import { resolvePhoneParty } from './phoneParty.js';
import { type VoiceLogFinalLine, type VoiceLogStore } from '@kirana/knowledge';
import {
  type DraftBillStatus,
  type FinalizedInvoice,
  type InvoiceChannel,
  type Party,
  type ReceiptVoucher,
  getIndianFinancialYear,
  round2,
} from '@kirana/shared';
import { deterministicTallyGuid } from '@kirana/tally-xml';
import { randomUUID } from 'node:crypto';

export { draftVerificationChecks } from './billing/draftChecks.js';
export { approveDraftLineGst, draftWithGst, resolveDraftGst, resolveDraftLineGst } from './billing/draftGst.js';
export type { DraftGstSource, DraftLineWithGst, DraftStoredLine } from './billing/draftGst.js';
export { DRAFT_REF_COUNTER_SERIES, DRAFT_REF_COUNTER_YEAR, formatDraftShortRef } from './billing/draftRefs.js';
export { kachaLedgerEventId, outboxStatusForShop } from './billing/outboxStatus.js';

export class BillingServiceImpl implements BillingService {
  private readonly deps: BillingDeps;
  constructor(
    private readonly repo: KiranRepository,
    private readonly voiceLog?: VoiceLogStore,
    private readonly adminStore: AdminStore = new MemoryAdminStore(),
    private readonly correctionLog?: CorrectionLogStore,
  ) {
    this.deps = {
      repo: this.repo,
      voiceLog: this.voiceLog,
      adminStore: this.adminStore,
      correctionLog: this.correctionLog,
    };
  }





  // -------------------------------------------------------------------------
  // Counter Offline Batch Sync (Idempotent on clientEventId)
  // -------------------------------------------------------------------------

  async syncCounterInvoices(
    shopId: string,
    invoicesInput: CounterSyncInvoiceInput[],
  ): Promise<CounterSyncBatchResult> {
    return syncCounterInvoices(this.deps, shopId, invoicesInput);
  }


  // -------------------------------------------------------------------------
  // Draft Bills CRUD & Atomic Finalization
  // -------------------------------------------------------------------------

  async listDrafts(
    shopId: string,
    filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
  ): Promise<DraftBillRecord[]> {
    return listDrafts(this.deps, shopId, filter);
  }

  async getDraft(shopId: string, draftId: string): Promise<DraftBillRecord | null> {
    return getDraft(this.deps, shopId, draftId);
  }

  async createDraft(shopId: string, input: CreateDraftInput): Promise<DraftBillRecord> {
    return createDraft(this.deps, shopId, input);
  }

  async updateDraft(
    shopId: string,
    draftId: string,
    patch: UpdateDraftInput,
  ): Promise<DraftBillRecord> {
    return updateDraft(this.deps, shopId, draftId, patch);
  }

  async deleteDraft(shopId: string, draftId: string): Promise<DraftBillRecord> {
    return deleteDraft(this.deps, shopId, draftId);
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
      const shop = await ensureShop(tx, shopId);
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
      const { itemMap } = await enrichLines(this.deps, tx, shopId, draft.lines);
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
          ? await finalizeInvoiceInTx(this.deps, tx, {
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
          ? await recordKachaSlipInTx(this.deps, tx, {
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
      await recordPricesSafely(this.deps, shopId, result.invoice);
    }
    if (!result.alreadyFinalized && confirmedForLog) {
      await labelAndLogDraftSafely(this.deps, shopId, result.draft, result.invoice?.id, result.invoice?.invoiceNumber, confirmedForLog);
    }
    return result;
  }


  // -------------------------------------------------------------------------
  // Invoices & Receipts
  // -------------------------------------------------------------------------

  async listInvoices(
    shopId: string,
    filter?: InvoiceListFilter,
  ): Promise<FinalizedInvoice[]> {
    return listInvoices(this.deps, shopId, filter);
  }

  async getInvoice(shopId: string, invoiceId: string): Promise<FinalizedInvoice | null> {
    return getInvoice(this.deps, shopId, invoiceId);
  }

  async listReceipts(
    shopId: string,
    filter?: ReceiptListFilter,
  ): Promise<ReceiptVoucher[]> {
    await ensureShop(this.repo, shopId);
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
      const shop = await ensureShop(tx, shopId);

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
