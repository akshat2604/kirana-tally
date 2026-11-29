// Admin store (ai_usage, knowledge_changes, parser_reviews) against both the in-memory
// and the Postgres implementation, plus a DATABASE_URL=file: restart check.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID, PostgresRepository } from '../src/db/index.js';
import { MemoryAdminStore, type AdminStore } from '../src/db/adminStore.js';
import { startPgliteServer } from '../src/db/pgliteServer.js';

interface StoreHandle {
  store: AdminStore;
  close: () => Promise<void>;
}

function adminStoreContract(name: string, make: () => Promise<StoreHandle>): void {
  describe(`AdminStore (${name})`, () => {
    let handle: StoreHandle;
    let store: AdminStore;

    beforeEach(async () => {
      handle = await make();
      store = handle.store;
    }, 60_000);

    afterEach(async () => {
      await handle.close();
    });

    it('round-trips AI usage rows and filters by shop and date', async () => {
      await store.recordUsage({
        shopId: 'shop-a',
        at: '2026-11-29T10:00:00.000Z',
        channel: 'COUNTER',
        model: 'gemini-test',
        promptTokens: 100,
        outputTokens: 20,
        costInr: 0.5,
        voiceLogId: 'vl-1',
        draftId: 'draft-1',
      });
      await store.recordUsage({
        shopId: 'shop-b',
        at: '2026-11-30T10:00:00.000Z',
        channel: 'WHATSAPP',
        model: 'gemini-test',
        promptTokens: 1,
        outputTokens: 2,
        costInr: 0.1,
      });

      expect(await store.listUsage({})).toHaveLength(2);
      const shopA = await store.listUsage({ shopId: 'shop-a' });
      expect(shopA).toHaveLength(1);
      expect(shopA[0]).toMatchObject({
        shopId: 'shop-a',
        channel: 'COUNTER',
        promptTokens: 100,
        outputTokens: 20,
        costInr: 0.5,
        voiceLogId: 'vl-1',
        draftId: 'draft-1',
      });
      expect(shopA[0]!.id).toEqual(expect.any(String));
      const since = await store.listUsage({ since: '2026-11-30T00:00:00.000Z' });
      expect(since.map((row) => row.shopId)).toEqual(['shop-b']);
    });

    it('records knowledge changes, finds the pending one, and updates it', async () => {
      const pending = await store.recordKnowledgeChange({
        shopId: 'shop-a',
        kind: 'PAKKA_FLAG',
        itemId: 'item-1',
        before: { onPakkaBillByDefault: false },
        after: { onPakkaBillByDefault: true },
        evidence: { bills: 5 },
        status: 'PENDING_APPROVAL',
      });
      expect(pending).toMatchObject({
        shopId: 'shop-a',
        kind: 'PAKKA_FLAG',
        itemId: 'item-1',
        status: 'PENDING_APPROVAL',
        before: { onPakkaBillByDefault: false },
        after: { onPakkaBillByDefault: true },
        evidence: { bills: 5 },
      });

      expect((await store.findPendingChange('shop-a', 'PAKKA_FLAG', 'item-1'))?.id).toBe(pending.id);
      expect(await store.findPendingChange('shop-a', 'PAKKA_FLAG', 'item-2')).toBeNull();

      await store.replacePendingAfter(pending.id, { onPakkaBillByDefault: false }, { bills: 7 });
      expect(await store.findPendingChange('shop-a', 'PAKKA_FLAG', 'item-1')).toMatchObject({
        after: { onPakkaBillByDefault: false },
        evidence: { bills: 7 },
      });

      await store.setChangeStatus(pending.id, 'REJECTED', '2026-11-30T11:00:00.000Z');
      expect(await store.findPendingChange('shop-a', 'PAKKA_FLAG', 'item-1')).toBeNull();
      const rejected = await store.listKnowledgeChanges({ shopId: 'shop-a', status: 'REJECTED' });
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.decidedAt).toBe('2026-11-30T11:00:00.000Z');
    });

    it('separates global knowledge changes (shopId null) from shop ones', async () => {
      await store.recordKnowledgeChange({
        shopId: null,
        kind: 'USUAL_RATE',
        itemId: 'global-1',
        before: 100,
        after: 120,
        evidence: {},
        status: 'APPLIED',
      });
      await store.recordKnowledgeChange({
        shopId: 'shop-a',
        kind: 'ALIAS',
        itemId: 'item-1',
        before: null,
        after: 'chini',
        evidence: {},
        status: 'APPLIED',
      });

      expect(await store.listKnowledgeChanges({ shopId: null })).toHaveLength(1);
      expect(await store.listKnowledgeChanges({ kind: 'ALIAS' })).toHaveLength(1);
      expect(await store.listKnowledgeChanges({})).toHaveLength(2);
    });

    it('saves parser reviews and marks them pulled', async () => {
      const review = await store.saveParserReview({
        voiceLogId: 'vl-1',
        shopId: 'shop-a',
        verdict: 'FIXED',
        expected: {
          lines: [{ itemName: 'Atta', qty: 2 }],
          party: null,
          payment: 'CASH',
          unread: '',
        },
      });
      expect(review).toMatchObject({
        voiceLogId: 'vl-1',
        shopId: 'shop-a',
        verdict: 'FIXED',
        expected: { lines: [{ itemName: 'Atta', qty: 2 }], payment: 'CASH' },
      });
      expect(review.pulledAt).toBeUndefined();

      expect(await store.listParserReviews({ pulled: false })).toHaveLength(1);
      await store.markReviewsPulled([review.id]);
      expect(await store.listParserReviews({ pulled: false })).toHaveLength(0);
      expect(await store.listParserReviews({ pulled: true })).toHaveLength(1);
      expect(await store.listParserReviews({ shopId: 'shop-b' })).toHaveLength(0);
    });
  });
}

adminStoreContract('memory', async () => ({
  store: new MemoryAdminStore(),
  close: async () => {},
}));

adminStoreContract('postgres via PGlite', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kiran-admin-pg-'));
  const pglite = await startPgliteServer(dir);
  const repo = new PostgresRepository(pglite.url);
  await repo.migrate();
  return {
    store: repo.createAdminStore(),
    close: async () => {
      await repo.close();
      await pglite.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
});

describe('DATABASE_URL=file: keeps data across restarts', () => {
  it('keeps receipts and usage rows after a restart and does not seed the demo shop twice', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kiran-db-restart-'));
    const config = {
      nodeEnv: 'test' as const,
      seedDemoShop: true,
      databaseUrl: `file:${dir}`,
      // Port 9 (discard): keeps the test independent of a running Tally mock.
      tallyUrl: 'http://127.0.0.1:9',
    };
    try {
      const first = await buildServer({ config, logger: false });
      await first.app.ready();
      const { devOtp } = (
        await first.app.inject({
          method: 'POST',
          url: '/api/auth/request-otp',
          payload: { phone: DEMO_OWNER_PHONE },
        })
      ).json();
      const verify = await first.app.inject({
        method: 'POST',
        url: '/api/auth/verify-otp',
        payload: {
          phone: DEMO_OWNER_PHONE,
          otp: devOtp,
          deviceId: 'file-counter',
          role: 'PRIMARY_COUNTER',
          shopId: DEMO_SHOP_ID,
        },
      });
      expect(verify.statusCode, verify.body).toBe(200);
      const token = verify.json().token as string;

      const receipt = await first.app.inject({
        method: 'POST',
        url: `/api/shops/${DEMO_SHOP_ID}/receipts`,
        headers: { authorization: `Bearer ${token}` },
        payload: {
          clientEventId: 'rcpt-restart-1',
          voucherDate: '2026-11-29',
          voucherType: 'RECEIPT',
          partyId: 'party-ramesh-sharma',
          amount: 200,
          paymentMode: 'CASH',
        },
      });
      expect(receipt.statusCode, receipt.body).toBe(201);
      await first.ctx.adminStore.recordUsage({
        shopId: DEMO_SHOP_ID,
        channel: 'COUNTER',
        model: 'gemini-test',
        promptTokens: 10,
        outputTokens: 5,
        costInr: 0.01,
      });
      await first.app.close();

      const second = await buildServer({ config, logger: false });
      await second.app.ready();
      expect(await second.ctx.repo.listShops()).toHaveLength(1);
      expect(await second.ctx.repo.listReceipts(DEMO_SHOP_ID)).toHaveLength(1);
      expect(await second.ctx.adminStore.listUsage({ shopId: DEMO_SHOP_ID })).toHaveLength(1);
      await second.app.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
