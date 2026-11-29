// AI usage recording per request (parse-voice route) and the accuracy / cost metrics.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { VoiceLogLineDiff, VoiceLogRecord } from '@kirana/knowledge';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryAdminStore, type AiUsageRow } from '../src/db/adminStore.js';
import { computeShopMetrics, lineAccuracyOf } from '../src/services/adminMetrics.js';

interface LabelOpts {
  invoiceId: string;
  finalCount: number;
  diffs: VoiceLogLineDiff[];
  addedByOwner?: number[];
}

function record(id: string, parsedCount: number, label?: LabelOpts): VoiceLogRecord {
  return {
    id,
    shopId: DEMO_SHOP_ID,
    createdAt: '2026-11-30T09:00:00.000Z',
    channel: 'COUNTER_APP',
    transcript: 't',
    model: 'gemini-test',
    parsedLines: Array.from({ length: parsedCount }, () => ({ status: 'MATCHED' })),
    catalogVersion: { count: 1, hash: 'h' },
    ...(label
      ? {
          label: {
            labeledAt: '2026-11-30T10:00:00.000Z',
            source: 'FINAL_BILL' as const,
            invoiceId: label.invoiceId,
            invoiceNumber: `26-27/C-${label.invoiceId}`,
            finalLines: Array.from({ length: label.finalCount }, (_, i) => ({
              itemId: `item-${i}`,
              itemName: `Item ${i}`,
              qty: 1,
              unit: 'Pcs',
              rate: 10,
              lineTotal: 10,
            })),
            diffs: label.diffs,
            addedByOwner: label.addedByOwner ?? [],
          },
        }
      : {}),
  };
}

const KEPT0 = { parsedIndex: 0, diff: 'KEPT' as const, finalIndex: 0 };

function usage(costInr: number, voiceLogId?: string): AiUsageRow {
  return {
    id: `u-${costInr}-${voiceLogId ?? 'none'}`,
    shopId: DEMO_SHOP_ID,
    at: '2026-11-30T09:00:00.000Z',
    channel: 'COUNTER_APP',
    model: 'gemini-test',
    promptTokens: 1000,
    outputTokens: 100,
    costInr,
    ...(voiceLogId ? { voiceLogId } : {}),
  };
}

describe('lineAccuracyOf', () => {
  it('is null for an unlabelled recording', () => {
    expect(lineAccuracyOf(record('r', 2))).toBeNull();
  });

  it('counts KEPT lines over max(parsed, final lines not added by owner)', () => {
    const r = record('r', 2, {
      invoiceId: 'inv-1',
      finalCount: 2,
      diffs: [KEPT0, { parsedIndex: 1, diff: 'EDITED_QTY', finalIndex: 1 }],
    });
    expect(lineAccuracyOf(r)).toBeCloseTo(0.5);
  });

  it('does not count owner-added lines in the denominator', () => {
    const r = record('r', 1, {
      invoiceId: 'inv-1',
      finalCount: 2,
      addedByOwner: [1],
      diffs: [KEPT0],
    });
    expect(lineAccuracyOf(r)).toBe(1);
  });
});

describe('computeShopMetrics', () => {
  it('splits spend into approved bills and spend without a bill', () => {
    const vl1 = record('vl1', 1, { invoiceId: 'inv-1', finalCount: 1, diffs: [KEPT0] });
    const vl2 = record('vl2', 1, { invoiceId: 'inv-1', finalCount: 1, diffs: [KEPT0] });
    const m = computeShopMetrics({
      usage: [usage(0.4, 'vl1'), usage(0.6, 'vl2'), usage(0.25)],
      voiceLogs: [vl1, vl2],
      invoiceCount: 1,
    });
    expect(m.aiCostInr).toBeCloseTo(1.25);
    expect(m.costPerBillInr).toBeCloseTo(1.25);
    expect(m.costPerApprovedBillInr).toBeCloseTo(1.0);
    expect(m.spendWithoutBillInr).toBeCloseTo(0.25);
    expect(m.recordingsLabelled).toBe(2);
    expect(m.lineAccuracy).toBeCloseTo(1);
  });

  it('treats usage on an unlabelled recording as spend without a bill', () => {
    const m = computeShopMetrics({
      usage: [usage(0.3, 'vl-open')],
      voiceLogs: [record('vl-open', 1)],
      invoiceCount: 0,
    });
    expect(m.costPerApprovedBillInr).toBeNull();
    expect(m.costPerBillInr).toBeNull();
    expect(m.spendWithoutBillInr).toBeCloseTo(0.3);
    expect(m.lineAccuracy).toBeNull();
    expect(m.recordingsLabelled).toBe(0);
  });
});

describe('parse-voice records AI usage', () => {
  let dir: string;
  let app: FastifyInstance;
  let adminStore: MemoryAdminStore;
  let token: string;

  const CANNED = {
    transcript: 'cheeni do kilo',
    voucherType: 'SALES',
    paymentMode: 'CASH',
    partyText: null,
    lines: [{ rawText: 'cheeni 2 kilo', itemText: 'cheeni', qty: 2, unit: 'Kg' }],
  };
  const fetchWithUsage = (async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(CANNED) }] } }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1100 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kiran-admin-metrics-'));
    adminStore = new MemoryAdminStore();
    ({ app } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        geminiApiKey: 'test-key',
        voiceLogEnabled: true,
        voiceLogDir: dir,
      },
      fetchImpl: fetchWithUsage,
      adminStore,
      logger: false,
    }));
    await app.ready();
    const otp = await app.inject({
      method: 'POST',
      url: '/api/auth/request-otp',
      payload: { phone: DEMO_OWNER_PHONE },
    });
    const verify = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: {
        phone: DEMO_OWNER_PHONE,
        otp: otp.json().devOtp,
        deviceId: 'admin-metrics-counter',
        role: 'PRIMARY_COUNTER',
        shopId: DEMO_SHOP_ID,
      },
    });
    token = verify.json().token as string;
  });

  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('writes one ai_usage row with the shop, voice-log id and draft id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${DEMO_SHOP_ID}/ai/parse-voice`,
      headers: { authorization: `Bearer ${token}` },
      payload: { transcript: 'cheeni do kilo' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const voiceLogId = res.json().voiceLogId as string;
    const draftId = res.json().draft.id as string;

    const rows = await adminStore.listUsage({ shopId: DEMO_SHOP_ID });
    const mine = rows.filter((r) => r.voiceLogId === voiceLogId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      shopId: DEMO_SHOP_ID,
      channel: 'COUNTER_APP',
      promptTokens: 1000,
      outputTokens: 100,
      draftId,
    });
    expect(mine[0]!.costInr).toBeGreaterThan(0);
  });
});
