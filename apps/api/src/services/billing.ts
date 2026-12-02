import { type AdminStore, MemoryAdminStore } from '../db/adminStore.js';
import { type KiranRepository } from '../db/repository.js';
import {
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
import { type BillingDeps } from './billing/common.js';
import { syncCounterInvoices } from './billing/counterSync.js';
import { confirmDraft } from './billing/draftConfirm.js';
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  updateDraft,
} from './billing/drafts.js';
import { mergeDrafts } from './billing/draftMerge.js';
import { getInvoice, listInvoices } from './billing/invoices.js';
import { createReceipt, listReceipts } from './billing/receipts.js';
import { JobRuntime } from '../platform/jobs/index.js';
import { registerBillingJobs } from './billing/jobs.js';
import { type CorrectionLogStore } from './correctionLog.js';
import { type VoiceLogStore } from '@kirana/knowledge';
import {
  type DraftBillStatus,
  type FinalizedInvoice,
  type InvoiceChannel,
  type ReceiptVoucher,
} from '@kirana/shared';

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
    jobs?: Pick<JobRuntime, 'afterCommit'>,
  ) {
    // Without a shared runtime (tests, scripts) bill follow-ups run inline right after the commit.
    let runner = jobs;
    if (!runner) {
      const inline = new JobRuntime({
        repo, mode: 'inline', workerId: 'billing-inline', pollMs: 2000, batchSize: 10,
        leaseMs: 300_000, maxAttempts: 5, backoffMs: [30_000], shutdownWaitMs: 1000,
      });
      registerBillingJobs(inline, repo, { benchmarkDelayMs: 0, voiceLog: this.voiceLog, correctionLog: this.correctionLog });
      runner = inline;
    }
    this.deps = {
      repo: this.repo,
      voiceLog: this.voiceLog,
      adminStore: this.adminStore,
      correctionLog: this.correctionLog,
      jobs: runner,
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

  async mergeDrafts(
    shopId: string,
    input: { mergedDraftId: string; draftIds: string[] },
  ): Promise<{ draft: DraftBillRecord; created: boolean }> {
    return mergeDrafts(this.deps, shopId, input);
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
    return listReceipts(this.deps, shopId, filter);
  }

  async createReceipt(
    shopId: string,
    input: CreateReceiptInput,
  ): Promise<{ receipt: ReceiptVoucher; duplicate: boolean }> {
    return createReceipt(this.deps, shopId, input);
  }
}
