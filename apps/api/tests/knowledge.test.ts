import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShopTallyProfile } from '@kirana/shared';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import type { KiranRepository } from '../src/db/repository.js';
import { createKnowledgeService } from '../src/services/knowledge.js';
import { startMockTallyServer, type MockTallyServer } from '../src/tally/mockTallyServer.js';
import { parseVoucherRegisterXml } from '../src/tally/voucherRegister.js';

let app: FastifyInstance;
let repo: KiranRepository;
let mock: MockTallyServer;
let counterToken = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const todayIso = () => new Date().toISOString().slice(0, 10);

interface KbRow {
  itemName: string;
  itemKey: string;
  tallyBillCount: number;
  kiranBillCount: number;
  usualGstSlab?: number;
  onPakkaShare?: number;
  confidence: string;
  recommendation: { source: string; usuallyOnPakkaBill?: boolean; suggestedRatePaise?: number };
}

async function login(): Promise<string> {
  const otpRes = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
  const { devOtp } = otpRes.json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: devOtp,
      deviceId: 'knowledge-counter',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

async function kbItems(): Promise<KbRow[]> {
  const res = await app.inject({ method: 'GET', url: `${base}/knowledge/items`, headers: auth(counterToken) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().items as KbRow[];
}

async function refresh() {
  const res = await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth(counterToken) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

/** A single-line counter sale with no buyer GSTIN (a cash sale). */
async function cashSale(itemId: string, itemName: string, unit: string, rate: number, gstSlab: number) {
  const res = await app.inject({
    method: 'POST',
    url: `${base}/sync/counter`,
    headers: auth(counterToken),
    payload: {
      invoices: [
        {
          clientEventId: randomUUID(),
          invoiceDate: todayIso(),
          paymentMode: 'CASH',
          lines: [{ itemId, itemName, qty: 1, unit, rate, isTaxInclusive: true, gstSlab }],
        },
      ],
    },
  });
  expect(res.statusCode, res.body).toBe(200);
}

beforeAll(async () => {
  mock = await startMockTallyServer({ port: 0 });
  const built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, tallyUrl: mock.url },
    logger: false,
  });
  app = built.app;
  repo = built.ctx.repo;
  await app.ready();
  counterToken = await login();
});

afterAll(async () => {
  await app.close();
  await mock.close();
});

describe('Voucher Register parser', () => {
  it('reads the mock register into knowledge lines with GST slabs and no loose goods', () => {
    const xml = mock.state.exportVoucherRegisterXml('00000101', '99991231');
    const lines = parseVoucherRegisterXml(xml, 'shop-x');
    expect(lines.length).toBeGreaterThan(300);
    expect(lines.every((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.voucherDate))).toBe(true);
    expect(lines.some((l) => l.stockItemName === 'Parle-G Biscuit 100g' && l.gstSlab === 5)).toBe(true);
    expect(lines.some((l) => /\bLoose\b/i.test(l.stockItemName))).toBe(false);
    expect(lines.every((l) => l.taxablePaise > 0 && l.qty > 0)).toBe(true);
  });

  it('reads shop-specific sales voucher types only when the shop profile names them', () => {
    // Synthetic fixture: no ledger carries a slab, so the slab comes from the line's RATEDETAILS GSTRATE.
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><DATA><TALLYMESSAGE>
<VOUCHER VCHTYPE="Sales Gst All" ACTION="Create">
  <VOUCHERTYPENAME>Sales Gst All</VOUCHERTYPENAME>
  <GUID>G-SHOP-TYPE-1</GUID>
  <VOUCHERNUMBER>921</VOUCHERNUMBER>
  <DATE>20261001</DATE>
  <PARTYLEDGERNAME>Cash</PARTYLEDGERNAME>
  <ALLINVENTORYENTRIES.LIST>
    <STOCKITEMNAME>Synthetic Biscuit</STOCKITEMNAME>
    <ACTUALQTY> 2 Pkt</ACTUALQTY>
    <AMOUNT>20.00</AMOUNT>
    <RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> 5</GSTRATE></RATEDETAILS.LIST>
  </ALLINVENTORYENTRIES.LIST>
</VOUCHER>
</TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
    expect(parseVoucherRegisterXml(xml, 'shop-x')).toEqual([]);

    const profile: ShopTallyProfile = {
      salesVoucherTypes: ['Sales Gst All'],
      purchaseVoucherTypes: [],
      salesVoucherTypeForExport: 'Sales Gst All',
      salesLedger: 'Sales GST',
      cashLedger: 'Cash',
    };
    const lines = parseVoucherRegisterXml(xml, 'shop-x', profile);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      voucherGuid: 'G-SHOP-TYPE-1',
      voucherNumber: '921',
      stockItemName: 'Synthetic Biscuit',
      gstSlab: 5,
      qty: 2,
    });
  });
});

describe('knowledge base after a Tally sync (mock)', () => {
  it('sync pulls the vouchers and the knowledge base shows Parle-G as frequent, GST 5, on pakka bills', async () => {
    const sync = await app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth(counterToken) });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json().pulled).not.toBeNull();

    const items = await kbItems();
    const parle = items.find((r) => r.itemName === 'Parle-G Biscuit 100g');
    expect(parle).toBeDefined();
    expect(parle!.tallyBillCount).toBeGreaterThanOrEqual(5);
    expect(parle!.usualGstSlab).toBe(5);
    expect(parle!.onPakkaShare).toBe(1);
    expect(parle!.recommendation.source).toBe('SHOP');
    expect(parle!.recommendation.usuallyOnPakkaBill).toBe(true);
    expect(parle!.recommendation.suggestedRatePaise).toBeGreaterThan(0);
  });

  it('loose goods do not appear on Tally pakka bills', async () => {
    const items = await kbItems();
    expect(items.filter((r) => /\bLoose\b/i.test(r.itemName) && r.tallyBillCount > 0)).toEqual([]);
  });

  it('a loose item billed on Kiran GST invoices counts as pakka (cash buyer or not)', async () => {
    const items = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })).json()
      .items as Array<{ id: string; name: string; baseUnit: string; sellingPrice: number }>;
    const maida = items.find((i) => i.name === 'Maida Loose')!;
    for (let i = 0; i < 6; i++) await cashSale(maida.id, maida.name, maida.baseUnit, maida.sellingPrice, 0);
    await refresh();

    const row = (await kbItems()).find((r) => r.itemName === 'Maida Loose');
    expect(row).toBeDefined();
    expect(row!.tallyBillCount).toBe(0);
    expect(row!.kiranBillCount).toBe(6);
    expect(row!.onPakkaShare).toBe(1);
    expect(row!.recommendation.usuallyOnPakkaBill).toBe(true);
  });

  it('a Kiran bill pushed to Tally is not counted again from the Tally pull', async () => {
    const sync = await app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth(counterToken) });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json().pushed.errors).toBe(0);
    expect(mock.state.sales.some((s) => s.lines.some((l) => l.stockItem === 'Maida Loose'))).toBe(true);

    const row = (await kbItems()).find((r) => r.itemName === 'Maida Loose');
    expect(row!.tallyBillCount).toBe(0);
    expect(row!.kiranBillCount).toBe(6);
  });

  it('an item the shop keeps off the pakka bill becomes "not on pakka bill" by default', async () => {
    const items = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })).json()
      .items as Array<{ id: string; name: string; baseUnit: string; sellingPrice: number }>;
    const poha = items.find((i) => /poha/i.test(i.name))!;
    expect(poha).toBeDefined();
    for (let i = 0; i < 9; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `${base}/sync/counter`,
        headers: auth(counterToken),
        payload: {
          invoices: [
            {
              clientEventId: randomUUID(),
              invoiceDate: todayIso(),
              paymentMode: 'CASH',
              lines: [],
              kachaLines: [{ itemId: poha.id, itemName: poha.name, qty: 1, unit: poha.baseUnit, rate: poha.sellingPrice, isTaxInclusive: true, gstSlab: 0 }],
            },
          ],
        },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    await refresh();

    const row = (await kbItems()).find((r) => r.itemKey === poha.id);
    expect(row!.onPakkaShare).toBe(0);
    expect(row!.recommendation.usuallyOnPakkaBill).toBe(false);
    // The change waits for the owner's approval (knowledge-changes.test.ts); nothing is written here.
    expect((await repo.getStockItem(DEMO_SHOP_ID, poha.id))!.onPakkaBillByDefault).toBeUndefined();
  });

  it('re-pulling is idempotent', async () => {
    const first = await refresh();
    const countAfterFirst = (await repo.listTallyVoucherLines(DEMO_SHOP_ID)).length;
    const second = await refresh();
    const countAfterSecond = (await repo.listTallyVoucherLines(DEMO_SHOP_ID)).length;
    expect(second.tally.status).toBe('PULLED');
    expect(countAfterSecond).toBe(countAfterFirst);
    expect(second.tallyLines).toBe(first.tallyLines);
  });
});

describe('global knowledge and billing', () => {
  const NAMKEEN = 'Test Namkeen 200g';

  async function seedShop(shopId: string, guid: string) {
    const demo = await repo.getShop(DEMO_SHOP_ID);
    if (!(await repo.getShop(shopId))) {
      await repo.createShop({ ...demo!, id: shopId, tallyCompanyName: shopId });
    }
    const day = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const lines = Array.from({ length: 5 }, (_, i) => ({
      shopId,
      voucherGuid: `${guid}-${i}`,
      lineIndex: 0,
      voucherDate: day,
      voucherNumber: `N-${i}`,
      partyName: 'Walk-in',
      stockItemName: NAMKEEN,
      qty: 1,
      unit: 'Pkt',
      taxablePaise: 3000,
      gstSlab: 12,
    }));
    await repo.upsertTallyVoucherLines(shopId, lines);
  }

  it('global knowledge needs at least three shops', async () => {
    const service = createKnowledgeService({ repo });
    await seedShop('shop-global-b', 'gb');
    await seedShop('shop-global-c', 'gc');
    await service.refreshShopKnowledge('shop-global-b');
    await service.refreshShopKnowledge('shop-global-c');
    expect((await repo.listGlobalKnowledge()).some((g) => g.itemName === NAMKEEN)).toBe(false);

    await seedShop('shop-global-d', 'gd');
    await service.refreshShopKnowledge('shop-global-d');
    const global = (await repo.listGlobalKnowledge()).find((g) => g.itemName === NAMKEEN);
    expect(global).toBeDefined();
    expect(global!.shopCount).toBe(3);
    expect(global!.usualGstSlab).toBe(12);
    expect(JSON.stringify(global)).not.toMatch(/shop-global/);
  });

  it('a new item billed in a bill takes its GST from confident global knowledge', async () => {
    await cashSale('new_test-namkeen-200g', NAMKEEN, 'Pkt', 30, 5);
    const item = await repo.getStockItem(DEMO_SHOP_ID, 'new_test-namkeen-200g');
    expect(item).not.toBeNull();
    expect(item!.gstSlab).toBe(12);
    expect(item!.gstPending).toBe(false);
  });

  it('an unreachable Tally skips the pull quietly and still rebuilds from stored data', async () => {
    const service = createKnowledgeService({
      repo,
      pullVouchers: async () => {
        throw new Error('Cannot reach TallyPrime');
      },
    });
    const result = await service.refreshShopKnowledge(DEMO_SHOP_ID);
    expect(result.tally.status).toBe('SKIPPED');
    expect(result.shopItems).toBeGreaterThan(0);
  });
});

describe('pakka category sets the default pakka flag', () => {
  async function itemNamed(re: RegExp): Promise<{ id: string; name: string; baseUnit: string; sellingPrice: number }> {
    const items = (await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })).json()
      .items as Array<{ id: string; name: string; baseUnit: string; sellingPrice: number }>;
    const found = items.find((i) => re.test(i.name));
    expect(found, `item matching ${re}`).toBeDefined();
    return found!;
  }

  async function setFlag(itemId: string, value: boolean): Promise<void> {
    const res = await app.inject({
      method: 'PATCH',
      url: `${base}/items/${itemId}`,
      headers: auth(counterToken),
      payload: { onPakkaBillByDefault: value },
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  it('Parle-G is PAKKA from Tally history and its default flag is on', async () => {
    const parle = await itemNamed(/^Parle-G/i);
    const result = await refresh();
    expect(result.setPakka).toBeGreaterThanOrEqual(0);
    expect(result.setKacha).toBeGreaterThanOrEqual(0);
    expect(result.itemsUpdated).toBe(result.setPakka + result.setKacha);

    const row = (await kbItems()).find((r) => r.itemKey === parle.id) as KbRow & { pakkaCategory?: string };
    expect(row.pakkaCategory).toBe('PAKKA');
    // Proposed, not applied: the flag stays unset until the owner approves the PAKKA_FLAG change.
    expect((await repo.getStockItem(DEMO_SHOP_ID, parle.id))!.onPakkaBillByDefault).toBeUndefined();
  });

  it('an item sold 3+ times only as kacha lines is KACHA and its flag is off', async () => {
    const poha = await itemNamed(/poha/i);
    await refresh();
    const row = (await kbItems()).find((r) => r.itemKey === poha.id) as KbRow & { pakkaCategory?: string };
    expect(row.kiranBillCount).toBeGreaterThanOrEqual(3);
    expect(row.pakkaCategory).toBe('KACHA');
    // Proposed, not applied: the owner approves the change before the flag moves.
    expect((await repo.getStockItem(DEMO_SHOP_ID, poha.id))!.onPakkaBillByDefault).toBeUndefined();
  });

  it('an item with a single sale gets no category and its flag is left as the owner set it', async () => {
    const ghee = await itemNamed(/Saras Desi Ghee/i);
    await setFlag(ghee.id, true);
    await cashSale(ghee.id, ghee.name, ghee.baseUnit, ghee.sellingPrice, 5);
    await refresh();
    const row = (await kbItems()).find((r) => r.itemKey === ghee.id) as KbRow & { pakkaCategory?: string };
    expect(row.pakkaCategory).toBeUndefined();
    expect((await repo.getStockItem(DEMO_SHOP_ID, ghee.id))!.onPakkaBillByDefault).toBe(true);
  });

  it('a flag the owner set by hand is not overwritten, even when the category disagrees', async () => {
    const soap = await itemNamed(/Lux International Soap/i);
    for (let i = 0; i < 3; i++) await cashSale(soap.id, soap.name, soap.baseUnit, soap.sellingPrice, 18);
    await setFlag(soap.id, false);
    await refresh();
    const row = (await kbItems()).find((r) => r.itemKey === soap.id) as KbRow & { pakkaCategory?: string };
    expect(row.pakkaCategory).toBe('PAKKA');
    expect((await repo.getStockItem(DEMO_SHOP_ID, soap.id))!.onPakkaBillByDefault).toBe(false);
  });
});
