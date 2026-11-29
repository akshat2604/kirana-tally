import { describe, expect, it, vi } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { MemoryKiranStorage } from '../src/db/storage';
import { KiranApiClient } from '../src/services/api';
import { runOfflineSync } from '../src/services/sync';
import { buildCartLineFromItem, finalizeOfflineInvoice } from '../src/store/billingLogic';
import type { AppPersistedSnapshot } from '../src/types';

function makeOnlineSnapshot(role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' = 'PRIMARY_COUNTER'): AppPersistedSnapshot {
  const demo = createDemoSnapshot(role);
  return {
    ...demo,
    session: {
      ...demo.session!,
      isDemoMode: false,
      token: 'test-jwt-token',
      apiBaseUrl: 'http://localhost:4000',
    },
  };
}

describe('mobile offline sync engine (S8 & S9)', () => {
  it('flushes pending offline counter bills idempotently (CREATED & DUPLICATE) and pulls latest state', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const item = base.items.find((i) => !i.isLooseItem)!;
    const cart = [buildCartLineFromItem(item, { qty: 2 })];
    const fin = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: base.shop!,
      cart,
      items: base.items,
      parties: base.parties,
      counterSequence: base.counterSequence,
      options: { paymentMode: 'CASH' },
    });

    const snapshot: AppPersistedSnapshot = {
      ...base,
      items: fin.updatedItems,
      invoices: [fin.invoice!],
      pendingInvoices: [fin.pendingSync],
      counterSequence: fin.nextCounterSequence,
    };

    const syncCounterInvoices = vi.fn().mockResolvedValue({
      syncedCount: 1,
      duplicateCount: 0,
      results: [
        {
          clientEventId: fin.pendingSync.clientEventId,
          status: 'CREATED',
          invoice: fin.invoice!,
        },
      ],
    });
    const apiClient = {
      syncCounterInvoices,
      createReceipt: vi.fn(),
      parseVoice: vi.fn(),
      parseImage: vi.fn(),
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(fin.updatedItems),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([fin.outboxEvent]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot, apiClient, storage });
    expect(res.isOnline).toBe(true);
    expect(res.report.syncedInvoiceIds).toEqual([fin.pendingSync.clientEventId]);
    expect(res.report.failedInvoiceIds).toHaveLength(0);
    expect(res.snapshot.pendingInvoices).toHaveLength(0);
    expect(res.snapshot.lastSyncedAt).toBeTruthy();
    expect(syncCounterInvoices).toHaveBeenCalledTimes(1);

    // Replay same pending invoice returning DUPLICATE -> still clears queue cleanly without error
    const dupApi = {
      ...apiClient,
      syncCounterInvoices: vi.fn().mockResolvedValue({
        syncedCount: 0,
        duplicateCount: 1,
        results: [
          {
            clientEventId: fin.pendingSync.clientEventId,
            status: 'DUPLICATE',
            invoice: fin.invoice!,
          },
        ],
      }),
    } as unknown as KiranApiClient;
    const dupRes = await runOfflineSync({ snapshot, apiClient: dupApi, storage });
    expect(dupRes.snapshot.pendingInvoices).toHaveLength(0);
    expect(dupRes.report.syncedInvoiceIds).toEqual([fin.pendingSync.clientEventId]);
  });

  it('uploads offline-queued voice audio via injected readFileBase64 during sync (S5 + S9)', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const snapshot: AppPersistedSnapshot = {
      ...base,
      pendingAiQueue: [
        {
          id: 'ai_voice_1',
          shopId: base.shop!.id,
          kind: 'VOICE',
          fileUri: 'file:///tmp/order-1.m4a',
          mimeType: 'audio/mp4',
          createdAt: new Date().toISOString(),
          attempts: 0,
        },
      ],
    };

    const readFileBase64 = vi.fn().mockResolvedValue('QUJDREVGRw==');
    const parseVoice = vi.fn().mockResolvedValue({ transcript: 'do kilo cheeni' });
    const apiClient = {
      syncCounterInvoices: vi.fn(),
      createReceipt: vi.fn(),
      parseVoice,
      parseImage: vi.fn(),
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(base.items),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({
      snapshot,
      apiClient,
      storage,
      readFileBase64,
    });

    expect(readFileBase64).toHaveBeenCalledWith('file:///tmp/order-1.m4a');
    expect(parseVoice).toHaveBeenCalledWith(base.shop!.id, {
      audioBase64: 'QUJDREVGRw==',
      mimeType: 'audio/mp4',
    });
    expect(res.report.processedAiIds).toEqual(['ai_voice_1']);
    expect(res.snapshot.pendingAiQueue).toHaveLength(0);
  });

  it('uploads offline-queued Kacha/Purchase bill photos via readFileBase64 with correct API payload', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const snapshot: AppPersistedSnapshot = {
      ...base,
      pendingAiQueue: [
        {
          id: 'ai_img_1',
          shopId: base.shop!.id,
          kind: 'IMAGE',
          fileUri: 'file:///tmp/kacha-1.jpg',
          mimeType: 'image/jpeg',
          mode: 'PURCHASE_BILL',
          createdAt: new Date().toISOString(),
          attempts: 0,
        },
      ],
    };

    const readFileBase64 = vi.fn().mockResolvedValue('SU1BR0VCQVNFNjQ=');
    const parseImage = vi.fn().mockResolvedValue({});
    const apiClient = {
      syncCounterInvoices: vi.fn(),
      createReceipt: vi.fn(),
      parseVoice: vi.fn(),
      parseImage,
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(base.items),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({
      snapshot,
      apiClient,
      storage,
      readFileBase64,
    });

    expect(readFileBase64).toHaveBeenCalledWith('file:///tmp/kacha-1.jpg');
    expect(parseImage).toHaveBeenCalledWith(base.shop!.id, {
      mode: 'PURCHASE',
      imageBase64: 'SU1BR0VCQVNFNjQ=',
      mimeType: 'image/jpeg',
    });
    expect(res.report.processedAiIds).toEqual(['ai_img_1']);
    expect(res.snapshot.pendingAiQueue).toHaveLength(0);
  });

  it('skips write pushes for READ_ONLY_STAFF while still pulling fresh server data (S8)', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('READ_ONLY_STAFF');
    const snapshot: AppPersistedSnapshot = {
      ...base,
      pendingAiQueue: [
        {
          id: 'ai_voice_blocked',
          shopId: base.shop!.id,
          kind: 'VOICE',
          transcriptText: '2 kilo cheeni',
          createdAt: new Date().toISOString(),
          attempts: 0,
        },
      ],
    };

    const syncCounterInvoices = vi.fn();
    const parseVoice = vi.fn();
    const apiClient = {
      syncCounterInvoices,
      createReceipt: vi.fn(),
      parseVoice,
      parseImage: vi.fn(),
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(base.items),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot, apiClient, storage });
    expect(res.isOnline).toBe(true);
    expect(syncCounterInvoices).not.toHaveBeenCalled();
    expect(parseVoice).not.toHaveBeenCalled();
    expect(res.report.pulledItemsCount).toBe(base.items.length);
  });

  it('retains pending bills and increments attempts safely when the server is unreachable', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const item = base.items.find((i) => !i.isLooseItem)!;
    const fin = finalizeOfflineInvoice({
      role: 'PRIMARY_COUNTER',
      shop: base.shop!,
      cart: [buildCartLineFromItem(item, { qty: 1 })],
      items: base.items,
      parties: base.parties,
      counterSequence: base.counterSequence,
      options: { paymentMode: 'CASH' },
    });
    const snapshot: AppPersistedSnapshot = {
      ...base,
      pendingInvoices: [fin.pendingSync],
    };

    const networkErr = new Error('Network request failed');
    const apiClient = {
      syncCounterInvoices: vi.fn().mockRejectedValue(networkErr),
      createReceipt: vi.fn(),
      parseVoice: vi.fn(),
      parseImage: vi.fn(),
      getShop: vi.fn().mockRejectedValue(networkErr),
      listItems: vi.fn().mockRejectedValue(networkErr),
      listParties: vi.fn().mockRejectedValue(networkErr),
      listDrafts: vi.fn().mockRejectedValue(networkErr),
      listTallyOutbox: vi.fn().mockRejectedValue(networkErr),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot, apiClient, storage });
    expect(res.isOnline).toBe(false);
    expect(res.snapshot.pendingInvoices).toHaveLength(1);
    expect(res.snapshot.pendingInvoices[0]!.attempts).toBe(1);
    expect(res.report.failedInvoiceIds).toEqual([fin.pendingSync.clientEventId]);
    expect(res.report.errors.length).toBeGreaterThan(0);
  });
});
