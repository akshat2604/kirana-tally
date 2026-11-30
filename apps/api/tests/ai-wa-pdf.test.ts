import { describe, expect, it } from 'vitest';
import {
  calculateGstInvoice,
  getIndianFinancialYear,
  reconcileKachaBillLines,
  type DraftBill,
  type FinalizedInvoice,
  type Shop,
} from '@kirana/shared';
import { buildServer } from '../src/server.js';
import {
  DEMO_OWNER_PHONE,
  DEMO_SHOP_ID,
  MemoryRepository,
  seedDemoKiranaShop,
} from '../src/db/index.js';
import { GeminiService } from '../src/services/gemini.js';
import { draftVerificationChecks } from '../src/services/billing.js';
import {
  formatIndianNumber,
  generateA4GstInvoicePdf,
  generateKachaSlipPdf,
  generateThermalReceiptPdf,
  numberToIndianWords,
} from '../src/services/pdf.js';
import {
  computeWhatsappSignature,
  verifyWebhookSubscription,
  verifyWhatsappSignature,
  type WhatsappButton,
  type WhatsappListOption,
  type WhatsappMediaDownload,
  type WhatsappTransport,
} from '../src/services/whatsapp.js';

// ---------------------------------------------------------------------------
// Test Helpers: Mock Gemini Fetch & Mock WhatsApp Transport
// ---------------------------------------------------------------------------

function createMockGeminiFetch(
  handler: (url: string, body: Record<string, unknown>) => unknown,
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const parsedBody = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : {};
    const jsonPayload = handler(url, parsedBody);
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(jsonPayload) }],
            },
          },
        ],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }) as typeof fetch;
}

interface RecordedWhatsappMessage {
  kind: 'text' | 'buttons' | 'list' | 'document';
  to: string;
  body?: string;
  buttons?: WhatsappButton[];
  options?: WhatsappListOption[];
  footer?: string;
  filename?: string;
  caption?: string;
  pdfBuffer?: Buffer;
}

class MockWhatsappTransport implements WhatsappTransport {
  public readonly sent: RecordedWhatsappMessage[] = [];
  public readonly mediaMap = new Map<string, WhatsappMediaDownload>();

  public async sendText(to: string, body: string): Promise<{ messageId?: string }> {
    this.sent.push({ kind: 'text', to, body });
    return { messageId: `mock_txt_${this.sent.length}` };
  }

  public async sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    this.sent.push({ kind: 'buttons', to, body, buttons, footer });
    return { messageId: `mock_btn_${this.sent.length}` };
  }

  public async sendInteractiveList(
    to: string,
    body: string,
    _buttonLabel: string,
    options: WhatsappListOption[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    this.sent.push({ kind: 'list', to, body, options, footer });
    return { messageId: `mock_list_${this.sent.length}` };
  }

  public async sendDocument(
    to: string,
    pdfBuffer: Buffer,
    filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }> {
    this.sent.push({ kind: 'document', to, pdfBuffer, filename, caption });
    return {
      messageId: `mock_doc_${this.sent.length}`,
      mediaId: `mock_media_${this.sent.length}`,
    };
  }

  public async downloadMedia(mediaId: string): Promise<WhatsappMediaDownload> {
    const found = this.mediaMap.get(mediaId);
    if (!found) {
      throw new Error(`Mock media ${mediaId} not registered`);
    }
    return found;
  }
}

function buildWebhookPayload(message: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'entry_1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              messages: [message],
            },
          },
        ],
      },
    ],
  };
}

async function loginToApp(
  app: Awaited<ReturnType<typeof buildServer>>['app'],
  deviceId: string,
  role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF',
): Promise<string> {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  expect(otpRes.statusCode).toBe(200);
  const { devOtp } = otpRes.json();

  const verifyRes = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: devOtp,
      deviceId,
      role,
      shopId: DEMO_SHOP_ID,
    },
  });
  expect(verifyRes.statusCode).toBe(200);
  return verifyRes.json().token as string;
}

// ---------------------------------------------------------------------------
// 1. Gemini Flash Multimodal & Deterministic Post-Processing Tests
// ---------------------------------------------------------------------------

describe('GeminiService — Hindi/Mewari Audio, Photo & Kacha Bill parsing', () => {
  it('grounds prompt with Dukaan Dictionary and post-processes Hindi/Mewari audio deterministically', async () => {
    const repo = new MemoryRepository();
    const shop = await seedDemoKiranaShop(repo);
    const items = await repo.listStockItems(shop.id);
    const parties = await repo.listParties(shop.id);
    const benchmarks = await repo.listGlobalPriceBenchmarks();

    let capturedUrl = '';
    let capturedPrompt = '';
    let capturedInlineMime = '';

    const mockFetch = createMockGeminiFetch((url, body) => {
      capturedUrl = url;
      const contents = body['contents'] as Array<{
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      }>;
      capturedPrompt = contents[0]?.parts[0]?.text ?? '';
      capturedInlineMime = contents[0]?.parts[1]?.inlineData?.mimeType ?? '';

      return {
        transcript:
          '2 packet forchun tel, ek pao cheeni, pachas rupiya ri cheeni, item A 1950, lux sabun 220, shrma ji ra khata mein',
        voucherType: 'SALES',
        paymentMode: 'CREDIT',
        partyText: 'shrma ji',
        lines: [
          { rawText: '2 packet forchun tel', itemText: 'forchun tel', qty: 2, unit: 'packet' },
          { rawText: 'ek pao cheeni', itemText: 'ek pao cheeni', qty: null, unit: null },
          {
            rawText: 'pachas rupiya ri cheeni',
            itemText: 'pachas rupiya ri cheeni',
            qty: null,
            unit: null,
            spokenAmount: null,
          },
          { rawText: 'item A 1950', itemText: 'item A', qty: null, unit: null, spokenAmount: 1950 },
          { rawText: 'lux sabun 220', itemText: 'lux sabun', qty: null, unit: null, spokenAmount: 220 },
        ],
      };
    });

    const gemini = new GeminiService({
      apiKey: 'test-gemini-key',
      fetchFn: mockFetch,
    });

    const result = await gemini.parseVoiceOrder(
      {
        audioBase64: Buffer.from('fake-ogg-audio').toString('base64'),
        mimeType: 'audio/ogg',
      },
      { shop, items, parties, benchmarks },
    );

    expect(result.source).toBe('GEMINI');
    expect(capturedUrl).toContain('gemini-3.5-flash-lite:generateContent');
    expect(capturedInlineMime).toBe('audio/ogg');
    expect(capturedPrompt).toContain('forchun tel');
    // Spec 4.1: the customer list is no longer sent to the model (the app matches parties).
    expect(capturedPrompt).not.toContain('Ramesh Sharma');

    // Party "shrma ji" must trigger CLARIFY between Ramesh Sharma and Suresh Sharma
    expect(result.party?.decision).toBe('CLARIFY');
    expect(result.party?.candidates.map((c) => c.partyName)).toEqual(
      expect.arrayContaining(['Ramesh Sharma', 'Suresh Sharma']),
    );
    expect(result.paymentMode).toBe('CREDIT');
    expect(result.needsClarification).toBe(true);
    expect(result.draftStatus).toBe('PENDING_CLARIFICATION');

    // All 5 lines must resolve cleanly via @kirana/shared deterministic engines!
    expect(result.draftLines).toHaveLength(5);

    // Line 1: "2 packet forchun tel" on the Ltr item. "packet" is a generic count word, so the unit is
    // kept as said (Pkt) and the item's selling price is suggested; the line is flagged for check.
    expect(result.draftLines[0]).toMatchObject({
      itemId: 'item-fortune-oil-1l',
      qty: 2,
      unit: 'Pkt',
      baseQty: 2,
      rate: 145,
    });
    expect(result.lines[0]?.reason).toMatch(/unit differs from the item's unit/);

    // Line 2: ek pao cheeni -> 0.25 Kg
    expect(result.draftLines[1]).toMatchObject({
      itemId: 'item-cheeni-loose',
      qty: 0.25,
      unit: 'Kg',
      baseQty: 0.25,
      rate: 44,
    });

    // Line 3: pachas rupiya ri cheeni -> 1.136 Kg with exact overrideLineTotal = 50
    expect(result.draftLines[2]).toMatchObject({
      itemId: 'item-cheeni-loose',
      qty: 1.136,
      unit: 'Kg',
      rate: 44,
      overrideLineTotal: 50,
    });

    // Line 4: item A 1950 -> inferred 5 Pkt @ ₹390 (Saras Desi Ghee 500ml)
    expect(result.draftLines[3]).toMatchObject({
      itemId: 'item-saras-ghee-500ml',
      qty: 5,
      unit: 'Pkt',
      baseQty: 5,
      rate: 390,
    });

    // Line 5: lux sabun 220 -> inferred 1 Box (12 Pcs) @ ₹220 (economic pack dominance!)
    expect(result.draftLines[4]).toMatchObject({
      itemId: 'item-lux-soap',
      qty: 1,
      unit: 'Box',
      conversionFactor: 12,
      baseQty: 12,
      baseUnit: 'Pcs',
      rate: 220,
    });
  });

  it('runs deterministic Hindi/Mewari offline fallback parser when GEMINI_API_KEY is unset', async () => {
    const repo = new MemoryRepository();
    const shop = await seedDemoKiranaShop(repo);
    const items = await repo.listStockItems(shop.id);
    const parties = await repo.listParties(shop.id);
    const benchmarks = await repo.listGlobalPriceBenchmarks();

    const gemini = new GeminiService({ apiKey: '' });
    expect(gemini.isConfigured).toBe(false);

    const res = await gemini.parseVoiceOrder(
      {
        text: 'forchun tel 290, pachas rupiya ri cheeni, item A 1950, ramesh bhaiya ke khate mein',
      },
      { shop, items, parties, benchmarks },
    );

    expect(res.source).toBe('FALLBACK');
    expect(res.paymentMode).toBe('CREDIT');
    expect(res.party?.decision).toBe('AUTO_MATCH');
    expect(res.party?.party?.id).toBe('party-ramesh-sharma');
    expect(res.draftStatus).toBe('READY');
    expect(res.draftLines).toHaveLength(3);
    expect(res.draftLines[0]).toMatchObject({ itemId: 'item-fortune-oil-1l', qty: 2, rate: 145 });
    expect(res.draftLines[1]).toMatchObject({
      itemId: 'item-cheeni-loose',
      qty: 1.136,
      overrideLineTotal: 50,
    });
    expect(res.draftLines[2]).toMatchObject({ itemId: 'item-saras-ghee-500ml', qty: 5, rate: 390 });
    expect(res.estimatedTotal).toBe(2290);
  });

  it('reconciles KACHA_BILL photos with instant grand total and 1-tap hints for price-only lines', async () => {
    const repo = new MemoryRepository();
    const shop = await seedDemoKiranaShop(repo);
    const items = await repo.listStockItems(shop.id);
    const parties = await repo.listParties(shop.id);
    const benchmarks = await repo.listGlobalPriceBenchmarks();

    const mockFetch = createMockGeminiFetch(() => ({
      transcript: 'forchun tel 290\ncheeni 50\n220\n28',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      partyText: null,
      lines: [
        { rawText: 'forchun tel 290', itemText: 'forchun tel', spokenAmount: 290 },
        { rawText: 'cheeni 50', itemText: 'cheeni', spokenAmount: 50 },
        { rawText: '220', itemText: null, spokenAmount: 220 },
        { rawText: '28', itemText: null, spokenAmount: 28 },
      ],
    }));

    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: mockFetch });
    const parsed = await gemini.parseBillImage(
      {
        imageBase64: Buffer.from('fake-kacha-jpeg').toString('base64'),
        mimeType: 'image/jpeg',
        mode: 'KACHA_BILL',
      },
      { shop, items, parties, benchmarks },
    );

    expect(parsed.mode).toBe('KACHA_BILL');
    expect(parsed.kachaBillResult).toBeDefined();
    // Instant grand total computed immediately in paise: 290 + 50 + 220 + 28 = 588
    expect(parsed.kachaBillResult!.instantGrandTotal).toBe(588);
    expect(parsed.kachaBillResult!.resolvedCount).toBe(2);
    expect(parsed.kachaBillResult!.priceOnlyCount).toBe(2);
    // Price-only lines are NEVER silently GST-billed
    expect(parsed.kachaBillResult!.isGstReady).toBe(false);
    expect(parsed.draftStatus).toBe('PENDING_CLARIFICATION');
    expect(parsed.draftLines).toHaveLength(2);

    // Verify 1-tap hints for price-only ₹220 (1 Box Lux) and ₹28 (1 Pkt Tata Salt)
    const line220 = parsed.kachaBillResult!.lines[2]!;
    expect(line220.status).toBe('PRICE_ONLY');
    expect(line220.priceHints.some((h) => h.itemId === 'item-lux-soap' && h.unit === 'Box')).toBe(
      true,
    );

    const line28 = parsed.kachaBillResult!.lines[3]!;
    expect(line28.status).toBe('PRICE_ONLY');
    expect(line28.priceHints.some((h) => h.itemId === 'item-tata-salt-1kg' && h.qty === 1)).toBe(
      true,
    );
  });

  it('parses PURCHASE wholesaler invoice image with supplier matching and explicit rates', async () => {
    const repo = new MemoryRepository();
    const shop = await seedDemoKiranaShop(repo);
    const items = await repo.listStockItems(shop.id);
    const parties = await repo.listParties(shop.id);

    const mockFetch = createMockGeminiFetch(() => ({
      transcript: 'Maheshwari Wholesale Traders - 2 Box Fortune Oil @ 2100',
      voucherType: 'PURCHASE',
      paymentMode: 'CREDIT',
      partyText: 'Maheshwari Wholesale Traders',
      invoiceDate: '2026-11-28',
      lines: [
        {
          rawText: '2 Box Fortune Oil @ 2100',
          itemText: 'Fortune Oil',
          qty: 2,
          unit: 'Box',
          unitRate: 2100,
          spokenAmount: 4200,
        },
      ],
    }));

    const gemini = new GeminiService({ apiKey: 'test-key', fetchFn: mockFetch });
    const parsed = await gemini.parseBillImage(
      {
        imageBase64: Buffer.from('fake-purchase-jpg').toString('base64'),
        mode: 'PURCHASE',
      },
      { shop, items, parties },
    );

    expect(parsed.voucherType).toBe('PURCHASE');
    expect(parsed.party?.decision).toBe('AUTO_MATCH');
    expect(parsed.party?.party?.id).toBe('party-maheshwari-traders');
    expect(parsed.draftLines[0]).toMatchObject({
      itemId: 'item-fortune-oil-1l',
      qty: 2,
      unit: 'Box',
      conversionFactor: 16,
      baseQty: 32,
      rate: 2100,
    });
  });
});

// ---------------------------------------------------------------------------
// 2. PDF Generator Unit Tests (Indian Words, Thermal, A4 GST, Kacha Slip)
// ---------------------------------------------------------------------------

describe('PDF Generator — Indian currency words, Thermal, A4 GST & Kacha Slip', () => {
  it('converts rupee amounts to formal Indian English numbering words and Indian comma format', () => {
    expect(formatIndianNumber(1950)).toBe('1,950.00');
    expect(formatIndianNumber(123456.5)).toBe('1,23,456.50');
    expect(formatIndianNumber(10000000)).toBe('1,00,00,000.00');

    expect(numberToIndianWords(0)).toBe('Rupees Zero Only');
    expect(numberToIndianWords(1950)).toBe('Rupees One Thousand Nine Hundred Fifty Only');
    expect(numberToIndianWords(125000)).toBe('Rupees One Lakh Twenty Five Thousand Only');
    expect(numberToIndianWords(10000000)).toBe('Rupees One Crore Only');
    expect(numberToIndianWords(452.5)).toBe(
      'Rupees Four Hundred Fifty Two and Fifty Paise Only',
    );
    expect(numberToIndianWords(1.05)).toBe('Rupees One and Five Paise Only');
  });

  it('generates valid %PDF- buffers for Thermal, A4 (Regular/Inter-State/Composition), and Kacha Slip', async () => {
    const repo = new MemoryRepository();
    const shop = await seedDemoKiranaShop(repo);
    const items = await repo.listStockItems(shop.id);

    const calc = calculateGstInvoice(
      [
        {
          itemId: 'item-fortune-oil-1l',
          itemName: 'Fortune Refined Soyabean Oil 1L',
          tallyItemName: 'Fortune Soyabean Oil 1L',
          hsnCode: '1507',
          qty: 2,
          unit: 'Ltr',
          conversionFactor: 1,
          baseUnit: 'Ltr',
          baseQty: 2,
          rate: 145,
          isTaxInclusive: true,
          gstSlab: 5,
        },
        {
          itemId: 'item-lux-soap',
          itemName: 'Lux International Soap 100g',
          tallyItemName: 'Lux Soap 100g',
          hsnCode: '3401',
          qty: 1,
          unit: 'Box',
          conversionFactor: 12,
          baseUnit: 'Pcs',
          baseQty: 12,
          rate: 220,
          isTaxInclusive: true,
          gstSlab: 18,
        },
      ],
      { gstMode: 'REGULAR', shopStateCode: shop.stateCode, partyStateCode: '08' },
    );

    const invoice: FinalizedInvoice = {
      id: 'inv-test-1',
      shopId: shop.id,
      channel: 'WHATSAPP_BOT',
      invoiceSeries: 'W',
      invoiceNumber: '26-27/W-0001',
      financialYear: '26-27',
      voucherType: 'SALES',
      invoiceDate: '2026-11-29',
      partyId: 'party-ramesh-sharma',
      partyName: 'Ramesh Sharma',
      tallyPartyName: 'Ramesh Sharma',
      partyGstin: '08AABCR1234C1Z2',
      partyStateCode: '08',
      paymentMode: 'CREDIT',
      lines: calc.lines,
      gstSummary: calc.gstSummary,
      hsnSummary: calc.hsnSummary,
      totalTaxableValue: calc.totalTaxableValue,
      totalCgst: calc.totalCgst,
      totalSgst: calc.totalSgst,
      totalIgst: calc.totalIgst,
      roundOff: calc.roundOff,
      grandTotal: calc.grandTotal,
      narration: 'WhatsApp voice bill',
      clientEventId: 'evt-1',
      tallyGuid: 'guid-1',
      createdAt: new Date().toISOString(),
    };

    const assertValidPdf = (buf: Buffer) => {
      expect(Buffer.isBuffer(buf)).toBe(true);
      expect(buf.length).toBeGreaterThan(800);
      expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(buf.subarray(buf.length - 32).toString('ascii')).toContain('%%EOF');
    };

    // 1. Thermal Receipt PDF
    const thermal = await generateThermalReceiptPdf(shop, invoice);
    assertValidPdf(thermal);

    // 2. Formal A4 Regular GST Invoice PDF
    const a4Regular = await generateA4GstInvoicePdf(shop, invoice);
    assertValidPdf(a4Regular);

    // 3. Formal A4 Composition Bill of Supply PDF
    const compShop: Shop = { ...shop, gstMode: 'COMPOSITION' };
    const a4Comp = await generateA4GstInvoicePdf(compShop, {
      ...invoice,
      totalCgst: 0,
      totalSgst: 0,
      totalIgst: 0,
    });
    assertValidPdf(a4Comp);

    // 4. Inter-state IGST A4 Invoice PDF
    const igstCalc = calculateGstInvoice(
      [
        {
          itemId: 'item-saras-ghee-500ml',
          itemName: 'Saras Desi Ghee 500ml',
          hsnCode: '0405',
          qty: 5,
          unit: 'Pkt',
          rate: 390,
          isTaxInclusive: true,
          gstSlab: 12,
        },
      ],
      { gstMode: 'REGULAR', shopStateCode: '08', partyStateCode: '24' },
    );
    const a4Igst = await generateA4GstInvoicePdf(shop, {
      ...invoice,
      partyName: 'Maheshwari Wholesale Traders',
      partyStateCode: '24',
      partyGstin: '24AABCM5678D1Z8',
      lines: igstCalc.lines,
      gstSummary: igstCalc.gstSummary,
      hsnSummary: igstCalc.hsnSummary,
      totalTaxableValue: igstCalc.totalTaxableValue,
      totalCgst: igstCalc.totalCgst,
      totalSgst: igstCalc.totalSgst,
      totalIgst: igstCalc.totalIgst,
      roundOff: igstCalc.roundOff,
      grandTotal: igstCalc.grandTotal,
    });
    assertValidPdf(a4Igst);

    // 4b. GST 2.0 40% slab (aerated drinks): intra-state CGST 20 + SGST 20 and inter-state IGST 40
    const slab40Lines = [
      {
        itemId: 'item-thums-up',
        itemName: 'Thums Up 750ml',
        hsnCode: '2202',
        qty: 2,
        unit: 'Btl',
        rate: 140,
        isTaxInclusive: true,
        gstSlab: 40 as const,
      },
    ];
    const slab40Intra = calculateGstInvoice(slab40Lines, {
      gstMode: 'REGULAR',
      shopStateCode: '08',
      partyStateCode: '08',
    });
    expect(slab40Intra.lines[0]).toMatchObject({ cgstRate: 20, sgstRate: 20, igstRate: 0 });
    const slab40Inter = calculateGstInvoice(slab40Lines, {
      gstMode: 'REGULAR',
      shopStateCode: '08',
      partyStateCode: '24',
    });
    expect(slab40Inter.lines[0]).toMatchObject({ cgstRate: 0, sgstRate: 0, igstRate: 40 });
    for (const calc of [slab40Intra, slab40Inter]) {
      const withSlab40 = {
        ...invoice,
        partyStateCode: calc.resolvedPartyStateCode,
        lines: calc.lines,
        gstSummary: calc.gstSummary,
        hsnSummary: calc.hsnSummary,
        totalTaxableValue: calc.totalTaxableValue,
        totalCgst: calc.totalCgst,
        totalSgst: calc.totalSgst,
        totalIgst: calc.totalIgst,
        roundOff: calc.roundOff,
        grandTotal: calc.grandTotal,
      };
      assertValidPdf(await generateA4GstInvoicePdf(shop, withSlab40));
      assertValidPdf(await generateThermalReceiptPdf(shop, withSlab40));
    }

    // 5. Kacha Slip PDF (with KachaBillResult AND fallback without)
    const kachaResult = reconcileKachaBillLines(
      [
        { rawText: 'forchun tel 290', itemText: 'forchun tel', amount: 290 },
        { rawText: '220', amount: 220 },
      ],
      items,
    );
    const draft: DraftBill = {
      id: 'draft-kacha-1',
      shopId: shop.id,
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-11-29',
      paymentMode: 'CASH',
      lines: [],
      status: 'PENDING_CLARIFICATION',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const kachaPdf = await generateKachaSlipPdf(shop, draft, kachaResult);
    assertValidPdf(kachaPdf);

    const kachaFallbackPdf = await generateKachaSlipPdf(shop, {
      ...draft,
      lines: [
        {
          itemId: 'item-tata-salt-1kg',
          itemName: 'Tata Iodized Salt 1Kg',
          qty: 2,
          unit: 'Pkt',
          rate: 28,
          isTaxInclusive: true,
          gstSlab: 0,
        },
      ],
    });
    assertValidPdf(kachaFallbackPdf);
  });
});

// ---------------------------------------------------------------------------
// 3. Full Server Integration: AI Routes, WhatsApp Bot & PDF Routes
// ---------------------------------------------------------------------------

describe('Full Server Integration — AI Routes, WhatsApp Webhook Bot & PDF Routes', () => {
  const VERIFY_TOKEN = 'test-verify-secret-123';
  const APP_SECRET = 'test-meta-app-secret-456';

  it('verifies Meta webhook subscription challenge and HMAC-SHA256 signatures (valid & invalid)', async () => {
    // Unit verification helpers
    expect(
      verifyWebhookSubscription(
        { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': 'ch_99' },
        VERIFY_TOKEN,
      ),
    ).toEqual({ ok: true, challenge: 'ch_99' });
    expect(
      verifyWebhookSubscription(
        { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'ch_99' },
        VERIFY_TOKEN,
      ).ok,
    ).toBe(false);

    const sampleBody = '{"hello":"kiran"}';
    const validSig = computeWhatsappSignature(sampleBody, APP_SECRET);
    expect(verifyWhatsappSignature(sampleBody, validSig, APP_SECRET)).toBe(true);
    expect(verifyWhatsappSignature(sampleBody, 'sha256=deadbeef', APP_SECRET)).toBe(false);
    expect(verifyWhatsappSignature(sampleBody, undefined, APP_SECRET)).toBe(false);

    const { app } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        whatsappVerifyToken: VERIFY_TOKEN,
        whatsappAppSecret: APP_SECRET,
      },
      whatsappTransport: new MockWhatsappTransport(),
      logger: false,
    });
    await app.ready();

    try {
      // GET /webhooks/whatsapp — valid challenge
      const okGet = await app.inject({
        method: 'GET',
        url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345678`,
      });
      expect(okGet.statusCode).toBe(200);
      expect(okGet.body).toBe('12345678');

      // GET /webhooks/whatsapp — invalid token
      const badGet = await app.inject({
        method: 'GET',
        url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345678`,
      });
      expect(badGet.statusCode).toBe(403);

      // POST /webhooks/whatsapp — missing signature -> 401
      const rawJson = JSON.stringify(buildWebhookPayload({ from: '+910000000000', type: 'text', text: { body: 'hi' } }));
      const noSig = await app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: { 'content-type': 'application/json' },
        payload: rawJson,
      });
      expect(noSig.statusCode).toBe(401);

      // POST /webhooks/whatsapp — wrong signature -> 401
      const badSig = await app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
        },
        payload: rawJson,
      });
      expect(badSig.statusCode).toBe(401);

      // POST /webhooks/whatsapp — valid signature from unauthorized phone -> 200 & polite reply
      const okSig = await app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': computeWhatsappSignature(rawJson, APP_SECRET),
        },
        payload: rawJson,
      });
      expect(okSig.statusCode).toBe(200);
      expect(okSig.json().events[0].action).toBe('UNAUTHORIZED');
    } finally {
      await app.close();
    }
  });

  it('runs full WhatsApp flow: Voice -> Clarify Party -> Tap Button -> Auto-Learn Alias -> Confirm FY/W-0001 + PDF + Race Safety', async () => {
    const transport = new MockWhatsappTransport();
    transport.mediaMap.set('media-voice-1', {
      buffer: Buffer.from('ogg-voice-bytes'),
      mimeType: 'audio/ogg',
    });
    transport.mediaMap.set('media-kacha-1', {
      buffer: Buffer.from('jpeg-kacha-bytes'),
      mimeType: 'image/jpeg',
    });

    let geminiCallCount = 0;
    const mockFetch = createMockGeminiFetch((_url, body) => {
      geminiCallCount += 1;
      const parts = (
        body['contents'] as Array<{ parts: Array<{ text?: string }> }>
      )[0]?.parts;
      const prompt = parts?.[0]?.text ?? '';

      if (prompt.includes('KACHA BILL')) {
        return {
          transcript: 'forchun tel 290\n50',
          voucherType: 'SALES',
          paymentMode: 'CASH',
          partyText: null,
          lines: [
            { rawText: 'forchun tel 290', itemText: 'forchun tel', spokenAmount: 290 },
            { rawText: '50', itemText: null, spokenAmount: 50 },
          ],
        };
      }

      // Voice note: 2 Fortune Oil + 1 Box Lux + ambiguous "shrma ji ra khata mein"
      return {
        transcript: '2 forchun tel aur 1 box lux, shrma ji ra khata mein',
        voucherType: 'SALES',
        paymentMode: 'CREDIT',
        partyText: 'shrma ji',
        lines: [
          { rawText: '2 forchun tel', itemText: 'forchun tel', qty: 2, unit: 'Ltr' },
          { rawText: '1 box lux', itemText: 'lux', qty: 1, unit: 'Box' },
        ],
      };
    });

    const { app, ctx } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        geminiApiKey: 'mock-gemini-key',
        whatsappVerifyToken: VERIFY_TOKEN,
        whatsappAppSecret: APP_SECRET,
      },
      fetchImpl: mockFetch,
      whatsappTransport: transport,
      logger: false,
    });
    await app.ready();

    const postSignedWebhook = async (message: Record<string, unknown>) => {
      const raw = JSON.stringify(buildWebhookPayload(message));
      return app.inject({
        method: 'POST',
        url: '/webhooks/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': computeWhatsappSignature(raw, APP_SECRET),
        },
        payload: raw,
      });
    };

    try {
      // Step 1: Inbound WhatsApp voice note from authorized shop phone
      const voiceRes = await postSignedWebhook({
        id: 'wamid-1',
        from: DEMO_OWNER_PHONE,
        type: 'audio',
        audio: { id: 'media-voice-1', mime_type: 'audio/ogg' },
      });
      expect(voiceRes.statusCode).toBe(200);
      expect(geminiCallCount).toBe(1);
      const voiceEvent = voiceRes.json().events[0];
      expect(voiceEvent.action).toBe('VOICE_DRAFT');
      const draftId = voiceEvent.draftId as string;
      expect(draftId).toBeTruthy();

      // Bot should have sent interactive buttons asking to clarify "shrma ji"
      const clarifyMsg = transport.sent.at(-1)!;
      expect(clarifyMsg.kind).toBe('buttons');
      expect(clarifyMsg.body).toContain('shrma ji');
      expect(clarifyMsg.buttons?.map((b) => b.id)).toEqual(
        expect.arrayContaining([
          `pick_party:${draftId}:party-ramesh-sharma`,
          `pick_party:${draftId}:party-suresh-sharma`,
        ]),
      );

      // Step 2: Owner taps "Ramesh Sharma" button -> auto-learns "shrma ji" alias!
      const pickRes = await postSignedWebhook({
        id: 'wamid-2',
        from: DEMO_OWNER_PHONE,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: {
            id: `pick_party:${draftId}:party-ramesh-sharma`,
            title: 'Ramesh Sharma',
          },
        },
      });
      expect(pickRes.statusCode).toBe(200);
      expect(pickRes.json().events[0]).toMatchObject({
        action: 'PICK_PARTY',
        draftId,
        learnedAlias: {
          entityType: 'PARTY',
          entityId: 'party-ramesh-sharma',
          alias: 'shrma ji',
        },
      });

      // Verify permanent alias persisted in shop's Dukaan Dictionary
      const rameshAfter = await ctx.catalogService.getParty(
        DEMO_SHOP_ID,
        'party-ramesh-sharma',
      );
      expect(rameshAfter.aliases).toContain('shrma ji');

      // Bot should now offer Confirm Pakka Bill button
      const readyMsg = transport.sent.at(-1)!;
      expect(readyMsg.kind).toBe('buttons');
      expect(readyMsg.buttons?.some((b) => b.id === `confirm:${draftId}`)).toBe(true);

      // Step 3: Owner taps "Confirm Pakka Bill" -> atomic FY/W-0001 invoice + PDF dispatch + base-unit stock deduction!
      const stockBeforeOil = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-fortune-oil-1l')
      ).currentStock;
      const stockBeforeLux = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-lux-soap')
      ).currentStock;

      const confirmRes = await postSignedWebhook({
        id: 'wamid-3',
        from: DEMO_OWNER_PHONE,
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: `confirm:${draftId}`, title: 'Confirm Pakka Bill' },
        },
      });
      expect(confirmRes.statusCode).toBe(200);
      const confirmEvent = confirmRes.json().events[0];
      const expectedFy = getIndianFinancialYear(new Date());
      expect(confirmEvent.action).toBe('CONFIRM_DRAFT');
      expect(confirmEvent.invoiceNumber).toBe(`${expectedFy}/W-0001`);

      // Verify PDF was generated & dispatched via WhatsApp transport
      const pdfMsg = transport.sent.at(-1)!;
      expect(pdfMsg.kind).toBe('document');
      expect(pdfMsg.pdfBuffer?.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(pdfMsg.caption).toContain(`${expectedFy}/W-0001`);

      // Verify base-unit stock deductions: 2 Ltr Fortune Oil & 12 Pcs Lux Soap (1 Box = 12 Pcs!)
      const stockAfterOil = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-fortune-oil-1l')
      ).currentStock;
      const stockAfterLux = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-lux-soap')
      ).currentStock;
      expect(stockAfterOil).toBe(stockBeforeOil - 2);
      expect(stockAfterLux).toBe(stockBeforeLux - 12);

      // Step 4: Concurrent double-confirm race safety on a second WhatsApp draft!
      const draft2 = await ctx.billingService.createDraft(DEMO_SHOP_ID, {
        channel: 'WHATSAPP_BOT',
        voucherType: 'SALES',
        invoiceDate: new Date().toISOString().slice(0, 10),
        paymentMode: 'CASH',
        lines: [
          {
            itemId: 'item-tata-salt-1kg',
            itemName: 'Tata Iodized Salt 1Kg',
            qty: 2,
            unit: 'Pkt',
            rate: 28,
            isTaxInclusive: true,
            gstSlab: 0,
          },
        ],
        status: 'READY',
        sourcePhone: DEMO_OWNER_PHONE,
      });

      const saltBefore = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-tata-salt-1kg')
      ).currentStock;

      const [r1, r2] = await Promise.all([
        postSignedWebhook({
          id: 'wamid-race-1',
          from: DEMO_OWNER_PHONE,
          type: 'interactive',
          interactive: {
            type: 'button_reply',
            button_reply: { id: `confirm:${draft2.id}`, title: 'Confirm Pakka Bill' },
          },
        }),
        postSignedWebhook({
          id: 'wamid-race-2',
          from: DEMO_OWNER_PHONE,
          type: 'interactive',
          interactive: {
            type: 'button_reply',
            button_reply: { id: `confirm:${draft2.id}`, title: 'Confirm Pakka Bill' },
          },
        }),
      ]);

      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      const actions = [r1.json().events[0].action, r2.json().events[0].action].sort();
      expect(actions).toEqual(['ALREADY_FINALIZED', 'CONFIRM_DRAFT']);

      // Only 1 invoice created for draft2 (W-0002) and salt stock dropped once (-2, not -4)!
      const invoices = await ctx.billingService.listInvoices(DEMO_SHOP_ID);
      expect(invoices.filter((inv) => inv.invoiceSeries === 'W')).toHaveLength(2);
      const saltAfter = (
        await ctx.catalogService.getItem(DEMO_SHOP_ID, 'item-tata-salt-1kg')
      ).currentStock;
      expect(saltAfter).toBe(saltBefore - 2);

      // Step 5: WhatsApp Kacha Bill image -> immediate instant total reply (290 + 50 = 340)
      const imgRes = await postSignedWebhook({
        id: 'wamid-kacha-1',
        from: DEMO_OWNER_PHONE,
        type: 'image',
        image: { id: 'media-kacha-1', mime_type: 'image/jpeg' },
      });
      expect(imgRes.statusCode).toBe(200);
      expect(imgRes.json().events[0].action).toBe('IMAGE_DRAFT');
      const kachaReply = transport.sent.at(-1)!;
      expect(kachaReply.body).toContain('340.00');
    } finally {
      await app.close();
    }
  });

  it('protects AI routes by role (403 for Read-Only Staff) and serves Thermal/A4/Kacha PDFs to both roles', async () => {
    const { app } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        geminiApiKey: undefined, // exercise offline dev fallback
      },
      logger: false,
    });
    await app.ready();

    try {
      const counterToken = await loginToApp(app, 'counter-ai-1', 'PRIMARY_COUNTER');
      const staffToken = await loginToApp(app, 'staff-ai-1', 'READ_ONLY_STAFF');
      const base = `/api/shops/${DEMO_SHOP_ID}`;

      // Staff cannot call AI write routes -> 403
      const staffVoice = await app.inject({
        method: 'POST',
        url: `${base}/ai/parse-voice`,
        headers: { authorization: `Bearer ${staffToken}` },
        payload: { text: '2 forchun tel' },
      });
      expect(staffVoice.statusCode).toBe(403);
      expect(staffVoice.json().code).toBe('READ_ONLY_STAFF_FORBIDDEN');

      // Primary Counter parses voice text -> creates COUNTER_APP draft
      const voiceRes = await app.inject({
        method: 'POST',
        url: `${base}/ai/parse-voice`,
        headers: { authorization: `Bearer ${counterToken}` },
        payload: { text: '2 forchun tel, item A 1950' },
      });
      expect(voiceRes.statusCode).toBe(201);
      const voiceBody = voiceRes.json();
      expect(voiceBody.draft.channel).toBe('COUNTER_APP');
      expect(voiceBody.draft.lines).toHaveLength(2);
      expect(voiceBody.parsed.draftLines[1]).toMatchObject({
        itemId: 'item-saras-ghee-500ml',
        qty: 5,
      });

      // Confirm draft -> fetch both Thermal and A4 PDFs as Read-Only Staff!
      const confirmed = await app.inject({
        method: 'POST',
        url: `${base}/drafts/${voiceBody.draft.id}/confirm`,
        headers: { authorization: `Bearer ${counterToken}` },
        payload: {},
      });
      expect(confirmed.statusCode).toBe(200);
      const invoiceId = confirmed.json().invoice.id as string;

      const thermalPdf = await app.inject({
        method: 'GET',
        url: `${base}/invoices/${invoiceId}/pdf?format=thermal`,
        headers: { authorization: `Bearer ${staffToken}` },
      });
      expect(thermalPdf.statusCode).toBe(200);
      expect(thermalPdf.headers['content-type']).toContain('application/pdf');
      expect(thermalPdf.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');

      const a4Pdf = await app.inject({
        method: 'GET',
        url: `${base}/invoices/${invoiceId}/pdf?format=a4`,
        headers: { authorization: `Bearer ${staffToken}` },
      });
      expect(a4Pdf.statusCode).toBe(200);
      expect(a4Pdf.headers['content-type']).toContain('application/pdf');
      expect(a4Pdf.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');

      // Invalid PDF format -> 400
      const badFormat = await app.inject({
        method: 'GET',
        url: `${base}/invoices/${invoiceId}/pdf?format=poster`,
        headers: { authorization: `Bearer ${staffToken}` },
      });
      expect(badFormat.statusCode).toBe(400);

      // Parse Kacha Bill image in offline fallback -> persists kachaBillResult -> fetch kacha-pdf as staff!
      const kachaRes = await app.inject({
        method: 'POST',
        url: `${base}/ai/parse-image`,
        headers: { authorization: `Bearer ${counterToken}` },
        payload: {
          mode: 'KACHA_BILL',
          fallbackText: 'forchun tel 290\n220\n50',
        },
      });
      expect(kachaRes.statusCode).toBe(201);
      expect(kachaRes.json().kachaBillResult.instantGrandTotal).toBe(560);
      const kachaDraftId = kachaRes.json().draft.id as string;

      const kachaPdf = await app.inject({
        method: 'GET',
        url: `${base}/drafts/${kachaDraftId}/kacha-pdf`,
        headers: { authorization: `Bearer ${staffToken}` },
      });
      expect(kachaPdf.statusCode).toBe(200);
      expect(kachaPdf.headers['content-type']).toContain('application/pdf');
      expect(kachaPdf.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    } finally {
      await app.close();
    }
  });
});

describe('photo drafts in a batch', () => {
  it('stamps batch fields, takes the capture day, suggests the usual rate and flags the line', async () => {
    let oilUnit = 'Ltr';
    const mockFetch = createMockGeminiFetch(() => ({
      transcript: 'forchun tel 2',
      voucherType: 'SALES',
      paymentMode: 'CASH',
      partyText: null,
      invoiceDate: null,
      lines: [{ rawText: 'forchun tel 2', itemText: 'forchun tel', qty: 2, unit: oilUnit }],
    }));

    const { app, ctx } = await buildServer({
      config: {
        nodeEnv: 'test',
        seedDemoShop: true,
        databaseUrl: undefined,
        geminiApiKey: 'mock-gemini-key',
      },
      fetchImpl: mockFetch,
      logger: false,
    });
    await app.ready();

    try {
      const oil = (await ctx.repo.listStockItems(DEMO_SHOP_ID)).find(
        (i) => i.id === 'item-fortune-oil-1l',
      );
      expect(oil).toBeDefined();
      oilUnit = oil!.baseUnit;
      const unitKey = oil!.baseUnit.trim().toLowerCase();
      for (const ratePaise of [10000, 10500, 11000]) {
        await ctx.repo.addPriceObservations([
          {
            id: `seed-${ratePaise}`,
            shopId: DEMO_SHOP_ID,
            itemId: oil!.id,
            canonicalKey: `seed-${oil!.id}`,
            unit: unitKey,
            ratePaise,
            qtyBase: 1,
            source: 'COUNTER',
            invoiceId: `seed-inv-${ratePaise}`,
            observedAt: '2026-11-01T00:00:00.000Z',
          },
        ]);
      }

      const counterToken = await loginToApp(app, 'batch-photo-1', 'PRIMARY_COUNTER');
      const res = await app.inject({
        method: 'POST',
        url: `/api/shops/${DEMO_SHOP_ID}/ai/parse-image`,
        headers: { authorization: `Bearer ${counterToken}` },
        payload: {
          imageBase64: Buffer.from('fake-slip-jpeg').toString('base64'),
          mimeType: 'image/jpeg',
          mode: 'ORDER',
          batchId: 'b1',
          capturedAt: '2026-12-03T18:40:00Z',
        },
      });
      expect(res.statusCode).toBe(201);
      const draft = res.json().draft;
      expect(draft.batchId).toBe('b1');
      expect(draft.inputSource).toBe('PHOTO');
      expect(draft.capturedAt).toBe('2026-12-03T18:40:00Z');
      // No date on the slip: the capture day in IST (18:40 UTC is already the next day).
      expect(draft.invoiceDate).toBe('2026-12-04');

      const line = draft.lines.find((l: { itemId: string }) => l.itemId === oil!.id);
      expect(line).toBeDefined();
      // Usual rate: median of 100, 105, 110 (rupees).
      expect(line.rate).toBe(105);
      expect(line.onPakkaBill).toBe(true);
      expect(draft.clarificationMeta.lineClarifications).toEqual([
        expect.objectContaining({ reason: 'SUGGESTED_RATE', status: 'CLARIFY' }),
      ]);
      expect(draftVerificationChecks(draft).length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });
});

describe('voice drafts in a batch', () => {
  it('makes no draft when nothing was heard, so an empty recording does not fill the batch', async () => {
    const { app } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, geminiApiKey: undefined },
      logger: false,
    });
    await app.ready();
    try {
      const counterToken = await loginToApp(app, 'batch-voice-empty', 'PRIMARY_COUNTER');
      const base = `/api/shops/${DEMO_SHOP_ID}`;
      const before = (await app.inject({ method: 'GET', url: `${base}/drafts`, headers: { authorization: `Bearer ${counterToken}` } })).json();
      const countBefore = (Array.isArray(before) ? before : before.drafts).length;

      const res = await app.inject({
        method: 'POST',
        url: `${base}/ai/parse-voice`,
        headers: { authorization: `Bearer ${counterToken}` },
        payload: { text: '...', asDraft: true, batchId: 'b-empty', capturedAt: '2026-12-01T10:00:00Z' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ draft: null, nothingHeard: true });

      const after = (await app.inject({ method: 'GET', url: `${base}/drafts`, headers: { authorization: `Bearer ${counterToken}` } })).json();
      expect((Array.isArray(after) ? after : after.drafts).length).toBe(countBefore);
    } finally {
      await app.close();
    }
  });
});
