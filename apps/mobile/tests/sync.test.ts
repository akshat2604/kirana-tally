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
      getKnowledgeItems: vi.fn().mockResolvedValue([]),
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
      getKnowledgeItems: vi.fn().mockResolvedValue([]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({
      snapshot,
      apiClient,
      storage,
      readFileBase64,
    });

    expect(readFileBase64).toHaveBeenCalledWith('file:///tmp/order-1.m4a');
    expect(parseVoice).toHaveBeenCalledWith(
      base.shop!.id,
      {
        audioBase64: 'QUJDREVGRw==',
        mimeType: 'audio/mp4',
      },
      { timeoutMs: 30000 },
    );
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
      getKnowledgeItems: vi.fn().mockResolvedValue([]),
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
      getKnowledgeItems: vi.fn().mockResolvedValue([]),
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
      getKnowledgeItems: vi.fn().mockRejectedValue(networkErr),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot, apiClient, storage });
    expect(res.isOnline).toBe(false);
    expect(res.snapshot.pendingInvoices).toHaveLength(1);
    expect(res.snapshot.pendingInvoices[0]!.attempts).toBe(1);
    expect(res.report.failedInvoiceIds).toEqual([fin.pendingSync.clientEventId]);
    expect(res.report.errors.length).toBeGreaterThan(0);
  });

  it('pulls knowledgeItems recommendations during sync and retains cached ones on error', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const sampleKnowledge = [
      {
        itemKey: base.items[0]!.id,
        canonicalKey: `${base.items[0]!.name.toLowerCase()}::${base.items[0]!.baseUnit.toLowerCase()}`,
        itemName: base.items[0]!.name,
        baseUnit: base.items[0]!.baseUnit,
        confidence: 'HIGH' as const,
        recommendation: {
          suggestedRatePaise: 4200,
          reason: 'Shop history median',
          source: 'SHOP' as const,
          confidence: 'HIGH' as const,
        },
      },
    ];
    const apiClient = {
      syncCounterInvoices: vi.fn(),
      createReceipt: vi.fn(),
      parseVoice: vi.fn(),
      parseImage: vi.fn(),
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(base.items),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([]),
      getKnowledgeItems: vi.fn().mockResolvedValue(sampleKnowledge),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot: base, apiClient, storage });
    expect(res.snapshot.knowledgeItems).toEqual(sampleKnowledge);

    // If knowledge fetch fails, previously cached knowledgeItems are preserved
    const failingKnowledgeClient = {
      ...apiClient,
      getKnowledgeItems: vi.fn().mockRejectedValue(new Error('500')),
    } as unknown as KiranApiClient;
    const res2 = await runOfflineSync({
      snapshot: res.snapshot,
      apiClient: failingKnowledgeClient,
      storage,
    });
    expect(res2.snapshot.knowledgeItems).toEqual(sampleKnowledge);
  });

  it('a pull replaces each item word list: a word the server undid is dropped on the phone', async () => {
    const storage = new MemoryKiranStorage();
    await storage.init();

    const base = makeOnlineSnapshot('PRIMARY_COUNTER');
    const local = { ...base, items: base.items.map((i, idx) => (idx === 0 ? { ...i, aliases: ['tea', 'chai'] } : i)) };
    const serverItems = base.items.map((i, idx) => (idx === 0 ? { ...i, aliases: ['tea'] } : i));
    const apiClient = {
      syncCounterInvoices: vi.fn(),
      createReceipt: vi.fn(),
      parseVoice: vi.fn(),
      parseImage: vi.fn(),
      getShop: vi.fn().mockResolvedValue(base.shop!),
      listItems: vi.fn().mockResolvedValue(serverItems),
      listParties: vi.fn().mockResolvedValue(base.parties),
      listDrafts: vi.fn().mockResolvedValue(base.drafts),
      listTallyOutbox: vi.fn().mockResolvedValue([]),
      getKnowledgeItems: vi.fn().mockResolvedValue([]),
    } as unknown as KiranApiClient;

    const res = await runOfflineSync({ snapshot: local, apiClient, storage });
    expect(res.snapshot.items[0]!.aliases).toEqual(['tea']);
  });

  describe('queued AI input retries (spec 4.5)', () => {
    function queuedVoice(attempts: number) {
      return {
        id: 'ai_voice_retry',
        shopId: 'shop-demo-rajasthan',
        kind: 'VOICE' as const,
        transcriptText: '2 kilo cheeni',
        createdAt: new Date().toISOString(),
        attempts,
      };
    }

    function clientWithParseVoice(parseVoice: ReturnType<typeof vi.fn>, base: AppPersistedSnapshot) {
      return {
        syncCounterInvoices: vi.fn(),
        createReceipt: vi.fn(),
        parseVoice,
        parseImage: vi.fn(),
        getShop: vi.fn().mockResolvedValue(base.shop!),
        listItems: vi.fn().mockResolvedValue(base.items),
        listParties: vi.fn().mockResolvedValue(base.parties),
        listDrafts: vi.fn().mockResolvedValue(base.drafts),
        listTallyOutbox: vi.fn().mockResolvedValue([]),
        getKnowledgeItems: vi.fn().mockResolvedValue([]),
      } as unknown as KiranApiClient;
    }

    it('asks the server for voice with a 30 s timeout', async () => {
      const storage = new MemoryKiranStorage();
      await storage.init();
      const base = makeOnlineSnapshot('PRIMARY_COUNTER');
      const snapshot: AppPersistedSnapshot = { ...base, pendingAiQueue: [queuedVoice(0)] };
      const parseVoice = vi.fn().mockResolvedValue({ transcript: '2 kilo cheeni' });

      await runOfflineSync({ snapshot, apiClient: clientWithParseVoice(parseVoice, base), storage });
      expect(parseVoice).toHaveBeenCalledTimes(1);
      expect(parseVoice.mock.calls[0]![2]).toEqual({ timeoutMs: 30000 });
    });

    it('moves an input that fails its third attempt to failedAiInputs, not the queue', async () => {
      const storage = new MemoryKiranStorage();
      await storage.init();
      const base = makeOnlineSnapshot('PRIMARY_COUNTER');
      const snapshot: AppPersistedSnapshot = { ...base, pendingAiQueue: [queuedVoice(2)] };
      const parseVoice = vi.fn().mockRejectedValue(new Error('Gemini API error (503)'));

      const res = await runOfflineSync({
        snapshot,
        apiClient: clientWithParseVoice(parseVoice, base),
        storage,
      });
      expect(res.snapshot.pendingAiQueue).toHaveLength(0);
      expect(res.snapshot.failedAiInputs).toHaveLength(1);
      expect(res.snapshot.failedAiInputs![0]).toMatchObject({
        id: 'ai_voice_retry',
        transcriptText: '2 kilo cheeni',
        attempts: 3,
        lastError: 'Gemini API error (503)',
      });
    });

    it('does not call the server again for an input already at 3 attempts', async () => {
      const storage = new MemoryKiranStorage();
      await storage.init();
      const base = makeOnlineSnapshot('PRIMARY_COUNTER');
      const snapshot: AppPersistedSnapshot = { ...base, pendingAiQueue: [queuedVoice(3)] };
      const parseVoice = vi.fn().mockResolvedValue({ transcript: 'x' });

      const res = await runOfflineSync({
        snapshot,
        apiClient: clientWithParseVoice(parseVoice, base),
        storage,
      });
      expect(parseVoice).not.toHaveBeenCalled();
      expect(res.snapshot.pendingAiQueue).toHaveLength(0);
      expect(res.snapshot.failedAiInputs?.map((f) => f.id)).toEqual(['ai_voice_retry']);
    });

    it('keeps an input in the queue while it still has attempts left', async () => {
      const storage = new MemoryKiranStorage();
      await storage.init();
      const base = makeOnlineSnapshot('PRIMARY_COUNTER');
      const snapshot: AppPersistedSnapshot = { ...base, pendingAiQueue: [queuedVoice(1)] };
      const parseVoice = vi.fn().mockRejectedValue(new Error('network'));

      const res = await runOfflineSync({
        snapshot,
        apiClient: clientWithParseVoice(parseVoice, base),
        storage,
      });
      expect(res.snapshot.pendingAiQueue.map((q) => q.attempts)).toEqual([2]);
      expect(res.snapshot.failedAiInputs ?? []).toHaveLength(0);
    });
  });
});
