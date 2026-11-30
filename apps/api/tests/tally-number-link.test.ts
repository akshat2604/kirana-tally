import { describe, expect, it } from 'vitest';
import type { ParsedTallyVoucher } from '@kirana/tally-xml';
import type { FinalizedInvoice } from '@kirana/shared';
import type { ShopRecord } from '../src/types.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { linkTallyVoucherNumbers } from '../src/services/tallyNumberLink.js';

const SHOP_ID = 'shop-number-link';
const INVOICE_ID = 'inv_number_link_1';

// Synthetic data only.
function shopRecord(): ShopRecord {
  const now = '2026-11-30T00:00:00.000Z';
  return {
    id: SHOP_ID,
    name: 'Test Kirana',
    tallyCompanyName: 'Test Kirana',
    stateCode: '08',
    stateName: 'Rajasthan',
    gstMode: 'REGULAR',
    tallyCashMode: 'INDIVIDUAL',
    phone: '+919800000000',
    authorizedWhatsappPhones: [],
    createdAt: now,
    updatedAt: now,
  } as unknown as ShopRecord;
}

async function repoWithInvoice(tallyGuid: string): Promise<MemoryRepository> {
  const repo = new MemoryRepository();
  await repo.createShop(shopRecord());
  const now = '2026-11-30T00:00:00.000Z';
  await repo.insertInvoice({
    id: INVOICE_ID,
    shopId: SHOP_ID,
    channel: 'COUNTER',
    invoiceSeries: 'C',
    invoiceNumber: '26-27/C-0001',
    financialYear: '26-27',
    voucherType: 'SALES',
    invoiceDate: '2026-11-30',
    lines: [],
    gstSummary: [],
    hsnSummary: [],
    totalTaxableValue: 100,
    totalCgst: 0,
    totalSgst: 0,
    totalIgst: 0,
    roundOff: 0,
    grandTotal: 100,
    clientEventId: 'evt-number-link-1',
    tallyGuid,
    createdAt: now,
  } as unknown as FinalizedInvoice);
  await repo.enqueueTallySyncEvent({
    eventId: 'tse_number_link_1',
    shopId: SHOP_ID,
    entityType: 'INVOICE',
    entityId: INVOICE_ID,
    tallyGuid,
    status: 'SYNCED_LIVE',
    payload: {},
    attemptCount: 1,
    createdAt: now,
    updatedAt: now,
  });
  return repo;
}

function voucher(guid: string, voucherNumber: string): ParsedTallyVoucher {
  return {
    guid,
    voucherType: 'Sales Gst All',
    voucherNumber,
    date: '2026-11-30',
    partyLedgerName: 'Cash',
    isInvoice: true,
    ledgerNames: [],
    lines: [],
  };
}

describe('linkTallyVoucherNumbers', () => {
  it('sets the Tally voucher number on the Kiran invoice whose outbox GUID matches', async () => {
    const repo = await repoWithInvoice('G1');
    const result = await linkTallyVoucherNumbers(repo, SHOP_ID, [voucher('G1', '921')]);
    expect(result.linked).toBe(1);
    expect((await repo.getInvoice(SHOP_ID, INVOICE_ID))?.tallyVoucherNumber).toBe('921');
  });

  it('links nothing when no outbox GUID matches', async () => {
    const repo = await repoWithInvoice('G1');
    const result = await linkTallyVoucherNumbers(repo, SHOP_ID, [voucher('UNKNOWN', '77')]);
    expect(result.linked).toBe(0);
    expect((await repo.getInvoice(SHOP_ID, INVOICE_ID))?.tallyVoucherNumber).toBeUndefined();
  });
});
