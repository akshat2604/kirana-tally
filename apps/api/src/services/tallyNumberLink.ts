/**
 * Links Tally voucher numbers to Kiran invoices. A Kiran invoice is pushed to Tally with a
 * deterministic GUID (its outbox row's `tallyGuid`); when a Tally pull shows a voucher with that
 * GUID, the voucher number Tally assigned is stored on the invoice.
 */
import type { ParsedTallyVoucher } from '@kirana/tally-xml';
import type { KiranRepository } from '../db/repository.js';

export async function linkTallyVoucherNumbers(
  repo: KiranRepository,
  shopId: string,
  vouchers: ParsedTallyVoucher[],
): Promise<{ linked: number }> {
  const outbox = await repo.listTallySyncEvents(shopId, { entityType: 'INVOICE' });
  const invoiceIdByGuid = new Map<string, string>();
  for (const event of outbox) invoiceIdByGuid.set(event.tallyGuid, event.entityId);

  let linked = 0;
  for (const voucher of vouchers) {
    if (!voucher.guid || !voucher.voucherNumber) continue;
    const invoiceId = invoiceIdByGuid.get(voucher.guid);
    if (!invoiceId) continue;
    const invoice = await repo.getInvoice(shopId, invoiceId);
    if (!invoice || invoice.tallyVoucherNumber === voucher.voucherNumber) continue;
    await repo.setInvoiceTallyVoucherNumber(shopId, invoiceId, voucher.voucherNumber);
    linked += 1;
  }
  return { linked };
}
