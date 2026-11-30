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
import { syncCounterInvoices } from './billing/counterSync.js';
import { confirmDraft } from './billing/draftConfirm.js';
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  updateDraft,
} from './billing/drafts.js';
import { getInvoice, listInvoices } from './billing/invoices.js';
import { outboxStatusForShop } from './billing/outboxStatus.js';
import { type CorrectionLogStore } from './correctionLog.js';
import { resolvePhoneParty } from './phoneParty.js';
import { type VoiceLogStore } from '@kirana/knowledge';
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
    return confirmDraft(this.deps, shopId, draftId, options);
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
