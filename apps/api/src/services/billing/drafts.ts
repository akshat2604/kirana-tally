import { type KiranStoreOperations } from '../../db/repository.js';
import {
  AppError,
  type CreateDraftInput,
  type DraftBillRecord,
  type UpdateDraftInput,
} from '../../types.js';
import {
  type BillingDeps,
  ensureShop,
  round3,
  todayIsoDate,
} from './common.js';
import { carryGstApprovals } from './draftGst.js';
import { DRAFT_REF_COUNTER_SERIES, DRAFT_REF_COUNTER_YEAR } from './draftRefs.js';
import { enrichLines } from './invoices.js';
import { type DraftBillStatus, type InvoiceChannel } from '@kirana/shared';
import { randomUUID } from 'node:crypto';

export async function listDrafts(
  deps: BillingDeps,
  shopId: string,
  filter?: { status?: DraftBillStatus; channel?: InvoiceChannel },
): Promise<DraftBillRecord[]> {
  await ensureShop(deps.repo, shopId);
  return deps.repo.listDrafts(shopId, filter);
}

export async function getDraft(
  deps: BillingDeps,
  shopId: string,
  draftId: string,
): Promise<DraftBillRecord | null> {
  await ensureShop(deps.repo, shopId);
  return deps.repo.getDraft(shopId, draftId);
}

/** Shape of `makeClientId('kacha')` on the phone; any other client id is ignored. */
const PHONE_DRAFT_ID_RE = /^kacha_[a-z0-9]+_[a-z0-9]+$/;

export async function createDraft(
  deps: BillingDeps,
  shopId: string,
  input: CreateDraftInput,
): Promise<DraftBillRecord> {
  return deps.repo.withShopTransaction(shopId, async (tx) => {
    await ensureShop(tx, shopId);
    // A phone uploading an offline slip names it, so a repeated upload cannot move stock twice.
    const phoneId = input.id && PHONE_DRAFT_ID_RE.test(input.id) ? input.id : undefined;
    if (phoneId) {
      const existing = await tx.getDraft(shopId, phoneId);
      if (existing) return existing;
    }
    const now = new Date().toISOString();
    const draftId = phoneId ?? `draft_${randomUUID()}`;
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
      const { enriched, itemMap } = await enrichLines(deps, tx, shopId, input.lines);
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

export async function updateDraft(
  deps: BillingDeps,
  shopId: string,
  draftId: string,
  patch: UpdateDraftInput,
): Promise<DraftBillRecord> {
  return deps.repo.withShopTransaction(shopId, async (tx) => {
    await ensureShop(tx, shopId);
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

/** Puts back the stock a kacha slip took (when it is cancelled, or replaced by a counter bill). */
export async function returnKachaStock(
  deps: BillingDeps,
  tx: KiranStoreOperations,
  draft: DraftBillRecord,
  clientEventId: string,
  now: string,
): Promise<void> {
  if (!draft.stockDeductedOnKacha || draft.lines.length === 0) return;
  const { enriched, itemMap } = await enrichLines(deps, tx, draft.shopId, draft.lines);
  for (const line of enriched) {
    const catalogItem = itemMap.get(line.itemId);
    const cf = line.conversionFactor ?? 1;
    const baseQty = line.baseQty ?? round3(line.qty * cf);
    const baseUnit = line.baseUnit ?? catalogItem?.baseUnit ?? line.unit;
    const reverseDelta = draft.voucherType === 'SALES' ? baseQty : -baseQty;

    await tx.appendStockLedgerEntry({
      id: `sle_${randomUUID()}`,
      shopId: draft.shopId,
      itemId: line.itemId,
      channel: draft.channel,
      sourceType: 'ADJUSTMENT',
      sourceId: draft.id,
      qtyDelta: round3(reverseDelta),
      unit: baseUnit,
      rate: line.rate,
      clientEventId,
      createdAt: now,
    });
  }
}

export async function deleteDraft(
  deps: BillingDeps,
  shopId: string,
  draftId: string,
): Promise<DraftBillRecord> {
  return deps.repo.withShopTransaction(shopId, async (tx) => {
    await ensureShop(tx, shopId);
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
    if (existing.status !== 'CANCELLED') {
      await returnKachaStock(deps, tx, existing, `kacha-cancel:${existing.id}`, now);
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
