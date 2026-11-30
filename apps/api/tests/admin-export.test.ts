import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { VoiceLogRecord } from '@kirana/knowledge';
import type { FinalizedInvoice } from '@kirana/shared';
import { buildServer, type BuiltServer } from '../src/server.js';
import { DEMO_SHOP_ID } from '../src/db/index.js';
import { MemoryCorrectionLogStore } from '../src/services/correctionLog.js';

const ADMIN_PASSWORD = 'test-admin-password';
const SHOP = DEMO_SHOP_ID;

let built: BuiltServer;
let app: FastifyInstance;
let voiceDir: string;
let adminToken = '';

// Dates are UTC days (see routes/adminExport.ts). The seeded records use "now", so the range
// covers today in UTC with one day of margin on each side.
const TODAY = new Date().toISOString().slice(0, 10);
const RANGE = `from=${addDay(TODAY, -1)}&to=${addDay(TODAY, 1)}`;

function addDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + delta * 86400000).toISOString().slice(0, 10);
}

function exportUrl(query: string): string {
  return `/api/admin/export?shopId=${SHOP}&${query}`;
}

function parseLines(body: string): Array<Record<string, unknown> & { section: string }> {
  return body
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown> & { section: string });
}

beforeAll(async () => {
  voiceDir = mkdtempSync(path.join(tmpdir(), 'kiran-admin-export-'));
  built = await buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      adminPassword: ADMIN_PASSWORD,
      voiceLogEnabled: true,
      voiceLogDir: voiceDir,
    },
    logger: false,
  });
  app = built.app;
  await app.ready();

  const login = await app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: ADMIN_PASSWORD } });
  adminToken = login.json().token as string;

  // Correction log: none is configured in tests, so inject an in-memory one.
  const corrections = new MemoryCorrectionLogStore();
  const now = new Date().toISOString();
  await corrections.append({
    id: `corr_${randomUUID()}`,
    shopId: SHOP,
    at: now,
    kind: 'ITEM_RENAMED',
    entity: { type: 'item', id: 'item-1' },
    before: { name: 'Atta' },
    after: { name: 'Aashirvaad Atta' },
  });
  built.ctx.correctionLog = corrections;

  // A labelled voice recording with audio: it must appear as a `pair` line without audio bytes.
  const id = `vl_${randomUUID()}`;
  const audio = await built.ctx.voiceLog!.saveAudio({
    shopId: SHOP,
    id,
    createdAt: now,
    bytes: new Uint8Array([1, 2, 3, 4]),
    mimeType: 'audio/mp4',
  });
  const record: VoiceLogRecord = {
    id,
    shopId: SHOP,
    createdAt: now,
    channel: 'COUNTER_APP',
    audio,
    transcript: 'do kilo atta',
    parserSource: 'GEMINI',
    model: 'test-model',
    parsedLines: [{ itemText: 'atta', qty: 2, unit: 'kg', status: 'MATCHED' }],
  };
  await built.ctx.voiceLog!.append(record);
  await built.ctx.voiceLog!.attachLabel(SHOP, id, {
    labeledAt: now,
    source: 'FINAL_BILL',
    invoiceId: 'inv_export_1',
    invoiceNumber: '26-27/C-9999',
    finalLines: [{ itemId: 'x', itemName: 'Atta', qty: 2, unit: 'kg', rate: 100, lineTotal: 200 }],
    diffs: [{ parsedIndex: 0, diff: 'KEPT', finalIndex: 0 }],
    addedByOwner: [],
  });

  // A finalized bill dated today, so the `bill` section has a row.
  const invoice = {
    id: 'inv_export_1',
    shopId: SHOP,
    channel: 'COUNTER_APP',
    invoiceSeries: 'C',
    invoiceNumber: '26-27/C-9999',
    financialYear: '26-27',
    voucherType: 'SALES',
    invoiceDate: TODAY,
    partyName: 'Ramesh Sharma',
    tallyPartyName: 'Ramesh Sharma',
    paymentMode: 'CASH',
    lines: [
      {
        itemId: 'x',
        itemName: 'Atta',
        qty: 2,
        unit: 'kg',
        rate: 100,
        isTaxInclusive: true,
        gstSlab: 5,
        taxableValue: 190.48,
        cgst: 4.76,
        sgst: 4.76,
        igst: 0,
        lineTotal: 200,
      },
    ],
    gstSummary: [],
    hsnSummary: [],
    totalTaxableValue: 190.48,
    totalCgst: 4.76,
    totalSgst: 4.76,
    totalIgst: 0,
    roundOff: 0,
    grandTotal: 200,
    clientEventId: `evt_${randomUUID()}`,
    tallyGuid: `guid_${randomUUID()}`,
    createdAt: now,
  } as unknown as FinalizedInvoice;
  await built.ctx.repo.insertInvoice(invoice);
});

afterAll(async () => {
  await app?.close();
  rmSync(voiceDir, { recursive: true, force: true });
});

describe('admin export', () => {
  it('streams all five sections as JSONL with the attachment headers', async () => {
    const res = await app.inject({
      method: 'GET',
      url: exportUrl(RANGE),
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="kiran-export-${SHOP}.jsonl"`);

    const lines = parseLines(res.body);
    const sections = new Set(lines.map((l) => l.section));
    for (const section of ['correction', 'pair', 'item', 'customer', 'bill']) {
      expect(sections.has(section), `section ${section}`).toBe(true);
    }

    const pair = lines.find((l) => l.section === 'pair')!;
    expect(pair.inputType).toBe('VOICE');
    expect(pair.aiReading).toBeDefined();
    expect(pair.finalBill).toBeDefined();
    expect(pair).not.toHaveProperty('audio');
    expect(res.body).not.toContain('AQIDBA'); // base64 of the audio bytes must not appear

    const bill = lines.find((l) => l.section === 'bill' && l.kind === 'INVOICE')!;
    expect(bill.partyName).toBe('Ramesh Sharma');
  });

  it('returns only the sections in range: a range far in the past has no bills or corrections', async () => {
    const res = await app.inject({
      method: 'GET',
      url: exportUrl('from=2001-01-01&to=2001-01-02'),
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const sections = new Set(parseLines(res.body).map((l) => l.section));
    expect(sections.has('correction')).toBe(false);
    expect(sections.has('pair')).toBe(false);
    expect(sections.has('bill')).toBe(false);
    expect(sections.has('item')).toBe(true);
  });

  it('400 VALIDATION_ERROR on a bad date or a reversed range', async () => {
    const bad = await app.inject({
      method: 'GET',
      url: exportUrl('from=01-12-2026&to=2026-12-02'),
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('VALIDATION_ERROR');

    const reversed = await app.inject({
      method: 'GET',
      url: exportUrl('from=2026-12-05&to=2026-12-02'),
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(reversed.statusCode).toBe(400);
  });

  it('401 without an admin token', async () => {
    const res = await app.inject({ method: 'GET', url: exportUrl(RANGE) });
    expect(res.statusCode).toBe(401);
  });

  it('404 when ADMIN_PASSWORD is not set', async () => {
    const off = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, adminPassword: undefined },
      logger: false,
    });
    try {
      await off.app.ready();
      const res = await off.app.inject({ method: 'GET', url: exportUrl(RANGE) });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.app.close();
    }
  });
});
