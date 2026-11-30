import { describe, expect, it } from 'vitest';
import {
  DocumentKindSchema,
  DraftBillSchema,
  FinalizedInvoiceSchema,
  KachaBillReconciledLineSchema,
  MergeRecordSchema,
  PartyLedgerEntrySchema,
  PartySchema,
  ReceiptVoucherSchema,
  ShopSchema,
  ShopTallyProfileSchema,
  StockItemSchema,
  StockLedgerEntrySchema,
  TallySyncEventSchema,
  TallySyncStatusSchema,
} from '../src/schemas.js';

describe('Zod domain schemas', () => {
  it('validates Shop, StockItem, and Party schemas with defaults', () => {
    const shop = ShopSchema.parse({
      id: 'shop_1',
      name: 'Shree Ganesh Kirana Store',
      tallyCompanyName: 'Shree Ganesh Kirana Store',
      gstin: '08aabcs1429b1z5', // auto-uppercased
      stateCode: '08',
      stateName: 'Rajasthan',
      gstMode: 'REGULAR',
      tallyCashMode: 'DAILY_SUMMARY',
      phone: '+919829012345',
    });
    expect(shop.gstin).toBe('08AABCS1429B1Z5');

    const item = StockItemSchema.parse({
      id: 'item_1',
      shopId: 'shop_1',
      name: 'Fortune Soyabean Oil 1L',
      tallyName: 'Fortune Soyabean Oil 1L',
      hsnCode: '1507',
      gstSlab: 5,
      baseUnit: 'Ltr',
      sellingPrice: 145,
      isTaxInclusive: true,
    });
    expect(item.aliases).toEqual([]);
    expect(item.openingStock).toBe(0);
    expect(item.isQuickItem).toBe(false);

    const party = PartySchema.parse({
      id: 'party_1',
      shopId: 'shop_1',
      name: 'Ramesh Sharma',
      tallyName: 'Ramesh Sharma',
      role: 'CUSTOMER',
      openingBalance: 1250.5,
    });
    expect(party.aliases).toEqual([]);
    expect(party.openingBalance).toBe(1250.5);
  });

  it('rejects invalid GSTIN, invalid calendar dates, and >16 char invoice numbers', () => {
    expect(() =>
      ShopSchema.parse({
        id: 'shop_bad',
        name: 'Bad Shop',
        tallyCompanyName: 'Bad Shop',
        gstin: 'INVALID_GSTIN',
        stateCode: '08',
        stateName: 'Rajasthan',
        gstMode: 'REGULAR',
        tallyCashMode: 'INDIVIDUAL',
        phone: '9999999999',
      }),
    ).toThrow();

    expect(() =>
      DraftBillSchema.parse({
        id: 'draft_1',
        shopId: 'shop_1',
        channel: 'COUNTER_APP',
        voucherType: 'SALES',
        invoiceDate: '2026-02-30', // invalid calendar date
        lines: [],
        createdAt: '2026-02-28T10:00:00Z',
        updatedAt: '2026-02-28T10:00:00Z',
      }),
    ).toThrow();

    expect(() =>
      FinalizedInvoiceSchema.parse({
        id: 'inv_1',
        shopId: 'shop_1',
        channel: 'COUNTER_APP',
        invoiceSeries: 'C',
        invoiceNumber: '26-27/COUNTER-00001', // 19 chars > 16
        financialYear: '26-27',
        voucherType: 'SALES',
        invoiceDate: '2026-04-05',
        partyName: 'Cash',
        tallyPartyName: 'Cash',
        paymentMode: 'CASH',
        lines: [
          {
            itemId: 'item_1',
            itemName: 'Atta',
            tallyItemName: 'Atta',
            qty: 1,
            unit: 'Kg',
            rate: 40,
            isTaxInclusive: true,
            gstSlab: 0,
            taxableValue: 40,
            cgstRate: 0,
            cgstAmount: 0,
            sgstRate: 0,
            sgstAmount: 0,
            igstRate: 0,
            igstAmount: 0,
            lineTotal: 40,
          },
        ],
        gstSummary: [],
        hsnSummary: [],
        totalTaxableValue: 40,
        totalCgst: 0,
        totalSgst: 0,
        totalIgst: 0,
        roundOff: 0,
        grandTotal: 40,
        clientEventId: 'evt_1',
        tallyGuid: 'guid_1',
        createdAt: '2026-04-05T10:00:00Z',
      }),
    ).toThrow();
  });

  it('validates ReceiptVoucher and append-only ledger/outbox/merge models', () => {
    const receipt = ReceiptVoucherSchema.parse({
      id: 'rcpt_1',
      shopId: 'shop_1',
      voucherNumber: '26-27/R-0001',
      voucherDate: '2026-04-10',
      voucherType: 'RECEIPT',
      partyId: 'party_1',
      partyName: 'Ramesh Sharma',
      tallyPartyName: 'Ramesh Sharma',
      amount: 500,
      paymentMode: 'UPI',
      bankLedgerName: 'HDFC Bank UPI',
      clientEventId: 'evt_rcpt_1',
      tallyGuid: 'guid_rcpt_1',
    });
    expect(receipt.amount).toBe(500);

    const stockEntry = StockLedgerEntrySchema.parse({
      id: 'sl_1',
      shopId: 'shop_1',
      itemId: 'item_1',
      channel: 'WHATSAPP_BOT',
      sourceType: 'SALES',
      sourceId: 'inv_1',
      qtyDelta: -2.5,
      unit: 'Kg',
      rate: 44,
      clientEventId: 'evt_sl_1',
      createdAt: '2026-04-10T11:00:00Z',
    });
    expect(stockEntry.qtyDelta).toBe(-2.5);

    const partyEntry = PartyLedgerEntrySchema.parse({
      id: 'pl_1',
      shopId: 'shop_1',
      partyId: 'party_1',
      channel: 'COUNTER_APP',
      sourceType: 'RECEIPT',
      sourceId: 'rcpt_1',
      amountDelta: -500,
      clientEventId: 'evt_pl_1',
      createdAt: '2026-04-10T11:05:00Z',
    });
    expect(partyEntry.amountDelta).toBe(-500);

    const outbox = TallySyncEventSchema.parse({
      eventId: 'sync_1',
      shopId: 'shop_1',
      entityType: 'INVOICE',
      entityId: 'inv_1',
      tallyGuid: 'guid_1',
      status: 'PENDING',
      payload: { invoiceNumber: '26-27/C-0001' },
      createdAt: '2026-04-10T11:05:00Z',
      updatedAt: '2026-04-10T11:05:00Z',
    });
    expect(outbox.attemptCount).toBe(0);

    const merge = MergeRecordSchema.parse({
      id: 'merge_1',
      shopId: 'shop_1',
      entityType: 'PARTY',
      primaryId: 'party_1',
      duplicateId: 'party_2',
      mergedAliases: ['Sharma Ji'],
      createdAt: '2026-04-10T11:10:00Z',
    });
    expect(merge.mergedAliases).toEqual(['Sharma Ji']);
  });

  it('keeps StockItemSchema, DraftBillSchema, and KachaBillReconciledLineSchema backward compatible with gstPending & KACHA_SLIP fields', () => {
    // Legacy StockItem payload without gstPending parses cleanly
    const legacyItem = StockItemSchema.parse({
      id: 'item_legacy',
      shopId: 'shop_1',
      name: 'Tata Salt 1Kg',
      tallyName: 'Tata Salt 1Kg',
      gstSlab: 0,
      baseUnit: 'Pkt',
      sellingPrice: 28,
      isTaxInclusive: true,
    });
    expect(legacyItem.gstPending).toBeUndefined();
    expect(legacyItem.gstPending ?? false).toBe(false);

    // Quick item flagged with gstPending: true
    const pendingItem = StockItemSchema.parse({
      id: 'item_quick_1',
      shopId: 'shop_1',
      name: 'New Biscuits Pack',
      tallyName: 'New Biscuits Pack',
      gstSlab: 18,
      baseUnit: 'Pkt',
      sellingPrice: 20,
      isTaxInclusive: true,
      isQuickItem: true,
      gstPending: true,
    });
    expect(pendingItem.gstPending).toBe(true);

    // DocumentKindSchema accepts PAKKA and KACHA_SLIP and rejects invalid kinds
    expect(DocumentKindSchema.parse('PAKKA')).toBe('PAKKA');
    expect(DocumentKindSchema.parse('KACHA_SLIP')).toBe('KACHA_SLIP');
    expect(() => DocumentKindSchema.parse('ROUGH')).toThrow();

    // Legacy DraftBill payload without documentKind or deductStockOnKacha parses cleanly
    const legacyDraft = DraftBillSchema.parse({
      id: 'draft_legacy',
      shopId: 'shop_1',
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-04-10',
      lines: [],
      createdAt: '2026-04-10T10:00:00Z',
      updatedAt: '2026-04-10T10:00:00Z',
    });
    expect(legacyDraft.documentKind).toBeUndefined();
    expect(legacyDraft.deductStockOnKacha).toBeUndefined();

    // KACHA_SLIP draft with optional stock deduction
    const kachaDraft = DraftBillSchema.parse({
      id: 'draft_kacha_1',
      shopId: 'shop_1',
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-04-10',
      lines: [],
      documentKind: 'KACHA_SLIP',
      deductStockOnKacha: true,
      createdAt: '2026-04-10T10:00:00Z',
      updatedAt: '2026-04-10T10:00:00Z',
    });
    expect(kachaDraft.documentKind).toBe('KACHA_SLIP');
    expect(kachaDraft.deductStockOnKacha).toBe(true);

    // KachaBillReconciledLineSchema accepts optional suggestedGstSlab & suggestedHsnCode
    const reconciledLine = KachaBillReconciledLineSchema.parse({
      lineIndex: 0,
      itemText: 'colgate',
      amount: 65,
      status: 'UNKNOWN_ITEM',
      suggestedGstSlab: 18,
      suggestedHsnCode: '3306',
      reason: 'Unknown catalog item with suggested HSN/GST',
    });
    expect(reconciledLine.suggestedGstSlab).toBe(18);
    expect(reconciledLine.suggestedHsnCode).toBe('3306');
  });

  it('keeps the Tally profile on a shop and leaves it optional', () => {
    const base = {
      id: 'shop_tally',
      name: 'Shree Ganesh',
      tallyCompanyName: 'Shree Ganesh',
      stateCode: '08',
      stateName: 'Rajasthan',
      gstMode: 'REGULAR',
      tallyCashMode: 'DAILY_SUMMARY',
      phone: '+919829012345',
    };
    const profile = {
      salesVoucherTypes: ['Sales Gst All'],
      salesVoucherTypeForExport: 'Sales Gst All',
      salesLedger: 'Sales GST',
      cashLedger: 'Cash',
    };
    const withProfile = ShopSchema.parse({ ...base, tallyProfile: profile, tallySendEnabled: false });
    expect(withProfile.tallyProfile).toMatchObject(profile);
    expect(withProfile.tallySendEnabled).toBe(false);
    expect(ShopSchema.parse(base).tallyProfile).toBeUndefined();
    expect(ShopTallyProfileSchema.parse(profile).purchaseVoucherTypes).toEqual([]);
  });

  it('keeps batch, input source and capture fields on drafts', () => {
    const draft = DraftBillSchema.parse({
      id: 'draft_batch',
      shopId: 'shop_1',
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-10-01',
      lines: [],
      inputSource: 'PHOTO',
      batchId: 'batch_1',
      capturedAt: '2026-10-01T09:00:00Z',
      mediaRef: 'photo_1',
      createdAt: '2026-10-01T09:00:00Z',
      updatedAt: '2026-10-01T09:00:00Z',
    });
    expect(draft).toMatchObject({
      inputSource: 'PHOTO',
      batchId: 'batch_1',
      capturedAt: '2026-10-01T09:00:00Z',
      mediaRef: 'photo_1',
    });
  });

  it('accepts HELD_PRACTICE as a Tally sync status', () => {
    expect(TallySyncStatusSchema.parse('HELD_PRACTICE')).toBe('HELD_PRACTICE');
  });
});
