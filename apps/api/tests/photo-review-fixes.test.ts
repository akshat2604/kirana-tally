// Fixes from a review of real shop photos: name swapped for a catalog name, handwritten payment
// notes read as items, HSN taken from the wrong column, and the photo's date and payment mode.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID, MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService, type ShopCatalogContext } from '../src/services/gemini.js';

async function demoCtx(): Promise<ShopCatalogContext> {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  // A saree in the catalog, used for the "name swapped for a catalog name" case.
  const { barcode: _b, sku: _s, tallyGuid: _g, alternateUnits: _a, ...base } = items[0]!;
  const saree = {
    ...base,
    id: 'item_saree_540752',
    name: 'SAREE/540752/UID100336559',
    tallyName: 'SAREE/540752/UID100336559',
    aliases: [],
    sellingPrice: 500,
    isLooseItem: false,
  };
  return {
    shop,
    items: [...items, saree],
    parties: await repo.listParties(shop.id),
    benchmarks: await repo.listGlobalPriceBenchmarks(),
  };
}

function fakeGemini(reply: unknown): GeminiService {
  const fetchFn = (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  return new GeminiService({ apiKey: 'test-key', fetchFn });
}

async function parsePhoto(mode: 'ORDER' | 'PURCHASE' | 'KACHA_BILL', reply: unknown) {
  const ctx = await demoCtx();
  return fakeGemini(reply).parseBillImage(
    { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', mode, fillUnresolvedLines: true },
    ctx,
  );
}

describe('photo: itemText must share a word with rawText', () => {
  it('a name swapped for a catalog name is never AUTO_MATCH and blocks the draft', async () => {
    const res = await parsePhoto('PURCHASE', {
      transcript: '1 SUIT RM-62105000/032642837-62105000 1 Pcs 20890.0',
      voucherType: 'PURCHASE',
      paymentMode: 'CASH',
      partyText: null,
      lines: [
        {
          rawText: '1 SUIT RM-62105000/032642837-62105000 1 Pcs 20890.0',
          itemText: 'SAREE/540752/UID100336559',
          qty: 1,
          unit: 'Pcs',
          spokenAmount: 20890,
        },
      ],
    });
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]!.status).not.toBe('AUTO_MATCH');
    expect(res.lines[0]!.matchedItem?.id).not.toBe('item_saree_540752');
    expect(res.draftStatus).toBe('PENDING_CLARIFICATION');
    expect(res.draftLines).toHaveLength(1);
  });

  it('an itemText whose words appear in rawText stays AUTO_MATCH', async () => {
    const res = await parsePhoto('PURCHASE', {
      transcript: '1 SAREE/540752/UID100336559 1 Pcs 500',
      voucherType: 'PURCHASE',
      paymentMode: 'CASH',
      partyText: null,
      lines: [
        {
          rawText: '1 SAREE/540752/UID100336559 1 Pcs 500',
          itemText: 'SAREE/540752/UID100336559',
          qty: 1,
          unit: 'Pcs',
          spokenAmount: 500,
        },
      ],
    });
    // Unchanged: the name is on the line, so no name check is added and the name is not rewritten.
    expect(res.lines[0]!.reason ?? '').not.toContain('is not on the line');
    expect(res.lines[0]!.itemText).toBe('SAREE/540752/UID100336559');
    expect(res.lines[0]!.itemCandidates?.[0]?.itemId).toBe('item_saree_540752');
  });
});

describe('photo: handwritten payment notes are not bill lines', () => {
  it('"300/- Paid" with no item is dropped and never becomes a blocking question', async () => {
    const res = await parsePhoto('ORDER', {
      transcript: 'Lux soap 1 pcs 40\n300/- Paid',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      partyText: null,
      lines: [
        { rawText: 'Lux soap 1 pcs 40', itemText: 'Lux Soap', qty: 1, unit: 'Pcs', spokenAmount: 40 },
        { rawText: '300/- Paid', itemText: null, qty: null, spokenAmount: 300 },
      ],
    });
    expect(res.lines.some((l) => l.rawText === '300/- Paid')).toBe(false);
    expect(res.lines.some((l) => l.status === 'UNKNOWN' || l.status === 'CLARIFY')).toBe(false);
    expect(res.estimatedTotal).toBe(40);
    // The transcript keeps the note.
    expect(res.transcript).toContain('300/- Paid');
  });

  it('a price-only line that is not a payment note stays a price-only question', async () => {
    const res = await parsePhoto('ORDER', {
      transcript: '220',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      partyText: null,
      lines: [{ rawText: '220', itemText: null, qty: null, spokenAmount: 220 }],
    });
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]!.status).toBe('UNKNOWN');
  });
});

describe('photo: HSN code must be 4, 6 or 8 digits', () => {
  const base = {
    transcript: 'Lux soap 1 pcs 40',
    voucherType: 'PURCHASE',
    paymentMode: 'CASH',
    partyText: null,
  };

  it('a 2-digit HSN ("08", from the wrong column) is ignored', async () => {
    const res = await parsePhoto('PURCHASE', {
      ...base,
      lines: [{ rawText: 'Lux soap 1 pcs 40', itemText: 'Lux Soap', qty: 1, unit: 'Pcs', spokenAmount: 40, hsnCode: '08' }],
    });
    expect(res.lines[0]!.extractedHsnCode).toBeUndefined();
    expect(res.draftLines[0]!.hsnCode).not.toBe('08');
  });

  it('a 6-digit HSN is kept', async () => {
    const res = await parsePhoto('PURCHASE', {
      ...base,
      lines: [{ rawText: 'Lux soap 1 pcs 40', itemText: 'Lux Soap', qty: 1, unit: 'Pcs', spokenAmount: 40, hsnCode: '340119' }],
    });
    expect(res.lines[0]!.extractedHsnCode ?? res.draftLines[0]!.hsnCode).toBe('340119');
  });
});

describe('photo: date and payment mode reach the draft', () => {
  const reply = {
    transcript: 'Lux soap 1 pcs 40',
    voucherType: 'SALES',
    paymentMode: 'CASH',
    partyText: null,
    invoiceDate: '2026-11-16',
    lines: [{ rawText: 'Lux soap 1 pcs 40', itemText: 'Lux Soap', qty: 1, unit: 'Pcs', spokenAmount: 40 }],
  };

  it('parseBillImage reads the slip date', async () => {
    const res = await parsePhoto('ORDER', reply);
    expect(res.invoiceDate).toBe('2026-11-16');
    expect(res.paymentMode).toBe('CASH');
  });

  it('the parse-image route creates a draft with that date and payment mode', async () => {
    const { app } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        geminiApiKey: 'test-key',
        voiceLogEnabled: false,
      },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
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
          deviceId: 'photo-review-counter',
          role: 'PRIMARY_COUNTER',
          shopId: DEMO_SHOP_ID,
        },
      });
      const token = verify.json().token as string;
      const res = await app.inject({
        method: 'POST',
        url: `/api/shops/${DEMO_SHOP_ID}/ai/parse-image`,
        headers: { authorization: `Bearer ${token}` },
        payload: { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', mode: 'ORDER' },
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().draft.invoiceDate).toBe('2026-11-16');
      expect(res.json().draft.paymentMode).toBe('CASH');
    } finally {
      await app.close();
    }
  });
});

describe('photo: a name in another script or spelling is not a swapped name', () => {
  it('Devanagari slip text with a Latin item name, or a respelling, needs no name check', async () => {
    const { cleanPhotoLines } = await import('../src/services/voice/photoLines.js');
    const { nameChecks } = cleanPhotoLines([
      { rawText: 'चीनी 2 किलो 90', itemText: 'cheeni', qty: 2, unit: 'Kg', spokenAmount: 90 },
      { rawText: 'chini 1kg 45', itemText: 'cheeni', qty: 1, unit: 'Kg', spokenAmount: 45 },
      { rawText: 'मैगी 2 पैकेट', itemText: 'Maggi', qty: 2, unit: 'Pkt', spokenAmount: 28 },
    ] as never);
    expect(nameChecks.size).toBe(0);
  });

  it('still flags a catalog name the line does not show', async () => {
    const { cleanPhotoLines } = await import('../src/services/voice/photoLines.js');
    const { nameChecks } = cleanPhotoLines([
      { rawText: 'सूट 1 20890', itemText: 'SAREE/540752', qty: 1, unit: 'Pcs', spokenAmount: 20890 },
    ] as never);
    expect(nameChecks.size).toBe(1);
  });
});
