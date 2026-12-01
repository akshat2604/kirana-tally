import { describe, expect, it } from 'vitest';
import { KiranApiClient } from '../src/services/api';

describe('KiranApiClient.mergeDrafts', () => {
  it('posts the merge with the phone-chosen id and returns the merged draft', async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? 'GET', body: JSON.parse(String(init.body)) });
      const draft = {
        id: 'merge_a1_b2',
        shopId: 'shop-1',
        channel: 'COUNTER_APP',
        voucherType: 'SALES',
        invoiceDate: '2026-12-01',
        paymentMode: 'CASH',
        status: 'DRAFT',
        lines: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
      return new Response(JSON.stringify({ draft }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const client = new KiranApiClient({ baseUrl: 'http://api.test', token: 't', fetchImpl });

    const merged = await client.mergeDrafts('shop-1', 'merge_a1_b2', ['draft_1', 'draft_2']);

    expect(calls).toEqual([
      {
        url: 'http://api.test/api/shops/shop-1/drafts/merge',
        method: 'POST',
        body: { mergedDraftId: 'merge_a1_b2', draftIds: ['draft_1', 'draft_2'] },
      },
    ]);
    expect(merged.id).toBe('merge_a1_b2');
  });
});
