import { describe, expect, it } from 'vitest';
import { calculateGstInvoice, type FinalizedInvoice, type ShopTallyProfile } from '@kirana/shared';
import type { ShopRecord } from '../src/types.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { TallyService } from '../src/services/tally.js';

const SHOP_ID = 'shop-profile-preflight';

const profile: ShopTallyProfile = {
  salesVoucherTypes: ['Sales Gst All'],
  purchaseVoucherTypes: [],
  salesVoucherTypeForExport: 'Sales Gst All',
  salesLedger: 'Sales GST',
  cgstLedger: 'CGST',
  sgstLedger: 'SGST',
  roundOffLedger: 'Round Off',
  cashLedger: 'Cash',
  genericCreditLedger: 'DEBTORS',
};

function shopRecord(tallyProfile: ShopTallyProfile): ShopRecord {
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
    tallyProfile,
    createdAt: now,
    updatedAt: now,
  };
}

/** A cash bill to another state (IGST), so the profile needs an igstLedger. */
async function seedInterstatePendingInvoice(repo: MemoryRepository): Promise<void> {
  const calc = calculateGstInvoice(
    [
      {
        itemId: 'item-cheeni',
        itemName: 'Loose Cheeni',
        tallyItemName: 'Loose Cheeni',
        hsnCode: '17019990',
        qty: 1,
        unit: 'Kg',
        rate: 100,
        isTaxInclusive: false,
        gstSlab: 5,
      },
    ],
    {
      gstMode: 'REGULAR',
      shopStateCode: '08',
      partyStateCode: '27',
      partyGstin: '27AABCM9876D1Z2',
      enableRoundOff: true,
    },
  );
  const invoice: FinalizedInvoice = {
    id: 'inv-interstate-1',
    shopId: SHOP_ID,
    channel: 'COUNTER_APP',
    invoiceSeries: 'C',
    invoiceNumber: '26-27/C-0009',
    financialYear: '26-27',
    voucherType: 'SALES',
    invoiceDate: '2026-04-15',
    partyName: 'Cash',
    tallyPartyName: 'Cash',
    partyGstin: '27AABCM9876D1Z2',
    partyStateCode: '27',
    paymentMode: 'CASH',
    lines: calc.lines,
    gstSummary: calc.gstSummary,
    hsnSummary: calc.hsnSummary,
    totalTaxableValue: calc.totalTaxableValue,
    totalCgst: calc.totalCgst,
    totalSgst: calc.totalSgst,
    totalIgst: calc.totalIgst,
    roundOff: calc.roundOff,
    grandTotal: calc.grandTotal,
    clientEventId: 'evt-interstate-1',
    tallyGuid: 'guid-interstate-1',
    createdAt: '2026-04-15T10:00:00.000Z',
  };
  await repo.insertInvoice(invoice);
  await repo.enqueueTallySyncEvent({
    eventId: 'sync-interstate-1',
    shopId: SHOP_ID,
    entityType: 'INVOICE',
    entityId: invoice.id,
    tallyGuid: invoice.tallyGuid,
    status: 'PENDING',
    payload: {},
    attemptCount: 0,
    createdAt: invoice.createdAt,
    updatedAt: invoice.createdAt,
  });
}

describe('Tally preflight with a shop profile', () => {
  it('reports ready: false and the missing ledger role when a pending invoice cannot be exported', async () => {
    const repo = new MemoryRepository();
    await repo.createShop(shopRecord(profile));
    await seedInterstatePendingInvoice(repo);

    const preflight = await new TallyService(repo).getPreflight(SHOP_ID);

    expect(preflight.ready).toBe(false);
    expect(preflight.tallyProfileError).toMatchObject({
      code: 'TALLY_PROFILE_MISSING_LEDGER',
      invoiceNumber: '26-27/C-0009',
      ledgerRole: 'igstLedger',
    });
    // The dry run must not mark anything exported.
    expect(preflight.pendingOutboxCount).toBe(1);
  });

  it('reports ready: true once the profile has the missing ledger', async () => {
    const repo = new MemoryRepository();
    await repo.createShop(shopRecord({ ...profile, igstLedger: 'IGST' }));
    await seedInterstatePendingInvoice(repo);

    const preflight = await new TallyService(repo).getPreflight(SHOP_ID);

    expect(preflight.ready).toBe(true);
    expect(preflight.tallyProfileError).toBeUndefined();
  });
});
