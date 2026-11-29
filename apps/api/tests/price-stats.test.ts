import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  canonicalPriceKey,
  type FinalizedInvoice,
  type InvoiceLineInput,
  type PriceObservation,
} from '@kirana/shared';
import { buildServer } from '../src/server.js';
import { BillingServiceImpl } from '../src/services/billing.js';
import {
  crossShopPriceStats,
  flagUnusualPrices,
  priceCheckForLine,
  recordInvoicePrices,
  refreshGlobalBenchmarks,
  shopPriceStats,
} from '../src/services/priceStats.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import type { KiranRepository } from '../src/db/repository.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID, seedDemoKiranaShop } from '../src/db/index.js';

const SUGAR_ID = 'item-cheeni-loose';
const SUGAR_NAME = 'Sugar (Loose Cheeni)';
const SUGAR_KEY = canonicalPriceKey(SUGAR_NAME, 'Kg');
const DAY_MS = 24 * 60 * 60 * 1000;

let repo: MemoryRepository;
let seq = 0;

/** Builds a sugar observation at a given rupee rate per Kg. */
function obs(shopId: string, rupeesPerKg: number, daysAgo = 1, itemId = SUGAR_ID): PriceObservation {
  seq += 1;
  return {
    id: `test-obs-${seq}`,
    shopId,
    itemId,
    canonicalKey: SUGAR_KEY,
    unit: 'kg',
    ratePaise: Math.round(rupeesPerKg * 100),
    qtyBase: 1,
    source: 'COUNTER',
    invoiceId: `inv-${seq}`,
    observedAt: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  };
}

function sugarLine(rate: number, overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return {
    itemId: SUGAR_ID,
    itemName: SUGAR_NAME,
    qty: 1,
    unit: 'Kg',
    rate,
    isTaxInclusive: true,
    gstSlab: 5,
    conversionFactor: 1,
    baseUnit: 'Kg',
    baseQty: 1,
    ...overrides,
  };
}

beforeEach(async () => {
  repo = new MemoryRepository();
  await seedDemoKiranaShop(repo);
});

describe('recording prices on finalize', () => {
  it('records one observation per sales line when a counter bill is synced', async () => {
    const billing = new BillingServiceImpl(repo);
    await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      {
        clientEventId: 'evt-price-1',
        invoiceDate: new Date().toISOString().slice(0, 10),
        lines: [sugarLine(44, { qty: 2, baseQty: 2 })],
      },
    ]);

    const rows = await repo.listPriceObservations({ shopId: DEMO_SHOP_ID, itemId: SUGAR_ID });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      canonicalKey: SUGAR_KEY,
      unit: 'kg',
      ratePaise: 4400, // tax-inclusive: 2 Kg at 44 = 88.00 -> 44.00 per Kg
      source: 'COUNTER',
    });
  });

  it('skips zero-rate lines and purchase vouchers', async () => {
    const invoice = {
      id: 'inv-x',
      shopId: DEMO_SHOP_ID,
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      createdAt: new Date().toISOString(),
      lines: [
        { itemId: SUGAR_ID, itemName: SUGAR_NAME, unit: 'Kg', qty: 1, baseQty: 1, rate: 0, lineTotal: 0 },
        { itemId: SUGAR_ID, itemName: SUGAR_NAME, unit: 'Kg', qty: 1, baseQty: 1, rate: 44, lineTotal: 44 },
      ],
    } as unknown as FinalizedInvoice;

    expect(await recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, invoice)).toBe(1);
    expect(
      await recordInvoicePrices(repo, { id: DEMO_SHOP_ID }, { ...invoice, voucherType: 'PURCHASE' }),
    ).toBe(0);
  });

  it('never fails the bill when the price write throws', async () => {
    repo.addPriceObservations = async () => {
      throw new Error('price table unavailable');
    };
    const billing = new BillingServiceImpl(repo);
    const results = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      {
        clientEventId: 'evt-price-fail',
        invoiceDate: new Date().toISOString().slice(0, 10),
        lines: [sugarLine(44)],
      },
    ]);
    expect(results.syncedCount).toBe(1);
    expect(results.results[0]?.invoice?.invoiceNumber).toBeTruthy();
  });
});

describe('canonical keys in the price database', () => {
  it('matches the same product written differently', () => {
    expect(canonicalPriceKey('Aashirvaad Atta 10Kg', 'Kg')).toBe(
      canonicalPriceKey('aashirvaad atta 10 kg', 'kg'),
    );
  });
});

describe('outlier detection against shop history', () => {
  beforeEach(async () => {
    const history = [43, 44, 44, 45, 44, 46, 44, 43, 45, 44];
    await repo.addPriceObservations(history.map((r, i) => obs(DEMO_SHOP_ID, r, i + 1)));
  });

  it('flags a voice guess of Rs 5000 for 1 Kg sugar', async () => {
    const check = await priceCheckForLine(repo, DEMO_SHOP_ID, sugarLine(5000));
    expect(check.outlier).toBe(true);
    expect(check.source).toBe('SHOP');
    expect(check.typicalPaise).toBe(4400);
    expect(check.reason).toContain('above');
  });

  it('flags a decimal-slip rate that is far too low', async () => {
    const check = await priceCheckForLine(repo, DEMO_SHOP_ID, sugarLine(4.4));
    expect(check.outlier).toBe(true);
  });

  it('lets a normal price through', async () => {
    const check = await priceCheckForLine(repo, DEMO_SHOP_ID, sugarLine(46));
    expect(check.outlier).toBe(false);
    expect(check.source).toBe('SHOP');
  });

  it('reports no check when there is no history at all', async () => {
    const check = await priceCheckForLine(
      repo,
      DEMO_SHOP_ID,
      sugarLine(5000, { itemId: 'new_mystery', itemName: 'Mystery Masala' }),
    );
    expect(check).toMatchObject({ outlier: false, source: 'NONE' });
  });

  it('ignores observations older than the window', async () => {
    const fresh = new MemoryRepository();
    await fresh.addPriceObservations([obs(DEMO_SHOP_ID, 44, 200), obs(DEMO_SHOP_ID, 44, 300)]);
    const stats = await shopPriceStats(fresh, DEMO_SHOP_ID, SUGAR_ID, { days: 90 });
    expect(stats.count).toBe(0);
  });
});

describe('cross-shop statistics', () => {
  it('reports nothing until at least minShops distinct shops contributed', async () => {
    await repo.addPriceObservations([
      obs('shop-a', 44),
      obs('shop-a', 45),
      obs('shop-b', 46),
    ]);
    const two = await crossShopPriceStats(repo, SUGAR_KEY);
    expect(two).toMatchObject({ reported: false, shopCount: 2, sampleCount: 3, stats: null });

    await repo.addPriceObservations([obs('shop-c', 45)]);
    const three = await crossShopPriceStats(repo, SUGAR_KEY);
    expect(three.reported).toBe(true);
    expect(three.shopCount).toBe(3);
    expect(three.stats?.medianPaise).toBe(4500);
  });

  it('does not let one high-volume shop dominate the median', async () => {
    const bigShop = Array.from({ length: 50 }, () => obs('shop-big', 60));
    await repo.addPriceObservations([
      ...bigShop,
      obs('shop-b', 44),
      obs('shop-c', 45),
      obs('shop-d', 46),
    ]);

    const cross = await crossShopPriceStats(repo, SUGAR_KEY);
    expect(cross.reported).toBe(true);
    expect(cross.shopCount).toBe(4);
    // Median of shop medians [60, 44, 45, 46] is 45.50; a pooled median would be 60.
    expect(cross.stats?.medianPaise).toBe(4550);
  });

  it('uses cross-shop history when this shop has none', async () => {
    await repo.addPriceObservations([
      obs('shop-a', 44),
      obs('shop-b', 45),
      obs('shop-c', 46),
      obs('shop-d', 44),
      obs('shop-e', 45),
    ]);
    const check = await priceCheckForLine(repo, DEMO_SHOP_ID, sugarLine(5000));
    expect(check.source).toBe('CROSS_SHOP');
    expect(check.outlier).toBe(true);
    const fine = await priceCheckForLine(repo, DEMO_SHOP_ID, sugarLine(45));
    expect(fine.outlier).toBe(false);
  });
});

describe('global benchmark refresh', () => {
  it('writes a benchmark only for keys seen in at least minShops shops', async () => {
    await repo.addPriceObservations([
      obs('shop-a', 44),
      obs('shop-b', 45),
      obs('shop-c', 46),
      { ...obs('shop-a', 60), canonicalKey: 'other sugar|kg' },
    ]);
    const written = await refreshGlobalBenchmarks(repo);
    expect(written).toBe(1);

    const bench = await repo.findGlobalPriceBenchmark({ canonicalKey: SUGAR_KEY, unit: 'kg' });
    expect(bench).toMatchObject({
      canonicalKey: SUGAR_KEY,
      unit: 'kg',
      avgSellingPrice: 45,
      minPrice: 44,
      maxPrice: 46,
      shopCount: 3,
      sampleCount: 3,
    });
  });

  it('overwrites the benchmark on a later refresh', async () => {
    await repo.addPriceObservations([obs('shop-a', 44), obs('shop-b', 44), obs('shop-c', 44)]);
    await refreshGlobalBenchmarks(repo);
    await repo.addPriceObservations([obs('shop-d', 60)]);
    await refreshGlobalBenchmarks(repo);
    const forKey = (await repo.listGlobalPriceBenchmarks()).filter(
      (b) => b.canonicalKey === SUGAR_KEY,
    );
    expect(forKey).toHaveLength(1);
    expect(forKey[0]?.shopCount).toBe(4);
  });
});

describe('benchmarks refresh after billing', () => {
  it('writes the cross-shop benchmark on finalize, with no manual refresh call', async () => {
    // Two other shops already sold sugar; the demo shop's counter bill is the third.
    await repo.addPriceObservations([obs('shop-b', 44), obs('shop-c', 46)]);
    const hasSugarBenchmark = async () =>
      (await repo.listGlobalPriceBenchmarks()).some((b) => b.canonicalKey === SUGAR_KEY);
    expect(await hasSugarBenchmark()).toBe(false);

    const billing = new BillingServiceImpl(repo);
    const results = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      {
        clientEventId: 'evt-bench-1',
        invoiceDate: new Date().toISOString().slice(0, 10),
        lines: [sugarLine(45)],
      },
    ]);
    expect(results.syncedCount).toBe(1);

    const bench = (await repo.listGlobalPriceBenchmarks()).find((b) => b.canonicalKey === SUGAR_KEY);
    expect(bench).toMatchObject({ unit: 'kg', shopCount: 3, sampleCount: 3, avgSellingPrice: 45 });
  });

  it('never fails the bill when the benchmark refresh throws', async () => {
    repo.listPriceObservations = async () => {
      throw new Error('benchmark source unavailable');
    };
    const billing = new BillingServiceImpl(repo);
    const results = await billing.syncCounterInvoices(DEMO_SHOP_ID, [
      {
        clientEventId: 'evt-bench-fail',
        invoiceDate: new Date().toISOString().slice(0, 10),
        lines: [sugarLine(44)],
      },
    ]);
    expect(results.syncedCount).toBe(1);
    expect(results.results[0]?.invoice?.invoiceNumber).toBeTruthy();
  });
});

describe('GET /api/shops/:shopId/items/:itemId/price-stats', () => {
  let app: FastifyInstance;
  let serverRepo: KiranRepository;
  let token = '';
  const base = `/api/shops/${DEMO_SHOP_ID}`;

  beforeAll(async () => {
    let ctx;
    ({ app, ctx } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
      logger: false,
    }));
    serverRepo = ctx.repo;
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
        deviceId: 'price-counter',
        role: 'PRIMARY_COUNTER',
        shopId: DEMO_SHOP_ID,
      },
    });
    token = verify.json().token as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('shows shop stats in rupees after a bill is synced through the API', async () => {
    const auth = { authorization: `Bearer ${token}` };
    const sync = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth,
      payload: {
        invoices: [
          {
            clientEventId: 'api-price-1',
            invoiceDate: new Date().toISOString().slice(0, 10),
            lines: [sugarLine(44)],
          },
        ],
      },
    });
    expect(sync.statusCode).toBe(200);

    const res = await app.inject({
      method: 'GET',
      url: `${base}/items/${SUGAR_ID}/price-stats`,
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.shop).toMatchObject({ count: 1, medianRupees: 44 });
    expect(body.crossShop).toMatchObject({ reported: false, shopCount: 1, stats: null });
  });

  it('a voice line with an unusual price is billed but marked to check', async () => {
    const auth = { authorization: `Bearer ${token}` };
    const today = new Date().toISOString().slice(0, 10);
    const sync = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth,
      payload: {
        invoices: [43, 44, 45, 44, 44].map((rate, i) => ({
          clientEventId: `api-price-hist-${i}`,
          invoiceDate: today,
          lines: [sugarLine(rate)],
        })),
      },
    });
    expect(sync.statusCode).toBe(200);

    // The voice route runs every parsed line through flagUnusualPrices.
    const voice = await app.inject({
      method: 'POST',
      url: `${base}/ai/parse-voice`,
      headers: auth,
      payload: { text: 'cheeni 2 kilo' },
    });
    expect(voice.json().parsed.lines[0].status).toBe('AUTO_MATCH');

    const line = (rate: number): { status: string; draftLine: InvoiceLineInput; reason?: string } => ({
      status: 'AUTO_MATCH',
      draftLine: sugarLine(rate),
    });
    const [odd, normal] = await flagUnusualPrices(serverRepo, DEMO_SHOP_ID, [line(2500), line(44)]);
    expect(odd).toMatchObject({ status: 'CLARIFY', clarificationType: 'PRICING_AMBIGUOUS' });
    expect(odd?.reason).toMatch(/Unusual price/);
    expect(normal?.status).toBe('AUTO_MATCH');
  });

  it('requires a shop login', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/items/${SUGAR_ID}/price-stats` });
    expect(res.statusCode).toBe(401);
  });
});
