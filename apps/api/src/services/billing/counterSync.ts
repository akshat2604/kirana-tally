import { type KiranStoreOperations } from '../../db/repository.js';
import {
  AppError,
  type CounterSyncBatchResult,
  type CounterSyncInvoiceInput,
  type CounterSyncItemResult,
  type ShopRecord,
  type JobRecord,
} from '../../types.js';
import { resolvePhoneParty } from '../phoneParty.js';
import { logBackground } from '../../platform/logging.js';
import { recordKachaPrices } from '../priceStats.js';
import { type BillingDeps, ensureShop, round3 } from './common.js';
import { returnKachaStock } from './drafts.js';
import { enrichLines, finalizeInvoiceInTx } from './invoices.js';
import { kachaLedgerEventId } from './outboxStatus.js';
import { enqueueBillFollowUps } from './jobs.js';
import { labelVoiceLogsSafely } from './sideEffects.js';
import {
  type FinalizedInvoice,
  type InvoiceLineInput,
  type InvoiceVoucherType,
  type Party,
  type PaymentMode,
  round2,
} from '@kirana/shared';
import { randomUUID } from 'node:crypto';

export async function syncCounterInvoices(
  deps: BillingDeps,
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
    let followUps: JobRecord[] = [];
    const save = deps.repo.withShopTransaction(shopId, async (tx) => {
      const shop = await ensureShop(tx, shopId);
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
          }, deps.correctionLog)
        : undefined;

      // A bill made from a draft (approved offline, or loaded into the cart) closes that draft.
      // The bill may differ from the draft, so stock a slip took is given back and the bill takes its own.
      const draft = input.draftId ? await tx.getDraftForUpdate(shopId, input.draftId) : null;
      const openDraft =
        draft && draft.status !== 'FINALIZED' && draft.status !== 'CANCELLED' ? draft : undefined;
      if (openDraft) {
        await returnKachaStock(deps, tx, openDraft, `kacha-billed:${openDraft.id}`, new Date().toISOString());
      }

      let created: FinalizedInvoice | undefined;
      if (pakkaLines.length > 0) {
        created = await finalizeInvoiceInTx(deps, tx, {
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
        await recordKachaSlipInTx(deps, tx, {
          shop,
          clientEventId: input.clientEventId,
          voucherType: input.voucherType ?? 'SALES',
          invoiceDate: input.invoiceDate,
          ...(partyId ? { partyId } : {}),
          paymentMode: input.paymentMode ?? 'CASH',
          lines: kachaLines,
        });
      }

      // Queued in the bill's transaction: a rolled-back bill leaves no job.
      followUps = created ? await enqueueBillFollowUps(tx, shopId, created) : [];

      if (openDraft) {
        await tx.upsertDraft({
          ...openDraft,
          status: 'FINALIZED',
          ...(openDraft.stockDeductedOnKacha ? { stockDeductedOnKacha: false } : {}),
          ...(created ? { finalizedInvoiceId: created.id } : {}),
          updatedAt: new Date().toISOString(),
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
        await deps.jobs.afterCommit(followUps);
        await labelVoiceLogsSafely(deps, shopId, input.voiceLogIds, outcome.invoice);
      }
      if (input.kachaLines && input.kachaLines.length > 0 && (input.voucherType ?? 'SALES') === 'SALES') {
        try {
          await recordKachaPrices(deps.repo, shopId, {
            clientEventId: input.clientEventId,
            lines: input.kachaLines,
            observedAt: new Date().toISOString(),
          });
        } catch (err) {
          logBackground(err, { event: 'record_kacha_prices', shopId, clientEventId: input.clientEventId });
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
export async function recordKachaSlipInTx(
  deps: BillingDeps,
  tx: KiranStoreOperations,
  params: { shop: ShopRecord; clientEventId: string; voucherType: InvoiceVoucherType; invoiceDate: string; partyId?: string; paymentMode: PaymentMode; lines: readonly InvoiceLineInput[]; /** True when a kacha slip already deducted this stock (draft created with deductStockOnKacha). */ skipStockDeduction?: boolean; },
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

  const { enriched, itemMap } = await enrichLines(deps, tx, params.shop.id, params.lines);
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
