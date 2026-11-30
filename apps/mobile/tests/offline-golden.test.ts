import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import {
  applyVoiceLinesToCart,
  buildCartLineFromItem,
  confirmDraftLocally,
  finalizeOfflineInvoice,
  parseQuickOrderText,
  saveCartAsKachaSlipLocally,
} from '../src/store/billingLogic';
import { createDemoDrafts, createDemoSnapshot } from '../src/data/demoShop';
import type { CartLine, MobileDraft, PartyWithLive, StockItemWithLive } from '../src/types';
import type { VoiceLineResult } from '../src/services/api';

// Golden offline harness (Phase 0 of the hotspot refactor).
// Snapshots live in tests/offline-golden/*.json. They must match byte-for-byte
// after every move in billingLogic.ts. Do not regenerate them to make a refactor pass.

const FIXED_NOW = '2026-12-01T10:00:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(FIXED_NOW));
  vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

/** Runs fn and records either its value or its error message, so refusals are part of the golden output. */
function outcome<T>(fn: () => T): { ok: T } | { error: string } {
  try {
    return { ok: fn() };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Sorted-key JSON with timestamps replaced by a placeholder. */
function normalise(value: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
      );
    }
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) return '<ts>';
    return v;
  };
  return `${JSON.stringify(sorted(value), null, 2)}\n`;
}

function voiceLine(partial: Partial<VoiceLineResult> & { line?: Partial<VoiceLineResult['line']> }): VoiceLineResult {
  const { line, ...rest } = partial;
  return {
    action: 'ADD',
    isNewItem: false,
    guessed: false,
    ...rest,
    line: line as VoiceLineResult['line'],
  } as VoiceLineResult;
}

function lineFor(item: StockItemWithLive, extra: Partial<VoiceLineResult['line']> = {}) {
  return {
    itemId: item.id,
    itemName: item.name,
    tallyItemName: item.tallyName,
    qty: 2,
    unit: item.baseUnit,
    rate: 0,
    isTaxInclusive: item.isTaxInclusive,
    gstSlab: item.gstSlab,
    ...extra,
  } as VoiceLineResult['line'];
}

describe('offline golden: parseQuickOrderText', () => {
  const PHRASES = [
    '50 rs ki cheeni',
    'do kilo cheeni',
    '2 maggi, Ramesh',
    '2 maggi, for Rahul',
    '2 maggi, customer Rahul',
    '2 maggi, Suresh ji ke khate mein',
    'udhaar',
    'khata mein',
    '2 maggi, udhaar',
    '2 maggi, gpay',
    'atta 5 kilo',
    'rs 1000 kg kaju',
    '500 ml oil 2 bottle',
    'Tea',
    'maggi 200',
    'kaju 200',
    'fortune tel 2 peti',
    'forchun tel 2',
    '',
  ];

  it('matches the demo shop catalog and parties for each phrase', () => {
    const { items, parties } = demo();
    const results = Object.fromEntries(
      PHRASES.map((p) => [p, outcome(() => parseQuickOrderText(p, items, parties))]),
    );
    expect(normalise(results)).toMatchFileSnapshot('./offline-golden/parse-quick-order.json');
  });

  it('parses with no catalog and no parties (every item becomes a new item or clarification)', () => {
    const results = Object.fromEntries(
      PHRASES.slice(0, 8).map((p) => [p, outcome(() => parseQuickOrderText(p, [], []))]),
    );
    expect(normalise(results)).toMatchFileSnapshot('./offline-golden/parse-quick-order-empty-catalog.json');
  });
});

describe('offline golden: applyVoiceLinesToCart', () => {
  it('applies ADD, SET, REMOVE, new items, suggested rates and unit differences', () => {
    const { items } = demo();
    const cheeni = items.find((i) => i.isLooseItem)!;
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const atta = items.find((i) => /atta/i.test(i.name))!;
    const startCart: CartLine[] = [buildCartLineFromItem(maggi, { qty: 1 })];

    const scenarios: Record<string, VoiceLineResult[]> = {
      addMaggi: [voiceLine({ rawText: '2 maggi', line: lineFor(maggi) })],
      setMaggi: [
        voiceLine({ action: 'SET', targetItemId: maggi.id, rawText: '3 maggi', line: lineFor(maggi, { qty: 3 }) }),
      ],
      removeMaggi: [voiceLine({ action: 'REMOVE', targetItemId: maggi.id, rawText: 'maggi nahi' })],
      addLooseCheeni: [voiceLine({ rawText: '50 ki cheeni', line: lineFor(cheeni, { qty: 0.5, rate: 60 }) })],
      newItem: [
        voiceLine({
          isNewItem: true,
          rawText: 'kurkure 2',
          line: buildProvisionalInvoiceLine({ spokenName: 'kurkure', qty: 2, spokenAmount: 20 }) as VoiceLineResult['line'],
        }),
      ],
      suggestedRate: [
        voiceLine({
          targetItemId: maggi.id,
          suggestedRate: 14,
          recommendationSource: 'SHOP',
          recommendationReason: 'Shop median ₹14',
          line: lineFor(maggi),
        }),
      ],
      unitDiffers: [voiceLine({ rawText: '1 bori atta', line: lineFor(atta, { unit: 'Bag', qty: 1 }) })],
      mixed: [
        voiceLine({ rawText: '2 maggi', line: lineFor(maggi) }),
        voiceLine({ action: 'REMOVE', targetItemId: maggi.id }),
        voiceLine({ rawText: '1 atta', line: lineFor(atta, { qty: 1 }) }),
      ],
    };

    const out: Record<string, unknown> = {};
    for (const [name, lines] of Object.entries(scenarios)) {
      out[`${name}:empty`] = outcome(() => applyVoiceLinesToCart([], lines, items));
      out[`${name}:withCart`] = outcome(() => applyVoiceLinesToCart(startCart, lines, items));
    }
    expect(normalise(out)).toMatchFileSnapshot('./offline-golden/apply-voice-lines.json');
  });
});

describe('offline golden: finalizeOfflineInvoice', () => {
  it('finalizes pakka, kacha-split, credit and error carts', () => {
    const { items, parties, shop, counterSequence } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const cheeni = items.find((i) => i.isLooseItem)!;
    const atta = items.find((i) => (i.alternateUnits ?? []).length > 0)!;
    const party = parties[0] as PartyWithLive;

    const base = { role: 'PRIMARY_COUNTER' as const, shop, items, parties, counterSequence, now: FIXED_NOW };
    const scenarios: Record<string, { cart: CartLine[]; options: Parameters<typeof finalizeOfflineInvoice>[0]['options']; role?: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF' }> = {
      cashMaggi: { cart: [buildCartLineFromItem(maggi, { qty: 2 })], options: { paymentMode: 'CASH' } },
      upiPackAlt: {
        cart: [buildCartLineFromItem(atta, { qty: 2, unit: atta.alternateUnits![0]!.unit })],
        options: { paymentMode: 'UPI' },
      },
      looseRupee: { cart: [buildCartLineFromItem(cheeni, { rupeeAmount: 50 })], options: { paymentMode: 'CASH' } },
      creditWithParty: {
        cart: [buildCartLineFromItem(maggi, { qty: 1 }), buildCartLineFromItem(cheeni, { qty: 1, unit: cheeni.baseUnit })],
        options: { paymentMode: 'CREDIT', party },
      },
      kachaSplit: {
        cart: [
          buildCartLineFromItem(maggi, { qty: 1 }),
          { ...buildCartLineFromItem(cheeni, { qty: 1, unit: cheeni.baseUnit }), onPakkaBill: false },
        ],
        options: { paymentMode: 'CASH' },
      },
      emptyCart: { cart: [], options: { paymentMode: 'CASH' } },
      readOnly: { cart: [buildCartLineFromItem(maggi, { qty: 1 })], options: { paymentMode: 'CASH' }, role: 'READ_ONLY_STAFF' },
    };

    const out: Record<string, unknown> = {};
    for (const [name, s] of Object.entries(scenarios)) {
      out[name] = outcome(() =>
        finalizeOfflineInvoice({ ...base, role: s.role ?? base.role, cart: s.cart, options: s.options }),
      );
    }
    expect(normalise(out)).toMatchFileSnapshot('./offline-golden/finalize-offline-invoice.json');
  });
});

describe('offline golden: confirmDraftLocally', () => {
  it('confirms each demo draft and reports refusals for finalized, cancelled and read-only cases', () => {
    const { items, parties, shop, counterSequence } = demo();
    const drafts = createDemoDrafts(items);
    const first = drafts[0] as MobileDraft;
    const base = { shop, items, parties, drafts, counterSequence, now: FIXED_NOW };

    const out: Record<string, unknown> = {};
    for (const d of drafts) {
      out[`draft:${d.id}`] = outcome(() =>
        confirmDraftLocally({ ...base, role: 'PRIMARY_COUNTER', draft: d }),
      );
    }
    out.draftWithOverride = outcome(() =>
      confirmDraftLocally({ ...base, role: 'PRIMARY_COUNTER', draft: first, paymentModeOverride: 'UPI' }),
    );
    out.finalized = outcome(() =>
      confirmDraftLocally({ ...base, role: 'PRIMARY_COUNTER', draft: { ...first, status: 'FINALIZED' } }),
    );
    out.cancelled = outcome(() =>
      confirmDraftLocally({ ...base, role: 'PRIMARY_COUNTER', draft: { ...first, status: 'CANCELLED' } }),
    );
    out.readOnly = outcome(() => confirmDraftLocally({ ...base, role: 'READ_ONLY_STAFF', draft: first }));

    expect(normalise(out)).toMatchFileSnapshot('./offline-golden/confirm-draft-locally.json');
  });
});

describe('offline golden: saveCartAsKachaSlipLocally', () => {
  it('saves kacha slips with and without stock deduction, and refuses an empty cart', () => {
    const { items, parties, shop } = demo();
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const cheeni = items.find((i) => i.isLooseItem)!;
    const cart = [buildCartLineFromItem(cheeni, { qty: 2, unit: cheeni.baseUnit }), buildCartLineFromItem(maggi, { qty: 3 })];
    const base = { role: 'PRIMARY_COUNTER' as const, shop, items, now: FIXED_NOW };

    const out: Record<string, unknown> = {
      cash: outcome(() => saveCartAsKachaSlipLocally({ ...base, cart, paymentMode: 'CASH', deductStock: true })),
      creditNoDeduct: outcome(() =>
        saveCartAsKachaSlipLocally({
          ...base,
          cart,
          party: parties[0] as PartyWithLive,
          paymentMode: 'CREDIT',
          deductStock: false,
          narration: 'udhaar kacha',
        }),
      ),
      nullParty: outcome(() => saveCartAsKachaSlipLocally({ ...base, cart, party: null, paymentMode: 'UPI' })),
      emptyCart: outcome(() => saveCartAsKachaSlipLocally({ ...base, cart: [], paymentMode: 'CASH' })),
      readOnly: outcome(() =>
        saveCartAsKachaSlipLocally({ ...base, role: 'READ_ONLY_STAFF', cart, paymentMode: 'CASH' }),
      ),
    };
    expect(normalise(out)).toMatchFileSnapshot('./offline-golden/save-kacha-slip.json');
  });
});
