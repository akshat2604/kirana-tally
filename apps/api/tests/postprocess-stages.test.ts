import { describe, expect, it } from 'vitest';
import { MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { GeminiService } from '../src/services/gemini.js';

/**
 * Stage-focused characterization tests for postProcessRawLines (refactor Phase 3b).
 *
 * Each case feeds one AI reply (the Gemini path, trustAiFields: true) with the raw lines that
 * exercise one stage, and asserts what that stage does today through the public parseVoiceOrder.
 * Inputs follow the shapes in tests/voice-golden/gemini/. Expectations were captured from the
 * current behaviour and must not be edited to make a refactor pass.
 */

const FIXED_DATE = '2026-12-01';

type RawLine = {
  action?: 'ADD' | 'SET' | 'REMOVE';
  itemText?: string | null;
  qty?: number | null;
  rawText: string;
  spokenAmount?: number | null;
  unit?: string | null;
  unitRate?: number | null;
  rateUnit?: string | null;
};

async function seeded() {
  const repo = new MemoryRepository();
  const shop = await seedDemoKiranaShop(repo);
  const items = await repo.listStockItems(shop.id);
  const parties = await repo.listParties(shop.id);
  const benchmarks = await repo.listGlobalPriceBenchmarks();
  return { shop, items, parties, benchmarks };
}

function fakeReply(modelOutput: unknown): typeof fetch {
  return (async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(modelOutput) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
}

async function run(lines: RawLine[], partyText: string | null = null, fillUnresolvedLines = true) {
  const ctx = await seeded();
  const gemini = new GeminiService({
    apiKey: 'test-key',
    fetchFn: fakeReply({
      invoiceDate: null,
      lines: lines.map((l) => ({ action: 'ADD', itemText: null, qty: null, spokenAmount: null, unit: null, unitRate: null, rateUnit: null, ...l })),
      partyGstin: null,
      partyText,
      paymentMode: 'CASH',
      transcript: lines.map((l) => l.rawText).join(' '),
    }),
  });
  const result = await gemini.parseVoiceOrder(
    { transcript: lines.map((l) => l.rawText).join(' '), invoiceDate: FIXED_DATE, fillUnresolvedLines },
    ctx,
  );
  return result;
}

/** Compact, comparable view of one resolved line: what the stage decided and what it billed. */
function view(result: Awaited<ReturnType<typeof run>>) {
  return {
    estimatedTotal: result.estimatedTotal,
    draftStatus: result.draftStatus,
    lines: result.lines.map((l) => ({
      action: l.action,
      status: l.status,
      clarificationType: l.clarificationType ?? null,
      reason: l.reason,
      parsedQty: l.parsedQty ?? null,
      parsedUnit: l.parsedUnit ?? null,
      spokenAmount: l.spokenAmount ?? null,
      itemId: l.draftLine?.itemId ?? null,
      qty: l.draftLine?.qty ?? null,
      unit: l.draftLine?.unit ?? null,
      rate: l.draftLine?.rate ?? null,
      overrideLineTotal: l.draftLine?.overrideLineTotal ?? null,
      isNewItem: l.isNewItem ?? false,
    })),
  };
}

describe('postProcess stage: intake and spoken rate (per-unit rate spoken with the item)', () => {
  it('a rate spoken inside the item name is a rate, not part of the name', async () => {
    const result = await run([{ itemText: 'kaju 250 gram 1000 rupaye kilo', rawText: 'kaju 250 gram 1000 rupaye kilo' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 250,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "UNKNOWN_ITEM",
            "isNewItem": true,
            "itemId": "new_kaju",
            "overrideLineTotal": null,
            "parsedQty": 0.25,
            "parsedUnit": "Kg",
            "qty": 0.25,
            "rate": 1000,
            "reason": "Spoken weight "kaju" only resembles packet item "Bikaji Aloo Bhujia 400g". Item "kaju" not found in shop catalog",
            "spokenAmount": null,
            "status": "CLARIFY",
            "unit": "Kg",
          },
        ],
      }
    `);
  });

  it('a spoken rate with an explicit unit keeps the AI unit', async () => {
    const result = await run([{ itemText: 'Maggi', qty: 3, unit: 'Pcs', unitRate: 15, rawText: 'Maggi 3 pcs 15 rupaye' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 45,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "ITEM_AMBIGUOUS",
            "isNewItem": false,
            "itemId": "item-maggi-70g",
            "overrideLineTotal": null,
            "parsedQty": 3,
            "parsedUnit": "Pcs",
            "qty": 3,
            "rate": 15,
            "reason": "Best guess for "Maggi (unit differs from the item's unit)": Matched Maggi 2-Minute Noodles 70g: 3 Pcs (3 Pkt) @ ₹15/Pcs",
            "spokenAmount": null,
            "status": "CLARIFY",
            "unit": "Pcs",
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: qty, rate and total reconcile', () => {
  it('a qty x rate that does not equal the spoken amount is flagged and keeps qty and rate', async () => {
    const result = await run([{ itemText: 'Maggi', qty: 2, unitRate: 14, spokenAmount: 120, rawText: 'Maggi 2 at 14 total 120' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 28,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "PRICING_AMBIGUOUS",
            "isNewItem": false,
            "itemId": "item-maggi-70g",
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Pkt",
            "qty": 2,
            "rate": 14,
            "reason": "said ₹120 but 2 × ₹14 = ₹28. Matched Maggi 2-Minute Noodles 70g: 2 Pkt (2 Pkt) @ ₹14/Pkt",
            "spokenAmount": 28,
            "status": "CLARIFY",
            "unit": "Pkt",
          },
        ],
      }
    `);
  });

  it('a missing qty comes from amount divided by rate', async () => {
    const result = await run([{ itemText: 'Maggi', unitRate: 14, spokenAmount: 56, rawText: 'Maggi 14 rupaye 56 rupaye' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 56,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-maggi-70g",
            "overrideLineTotal": null,
            "parsedQty": 4,
            "parsedUnit": "Pkt",
            "qty": 4,
            "rate": 14,
            "reason": "Matched Maggi 2-Minute Noodles 70g: 4 Pkt (4 Pkt) @ ₹14/Pkt",
            "spokenAmount": 56,
            "status": "AUTO_MATCH",
            "unit": "Pkt",
          },
        ],
      }
    `);
  });

  it('a price-only line with no item name is UNKNOWN and still adds its amount to the total', async () => {
    const result = await run([{ itemText: null, spokenAmount: 300, rawText: '300 rupaye' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 300,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "UNKNOWN_ITEM",
            "isNewItem": false,
            "itemId": null,
            "overrideLineTotal": null,
            "parsedQty": null,
            "parsedUnit": null,
            "qty": null,
            "rate": null,
            "reason": "Price-only entry (₹300) with no item name",
            "spokenAmount": 300,
            "status": "UNKNOWN",
            "unit": null,
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: match item and customer-not-item guards', () => {
  it('a line that is a known customer name becomes a customer suggestion, not an item', async () => {
    const result = await run([{ itemText: 'Ramesh Sharma', qty: 1, rawText: 'Ramesh Sharma' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "DRAFT",
        "estimatedTotal": 0,
        "lines": [],
      }
    `);
  });

  it('a catalog item name matches and bills at the shop price', async () => {
    const result = await run([{ itemText: 'Lux Soap', qty: 2, unit: 'Pcs', rawText: '2 Lux Soap' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 40,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-lux-soap",
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Pcs",
            "qty": 2,
            "rate": 20,
            "reason": "Matched Lux International Soap 100g: 2 Pcs (2 Pcs) @ ₹20/Pcs",
            "spokenAmount": null,
            "status": "AUTO_MATCH",
            "unit": "Pcs",
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: new item (no catalog match)', () => {
  it('an unknown item with fillUnresolved becomes a provisional new item with a check', async () => {
    const result = await run([{ itemText: 'Pyaj', qty: 2, unit: 'Kg', unitRate: 50, rawText: 'Pyaj 2 kilo 50 rupaye kilo' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 100,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "UNKNOWN_ITEM",
            "isNewItem": true,
            "itemId": "new_pyaj",
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Kg",
            "qty": 2,
            "rate": 50,
            "reason": "Item "Pyaj" not found in shop catalog",
            "spokenAmount": null,
            "status": "UNKNOWN",
            "unit": "Kg",
          },
        ],
      }
    `);
  });

  it('an unknown item without fillUnresolved stays UNKNOWN with no draft line', async () => {
    const result = await run([{ itemText: 'Pyaj', qty: 2, unit: 'Kg', rawText: 'Pyaj 2 kilo' }], null, false);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 0,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "UNKNOWN_ITEM",
            "isNewItem": false,
            "itemId": null,
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Kg",
            "qty": null,
            "rate": null,
            "reason": "Item "Pyaj" not found in shop catalog",
            "spokenAmount": null,
            "status": "UNKNOWN",
            "unit": null,
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: spoken unit and pack', () => {
  it('a unit the item does not sell in is kept as spoken and the line is checked', async () => {
    const result = await run([{ itemText: 'Aashirvaad Atta', qty: 1, unit: 'Bori', rawText: '1 bori atta' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 420,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-atta-10kg",
            "overrideLineTotal": null,
            "parsedQty": 1,
            "parsedUnit": "Bag",
            "qty": 1,
            "rate": 420,
            "reason": "Matched Aashirvaad Shudh Chakki Atta 10Kg: 1 Bag (1 Bag) @ ₹420/Bag",
            "spokenAmount": null,
            "status": "AUTO_MATCH",
            "unit": "Bag",
          },
        ],
      }
    `);
  });

  it('a spoken weight on a packet item does not auto-match the packet', async () => {
    const result = await run([{ itemText: 'Fortune Oil', qty: 2, unit: 'Kg', rawText: '2 kilo fortune oil' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "PENDING_CLARIFICATION",
        "estimatedTotal": 0,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": "UNKNOWN_ITEM",
            "isNewItem": true,
            "itemId": "new_fortune_oil",
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Kg",
            "qty": 2,
            "rate": 0,
            "reason": "Spoken weight "Fortune Oil" only resembles packet item "Fortune Refined Soyabean Oil 1L". Item "Fortune Oil" not found in shop catalog",
            "spokenAmount": null,
            "status": "CLARIFY",
            "unit": "Kg",
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: pricing by amount (path A)', () => {
  it('a loose item with a rupee amount and no qty is priced by inference', async () => {
    const result = await run([{ itemText: 'Loose Cheeni', spokenAmount: 50, rawText: 'cheeni 50 rupaye' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 50,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-cheeni-loose",
            "overrideLineTotal": 50,
            "parsedQty": 1.136,
            "parsedUnit": "Kg",
            "qty": 1.136,
            "rate": 44,
            "reason": "Matched Sugar (Loose Cheeni): Loose ₹50 ÷ ₹44/Kg = 1.136 Kg",
            "spokenAmount": 50,
            "status": "AUTO_MATCH",
            "unit": "Kg",
          },
        ],
      }
    `);
  });
});

describe('postProcess stage: explicit qty and rate (path B)', () => {
  it('a rate per the spoken unit is restated in the billed unit', async () => {
    const result = await run([{ itemText: 'Loose Cheeni', qty: 2, unit: 'Kg', unitRate: 50, rateUnit: 'Kg', rawText: '2 kilo cheeni 50 per kilo' }]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 100,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-cheeni-loose",
            "overrideLineTotal": null,
            "parsedQty": 2,
            "parsedUnit": "Kg",
            "qty": 2,
            "rate": 50,
            "reason": "Matched Sugar (Loose Cheeni): 2 Kg (2 Kg) @ ₹50/Kg",
            "spokenAmount": null,
            "status": "AUTO_MATCH",
            "unit": "Kg",
          },
        ],
      }
    `);
  });
});

describe('postProcess cross-line stages: corrections and party', () => {
  it('a later REMOVE line cancels an earlier ADD of the same item', async () => {
    const result = await run([
      { itemText: 'Maggi', qty: 2, rawText: '2 maggi' },
      { action: 'REMOVE', itemText: 'Maggi', qty: 2, rawText: 'maggi hata do' },
    ]);
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "DRAFT",
        "estimatedTotal": 0,
        "lines": [],
      }
    `);
  });

  it('a party named in the utterance is passed through with the lines', async () => {
    const result = await run([{ itemText: 'Lux Soap', qty: 1, rawText: 'Lux Soap 1' }], 'Ramesh Sharma');
    expect(view(result)).toMatchInlineSnapshot(`
      {
        "draftStatus": "READY",
        "estimatedTotal": 20,
        "lines": [
          {
            "action": "ADD",
            "clarificationType": null,
            "isNewItem": false,
            "itemId": "item-lux-soap",
            "overrideLineTotal": null,
            "parsedQty": 1,
            "parsedUnit": "Pcs",
            "qty": 1,
            "rate": 20,
            "reason": "Matched Lux International Soap 100g: 1 Pcs (1 Pcs) @ ₹20/Pcs",
            "spokenAmount": null,
            "status": "AUTO_MATCH",
            "unit": "Pcs",
          },
        ],
      }
    `);
  });
});
