import { describe, expect, it } from 'vitest';
import { type KachaBillLineInput } from '@kirana/shared';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID, MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';
import { draftVerificationChecks } from '../src/services/billing.js';

async function demoCtx(): Promise<ShopCatalogContext> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  return {
    shop,
    items: await repo.listStockItems(shop.id),
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
  };
}

const UNKNOWN: KachaBillLineInput = {
  lineId: 'k1',
  rawText: 'zorbazing 80',
  itemText: 'zorbazing',
  amount: 80,
};

async function parse(rawKachaLines: KachaBillLineInput[], fillUnresolvedLines?: boolean) {
  const ctx = await demoCtx();
  return new GeminiService({ apiKey: '' }).parseBillImage(
    {
      mode: 'KACHA_BILL',
      rawKachaLines,
      ...(fillUnresolvedLines === undefined ? {} : { fillUnresolvedLines }),
    },
    ctx,
  );
}

describe('kacha slip: unknown named items', () => {
  it('(a) creates one provisional line priced at the slip amount', async () => {
    const res = await parse([UNKNOWN], true);
    expect(res.draftLines).toHaveLength(1);
    const line = res.draftLines[0]!;
    expect(line.itemId).toBe('new_zorbazing');
    expect(line.rate).toBe(80);
    expect(res.lines[0]!.isNewItem).toBe(true);
    expect(res.lines[0]!.draftLine).toBeDefined();
    expect(res.draftStatus).toBe('PENDING_CLARIFICATION');
  });

  it('(b) keeps the slip qty and unit, rate = amount / qty', async () => {
    const res = await parse([{ ...UNKNOWN, rawText: 'zorbazing 2 pkt 120', qty: 2, unit: 'Pkt', amount: 120 }], true);
    expect(res.draftLines).toHaveLength(1);
    expect(res.draftLines[0]).toMatchObject({ qty: 2, unit: 'Pkt', rate: 60 });
    expect(res.lines[0]).toMatchObject({ parsedQty: 2, parsedUnit: 'Pkt' });
  });

  it('(c) creates nothing when fillUnresolvedLines is off', async () => {
    const omitted = await parse([UNKNOWN]);
    expect(omitted.draftLines).toHaveLength(0);
    const off = await parse([UNKNOWN], false);
    expect(off.draftLines).toHaveLength(0);
  });

  it('(d) never converts a price-only line', async () => {
    const res = await parse([{ lineId: 'k1', rawText: '220', amount: 220 }], true);
    expect(res.draftLines).toHaveLength(0);
  });

  it('(e) mixed slip: matched + unknown + price-only', async () => {
    const res = await parse(
      [
        { lineId: 'k1', rawText: 'Lux soap 1 pcs 40', itemText: 'Lux Soap', qty: 1, unit: 'Pcs', amount: 40 },
        { ...UNKNOWN, lineId: 'k2' },
        { lineId: 'k3', rawText: '50', amount: 50 },
      ],
      true,
    );
    expect(res.kachaBillResult!.instantGrandTotal).toBe(170);
    expect(res.estimatedTotal).toBe(170);
    const ids = res.draftLines.map((l) => l.itemId);
    expect(ids).toHaveLength(2);
    expect(ids).toContain('new_zorbazing');
  });

  it('(f) parse-image route stores the provisional line and asks for verification', async () => {
    const { app } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, geminiApiKey: undefined },
      logger: false,
    });
    await app.ready();
    try {
      const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
      const verify = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-otp',
        payload: {
          phone: DEMO_OWNER_PHONE,
          otp: otp.json().devOtp,
          deviceId: 'kacha-unknown-1',
          role: 'PRIMARY_COUNTER',
          shopId: DEMO_SHOP_ID,
        },
      });
      expect(verify.statusCode).toBe(200);
      const res = await app.inject({
        method: 'POST',
        url: `/api/shops/${DEMO_SHOP_ID}/ai/parse-image`,
        headers: { authorization: `Bearer ${verify.json().token as string}` },
        payload: { mode: 'KACHA_BILL', fallbackText: 'zorbazing 80' },
      });
      expect(res.statusCode).toBe(201);
      const draft = res.json().draft;
      expect(draft.lines).toHaveLength(1);
      expect(draft.lines[0].itemId).toBe('new_zorbazing');
      expect(draftVerificationChecks(draft).length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });
});
