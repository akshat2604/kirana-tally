import { AppError, type CreateReceiptInput, type ReceiptListFilter } from '../../types.js';
import { resolvePhoneParty } from '../phoneParty.js';
import { type BillingDeps, ensureShop } from './common.js';
import { outboxStatusForShop } from './outboxStatus.js';
import {
  type Party,
  type ReceiptVoucher,
  getIndianFinancialYear,
  round2,
} from '@kirana/shared';
import { deterministicTallyGuid } from '@kirana/tally-xml';
import { randomUUID } from 'node:crypto';

export async function listReceipts(
  deps: BillingDeps,
  shopId: string,
  filter?: ReceiptListFilter,
): Promise<ReceiptVoucher[]> {
  await ensureShop(deps.repo, shopId);
  return deps.repo.listReceipts(shopId, filter);
}

export async function createReceipt(
  deps: BillingDeps,
  shopId: string,
  input: CreateReceiptInput,
): Promise<{ receipt: ReceiptVoucher; duplicate: boolean }> {
  const clientEventId = input.clientEventId?.trim() || `rcpt_${randomUUID()}`;
  const amount = round2(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Receipt/payment amount must be positive');
  }

  return deps.repo.withShopTransaction(shopId, async (tx) => {
    const shop = await ensureShop(tx, shopId);

    const existing = await tx.getReceiptByClientEventId(shopId, clientEventId);
    if (existing) {
      return { receipt: existing, duplicate: true };
    }

    const partyId = await resolvePhoneParty(tx, shop, {
      partyId: input.partyId,
      ...(input.partyName ? { partyName: input.partyName } : {}),
      role: input.voucherType === 'PAYMENT' ? 'SUPPLIER' : 'CUSTOMER',
    }, deps.correctionLog);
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
