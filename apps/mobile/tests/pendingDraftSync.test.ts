import { describe, expect, it, vi } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { MemoryKiranStorage } from '../src/db/storage';
import type { KiranApiClient } from '../src/services/api';
import { mergeSyncedSnapshot, runOfflineSync } from '../src/services/sync';
import { buildCartLineFromItem, saveCartAsKachaSlipLocally } from '../src/store/billingLogic';
import type { AppPersistedSnapshot, MobileDraft } from '../src/types';

function onlineSnapshot(): AppPersistedSnapshot {
  const demo = createDemoSnapshot('PRIMARY_COUNTER');
  return {
    ...demo,
    drafts: [],
    session: { ...demo.session!, isDemoMode: false, token: 't', apiBaseUrl: 'http://localhost:4000' },
  };
}

function offlineSlip(base: AppPersistedSnapshot): MobileDraft {
  const item = base.items.find((i) => !i.isLooseItem)!;
  const { draft } = saveCartAsKachaSlipLocally({
    role: 'PRIMARY_COUNTER',
    shop: base.shop!,
    cart: [buildCartLineFromItem(item, { qty: 2 })],
    items: base.items,
    paymentMode: 'CASH',
  });
  return { ...draft, pendingUpload: true };
}

function api(base: AppPersistedSnapshot, overrides: Record<string, unknown> = {}) {
  return {
    createDraft: vi.fn(async (_shop: string, input: Record<string, unknown>) => input),
    getShop: vi.fn().mockResolvedValue(base.shop!),
    listItems: vi.fn().mockResolvedValue(base.items),
    listParties: vi.fn().mockResolvedValue(base.parties),
    listDrafts: vi.fn().mockResolvedValue([]),
    listTallyOutbox: vi.fn().mockResolvedValue([]),
    getKnowledgeItems: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as KiranApiClient;
}

async function sync(snapshot: AppPersistedSnapshot, apiClient: KiranApiClient) {
  const storage = new MemoryKiranStorage();
  await storage.init();
  return runOfflineSync({ snapshot, apiClient, storage });
}

describe('slips saved on the phone while offline', () => {
  it('are uploaded with the phone id and stock deduction', async () => {
    const base = onlineSnapshot();
    const slip = offlineSlip(base);
    const client = api(base, {
      listDrafts: vi.fn().mockResolvedValue([{ ...slip, pendingUpload: undefined }]),
    });

    const res = await sync({ ...base, drafts: [slip] }, client);

    expect(client.createDraft).toHaveBeenCalledWith(
      base.session!.shopId,
      expect.objectContaining({ id: slip.id, documentKind: 'KACHA_SLIP', deductStockOnKacha: true }),
    );
    expect(res.snapshot.drafts).toHaveLength(1);
    expect(res.snapshot.drafts[0]!.pendingUpload).toBeFalsy();
  });

  it('stay on the phone when the upload fails', async () => {
    const base = onlineSnapshot();
    const slip = offlineSlip(base);
    const client = api(base, { createDraft: vi.fn().mockRejectedValue(new Error('offline')) });

    const res = await sync({ ...base, drafts: [slip] }, client);

    expect(res.snapshot.drafts).toEqual([slip]);
    expect(res.report.errors).toContain('offline');
  });

  it('wait while their new customer has not uploaded', async () => {
    const base = onlineSnapshot();
    const party = { ...base.parties[0]!, id: 'party_new' };
    const slip = { ...offlineSlip(base), partyId: party.id, partyName: party.name };
    const client = api(base, { createParty: vi.fn().mockRejectedValue(new Error('no')) });

    const res = await sync(
      {
        ...base,
        parties: [...base.parties, party],
        pendingParties: [{ id: party.id, payload: { name: party.name } as never, attempts: 0, queuedAt: 'now' }],
        drafts: [slip],
      },
      client,
    );

    expect(client.createDraft).not.toHaveBeenCalled();
    expect(res.snapshot.drafts).toEqual([slip]);
  });

  it('are not uploaded after they were billed offline', async () => {
    const base = onlineSnapshot();
    const slip: MobileDraft = { ...offlineSlip(base), status: 'FINALIZED' };
    const client = api(base);

    await sync({ ...base, drafts: [slip] }, client);

    expect(client.createDraft).not.toHaveBeenCalled();
  });

  it('are not lost when saved while a sync is running', () => {
    const base = onlineSnapshot();
    const slip = offlineSlip(base);
    const synced: AppPersistedSnapshot = { ...base, drafts: [], lastSyncedAt: 'now' };
    const latest: AppPersistedSnapshot = { ...base, drafts: [slip] };

    expect(mergeSyncedSnapshot(base, synced, latest).drafts).toEqual([slip]);
  });
});
