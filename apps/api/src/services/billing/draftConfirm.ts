import {
  AppError,
  type ConfirmDraftOptions,
  type ConfirmDraftResult,
  type DraftBillRecord,
  type JobRecord,
} from '../../types.js';
import { type ConfirmedDraftLine } from '../lineCorrections.js';
import { type BillingDeps, ensureShop } from './common.js';
import { recordKachaSlipInTx } from './counterSync.js';
import { draftVerificationChecks } from './draftChecks.js';
import { type DraftStoredLine, resolveDraftGst, stripDraftGstFields } from './draftGst.js';
import { enrichLines, finalizeInvoiceInTx } from './invoices.js';
import { kachaLedgerEventId, outboxStatusForShop } from './outboxStatus.js';
import { enqueueBillFollowUps, enqueueDraftCorrections, enqueueVoiceLabel } from './jobs.js';
import { type VoiceLogFinalLine } from '@kirana/knowledge';
import { round2 } from '@kirana/shared';

export async function confirmDraft(
  deps: BillingDeps,
  shopId: string,
  draftId: string,
  options: ConfirmDraftOptions = {},
): Promise<ConfirmDraftResult> {
  // Set inside the transaction when this confirm writes the bill; used after it commits.
  let followUps: JobRecord[] = [];
  let confirmedForLog:
    | { lines: ConfirmedDraftLine[]; labelLines: VoiceLogFinalLine[] }
    | undefined;
  const result = await deps.repo.withShopTransaction(shopId, async (tx) => {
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
    const gstLines = await resolveDraftGst(tx, shopId, draft.lines, deps.adminStore);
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
    const { itemMap } = await enrichLines(deps, tx, shopId, draft.lines);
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
        ? await finalizeInvoiceInTx(deps, tx, {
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
        ? await recordKachaSlipInTx(deps, tx, {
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
    // Queued in the confirm's transaction: a refused or rolled-back confirm leaves no job.
    followUps = invoice ? await enqueueBillFollowUps(tx, shopId, invoice) : [];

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

    // Voice/photo drafts: label the voice-log record and log the owner's corrections, as jobs.
    if (draft.mediaRef) {
      const meta = { invoiceId: invoice?.id ?? '', invoiceNumber: invoice?.invoiceNumber ?? '' };
      if (deps.voiceLog) {
        followUps.push(await enqueueVoiceLabel(tx, shopId, {
          ...meta, voiceLogIds: [draft.mediaRef], finalLines: confirmedForLog.labelLines, draftId: draft.id,
        }));
      }
      if (deps.correctionLog) {
        followUps.push(await enqueueDraftCorrections(tx, shopId, {
          draftId: draft.id, ...meta, confirmed: { lines: confirmedForLog.lines },
        }));
      }
    }

    return {
      ...(invoice ? { invoice } : {}),
      ...(kachaSlipId ? { kachaSlipId } : {}),
      draft: finalizedDraft,
      alreadyFinalized: false,
    };
  });

  if (!result.alreadyFinalized) {
    await deps.jobs.afterCommit(followUps);
  }
  return result;
}
