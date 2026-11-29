import { describe, expect, it, vi } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { MemoryKiranStorage } from '../src/db/storage';
import type { KiranApiClient } from '../src/services/api';
import { runOfflineSync } from '../src/services/sync';
import {
  applyReceiptLocally,
  buildCartLineFromItem,
  createPartyLocally,
  finalizeOfflineInvoice,
} from '../src/store/billingLogic';
import type { AppPersistedSnapshot, PartyWithLive } from '../src/types';

function onlineSnapshot(): AppPersistedSnapshot {
  const demo = createDemoSnapshot('PRIMARY_COUNTER');
  return {
    ...demo,
    session: { ...demo.session!, isDemoMode: false, token: 't', apiBaseUrl: 'http://localhost:4000' },
  };
}

const base = onlineSnapshot();
const payload = { name: 'Mohan Lal', role: 'CUSTOMER' as const };
const mohan: PartyWithLive = createPartyLocally('PRIMARY_COUNTER', base.shop!.id, payload);
const withMohan: AppPersistedSnapshot = {
  ...base,
  parties: [mohan, ...base.parties],
  pendingParties: [{ id: mohan.id, payload, queuedAt: '2026-11-30T00:00:00.000Z', attempts: 0 }],
};

function client(overrides: Record<string, unknown> = {}) {
  return {
    createParty: vi.fn().mockResolvedValue(mohan),
    syncCounterInvoices: vi.fn().mockResolvedValue({ results: [] }),
    createReceipt: vi.fn().mockResolvedValue({}),
    getShop: vi.fn().mockResolvedValue(base.shop!),
    listItems: vi.fn().mockResolvedValue(base.items),
    listParties: vi.fn().mockResolvedValue(base.parties),
    listDrafts: vi.fn().mockResolvedValue([]),
    listTallyOutbox: vi.fn().mockResolvedValue([]),
    getKnowledgeItems: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

const run = async (snapshot: AppPersistedSnapshot, api: ReturnType<typeof client>) =>
  runOfflineSync({ snapshot, apiClient: api as unknown as KiranApiClient, storage: new MemoryKiranStorage() });

const udhaarBill = () =>
  finalizeOfflineInvoice({
    role: 'PRIMARY_COUNTER',
    shop: base.shop!,
    cart: [buildCartLineFromItem(base.items.find((i) => !i.isLooseItem)!, { qty: 1 })],
    items: base.items,
    parties: withMohan.parties,
    counterSequence: base.counterSequence,
    options: { party: mohan, paymentMode: 'CREDIT' },
  });

describe('syncing customers added on the phone', () => {
  it('uploads the customer with the phone id before the bills, then forgets the queue', async () => {
    const bill = udhaarBill();
    const api = client({ listParties: vi.fn().mockResolvedValue([mohan, ...base.parties]) });
    const res = await run({ ...withMohan, pendingInvoices: [bill.pendingSync] }, api);

    expect(api.createParty).toHaveBeenCalledWith(base.shop!.id, { ...payload, id: mohan.id });
    expect(api.createParty.mock.invocationCallOrder[0]!).toBeLessThan(
      api.syncCounterInvoices.mock.invocationCallOrder[0]!,
    );
    expect(res.snapshot.pendingParties).toEqual([]);
    expect(res.snapshot.parties.filter((p) => p.id === mohan.id)).toHaveLength(1);
  });

  it('keeps the customer on the phone while the upload keeps failing', async () => {
    const api = client({ createParty: vi.fn().mockRejectedValue(new Error('offline')) });
    const res = await run(withMohan, api);

    expect(res.snapshot.parties.map((p) => p.id)).toContain(mohan.id);
    expect(res.snapshot.pendingParties).toMatchObject([{ id: mohan.id, attempts: 1, lastError: 'offline' }]);
  });

  it('does not upload a queued customer that was since merged away', async () => {
    const api = client();
    const res = await run({ ...withMohan, parties: base.parties }, api);

    expect(api.createParty).not.toHaveBeenCalled();
    expect(res.snapshot.pendingParties).toEqual([]);
  });

  it('keeps a bill the server refused, with the reason, and clears the ones it saved', async () => {
    const refused = udhaarBill().pendingSync;
    const saved = udhaarBill().pendingSync;
    const api = client({
      syncCounterInvoices: vi.fn().mockResolvedValue({
        results: [
          { clientEventId: refused.clientEventId, status: 'FAILED', error: 'PARTY_NOT_FOUND', message: 'No party' },
          { clientEventId: saved.clientEventId, status: 'CREATED' },
        ],
      }),
    });
    const res = await run({ ...base, pendingInvoices: [refused, saved] }, api);

    expect(res.snapshot.pendingInvoices).toMatchObject([
      { clientEventId: refused.clientEventId, attempts: 1, lastError: 'No party' },
    ]);
    expect(res.report.failedInvoiceIds).toEqual([refused.clientEventId]);
    expect(res.report.errors).toContain('No party');
  });

  it('sends the customer name with a queued receipt', async () => {
    const receipt = applyReceiptLocally({
      role: 'PRIMARY_COUNTER',
      shop: base.shop!,
      parties: withMohan.parties,
      existingReceiptsCount: 0,
      payload: { partyId: mohan.id, voucherType: 'RECEIPT', amount: 50, paymentMode: 'CASH' },
    });
    const api = client();
    await run({ ...base, pendingReceipts: [receipt.pendingReceipt] }, api);

    expect(api.createReceipt).toHaveBeenCalledWith(
      base.shop!.id,
      expect.objectContaining({ partyId: mohan.id, partyName: 'Mohan Lal' }),
    );
  });

  it('holds back bills and receipts of a customer that has not uploaded, and sends the others', async () => {
    const held = udhaarBill().pendingSync;
    const other = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: base.shop!,
      cart: [buildCartLineFromItem(base.items.find((i) => !i.isLooseItem)!, { qty: 1 })],
      items: base.items,
      parties: base.parties,
      counterSequence: base.counterSequence,
      options: { paymentMode: 'CASH' },
    }).pendingSync;
    const receipt = applyReceiptLocally({
      role: 'PRIMARY_COUNTER',
      shop: base.shop!,
      parties: withMohan.parties,
      existingReceiptsCount: 0,
      payload: { partyId: mohan.id, voucherType: 'RECEIPT', amount: 50, paymentMode: 'CASH' },
    }).pendingReceipt;
    const api = client({ createParty: vi.fn().mockRejectedValue(new Error('offline')) });
    const res = await run(
      { ...withMohan, pendingInvoices: [held, other], pendingReceipts: [receipt] },
      api,
    );

    const sent = api.syncCounterInvoices.mock.calls[0]![1] as Array<{ clientEventId: string }>;
    expect(sent.map((b) => b.clientEventId)).toEqual([other.clientEventId]);
    expect(api.createReceipt).not.toHaveBeenCalled();
    expect(res.snapshot.pendingInvoices.map((p) => p.clientEventId)).toContain(held.clientEventId);
    expect(res.snapshot.pendingReceipts).toHaveLength(1);
  });
});
