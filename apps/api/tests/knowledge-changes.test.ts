import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ItemKnowledge } from '@kirana/knowledge';
import { buildServer, type BuiltServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import type { KnowledgeChangeRow } from '../src/db/adminStore.js';
import { decideChange, proposeChange, undoChange } from '../src/services/knowledgeChanges.js';
import { readUsualGst } from '../src/services/knowledge.js';
import type { StockItem } from '@kirana/shared';

let built: BuiltServer;
let app: FastifyInstance;
let counterToken = '';
const SHOP = DEMO_SHOP_ID;
const base = `/api/shops/${SHOP}`;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const todayIso = () => new Date().toISOString().slice(0, 10);

function deps() {
  return { repo: built.ctx.repo, adminStore: built.ctx.adminStore };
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
      deviceId: 'knowledge-changes-counter',
      role: 'PRIMARY_COUNTER',
      shopId: SHOP,
    },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

async function itemNamed(re: RegExp): Promise<StockItem> {
  const found = (await built.ctx.repo.listStockItems(SHOP)).find((i) => re.test(i.name));
  expect(found, `item ${re}`).toBeDefined();
  return found!;
}

async function setFlag(item: StockItem, value: boolean | undefined): Promise<void> {
  await built.ctx.repo.upsertStockItem({ ...item, onPakkaBillByDefault: value });
}

async function currentItem(id: string): Promise<StockItem> {
  return (await built.ctx.repo.getStockItem(SHOP, id))!;
}

async function changes(kind: KnowledgeChangeRow['kind'], status?: KnowledgeChangeRow['status']): Promise<KnowledgeChangeRow[]> {
  return built.ctx.adminStore.listKnowledgeChanges(
    status ? { shopId: SHOP, kind, status } : { shopId: SHOP, kind },
  );
}

/** A counter sale recorded as a kacha line (kept off the pakka bill). */
async function kachaSale(item: StockItem): Promise<void> {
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
          kachaLines: [
            { itemId: item.id, itemName: item.name, qty: 1, unit: item.baseUnit, rate: item.sellingPrice, isTaxInclusive: true, gstSlab: 0 },
          ],
        },
      ],
    },
  });
  expect(res.statusCode, res.body).toBe(200);
}

async function refresh(): Promise<void> {
  const res = await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth(counterToken) });
  expect(res.statusCode, res.body).toBe(200);
}

beforeAll(async () => {
  built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  });
  app = built.app;
  counterToken = await login();
});

afterAll(async () => {
  await app.close();
});

describe('knowledge changes: record, gate, undo, approve', () => {
  it('a refresh that would flip an item to kacha records one pending PAKKA_FLAG row and leaves the flag alone', async () => {
    const poha = await itemNamed(/poha/i);
    await setFlag(poha, true);
    for (let i = 0; i < 9; i++) await kachaSale(poha);

    await refresh();
    expect((await currentItem(poha.id)).onPakkaBillByDefault).toBe(true);
    const pending = (await changes('PAKKA_FLAG', 'PENDING_APPROVAL')).filter((r) => r.itemId === poha.id);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.after).toBe(false);
    expect(pending[0]!.before).toBe(true);

    // The same proposal again does not add a second row.
    await refresh();
    expect((await changes('PAKKA_FLAG', 'PENDING_APPROVAL')).filter((r) => r.itemId === poha.id)).toHaveLength(1);
  });

  it('approving the pending PAKKA_FLAG change applies it and marks the row APPLIED', async () => {
    const poha = await itemNamed(/poha/i);
    const pending = (await changes('PAKKA_FLAG', 'PENDING_APPROVAL')).find((r) => r.itemId === poha.id)!;
    const result = await decideChange(deps(), pending.id, 'APPROVE');
    expect(result).toEqual({ ok: true });
    expect((await currentItem(poha.id)).onPakkaBillByDefault).toBe(false);
    const row = (await changes('PAKKA_FLAG')).find((r) => r.id === pending.id)!;
    expect(row.status).toBe('APPLIED');
  });

  it('approving after the owner changed the flag by hand reports changed since, applies nothing, closes the row', async () => {
    const soap = await itemNamed(/Lux International Soap/i);
    await setFlag(soap, undefined);
    const row = await proposeChange(deps(), {
      shopId: SHOP,
      kind: 'PAKKA_FLAG',
      itemId: soap.id,
      before: null,
      after: true,
      evidence: { note: 'test' },
    });
    expect(row.status).toBe('PENDING_APPROVAL');

    // The owner edits the flag by hand after the proposal.
    await setFlag(await currentItem(soap.id), false);

    const result = await decideChange(deps(), row.id, 'APPROVE');
    expect(result).toEqual({ ok: false, code: 'CHANGED_SINCE' });
    expect((await currentItem(soap.id)).onPakkaBillByDefault).toBe(false);
    expect((await changes('PAKKA_FLAG')).find((r) => r.id === row.id)!.status).toBe('REJECTED');
  });

  it('a Verify-teach alias is applied and recorded as APPLIED ALIAS; a plain owner alias is not recorded', async () => {
    const tea = await itemNamed(/Tata Iodized Salt/i);
    const verify = await app.inject({
      method: 'POST',
      url: `${base}/items/${tea.id}/aliases`,
      headers: auth(counterToken),
      payload: { alias: 'namak wala', source: 'VERIFY' },
    });
    expect(verify.statusCode, verify.body).toBe(200);
    expect((await currentItem(tea.id)).aliases).toContain('namak wala');
    const teach = (await changes('ALIAS', 'APPLIED')).filter((r) => r.itemId === tea.id);
    expect(teach).toHaveLength(1);
    expect(teach[0]!.after).toEqual((await currentItem(tea.id)).aliases);

    const maggi = await itemNamed(/Maggi/i);
    const plain = await app.inject({
      method: 'POST',
      url: `${base}/items/${maggi.id}/aliases`,
      headers: auth(counterToken),
      payload: { alias: 'sendha maggi' },
    });
    expect(plain.statusCode, plain.body).toBe(200);
    expect((await changes('ALIAS')).filter((r) => r.itemId === maggi.id)).toHaveLength(0);
  });

  it('undo removes a taught alias and marks the row UNDONE; a second undo reports not applied', async () => {
    const tea = await itemNamed(/Tata Iodized Salt/i);
    const row = (await changes('ALIAS', 'APPLIED')).find((r) => r.itemId === tea.id && (r.after as string[]).includes('namak wala'))!;
    expect(await undoChange(deps(), row.id)).toEqual({ ok: true });
    expect((await currentItem(tea.id)).aliases).not.toContain('namak wala');
    expect((await changes('ALIAS')).find((r) => r.id === row.id)!.status).toBe('UNDONE');
    expect(await undoChange(deps(), row.id)).toEqual({ ok: false, code: 'NOT_APPLIED' });
  });

  it('undo still works after the owner re-added the same alias by hand, but not after a different change', async () => {
    const salt = await itemNamed(/Tata Iodized Salt/i);
    const post = (itemId: string, alias: string, verify: boolean) =>
      app.inject({
        method: 'POST',
        url: `${base}/items/${itemId}/aliases`,
        headers: auth(counterToken),
        payload: verify ? { alias, source: 'VERIFY' } : { alias },
      });

    await post(salt.id, 'garam namak', true);
    const sameWord = (await changes('ALIAS', 'APPLIED')).find((r) => r.itemId === salt.id && (r.after as string[]).includes('garam namak'))!;
    await post(salt.id, 'garam namak', false); // owner re-adds it by hand: the list is unchanged
    expect(await undoChange(deps(), sameWord.id)).toEqual({ ok: true });

    const maggi = await itemNamed(/Maggi/i);
    await post(maggi.id, 'chhota maggi', true);
    const other = (await changes('ALIAS', 'APPLIED')).find((r) => r.itemId === maggi.id)!;
    await post(maggi.id, 'kaala maggi', false); // the owner adds a different alias after the teach
    expect(await undoChange(deps(), other.id)).toEqual({ ok: false, code: 'CHANGED_SINCE' });
    expect((await currentItem(maggi.id)).aliases).toContain('chhota maggi');
    expect((await changes('ALIAS')).find((r) => r.id === other.id)!.status).toBe('APPLIED');
  });

  it('a shop GST suggestion is served only after the owner approves its USUAL_GST change', async () => {
    const soap = await itemNamed(/Lux International Soap/i);
    const knowledgeRow = {
      itemKey: soap.id,
      canonicalKey: `${soap.name.toLowerCase()}::${soap.baseUnit.toLowerCase()}`,
      itemName: soap.name,
      baseUnit: soap.baseUnit,
      confidence: 'HIGH',
      usualGstSlab: 18,
    } as unknown as ItemKnowledge;
    await built.ctx.repo.replaceShopKnowledge(SHOP, [knowledgeRow]);
    const lookup = () =>
      readUsualGst(built.ctx.repo, SHOP, { itemId: soap.id, itemName: soap.name, unit: soap.baseUnit }, built.ctx.adminStore);

    expect(await lookup()).toBeNull();
    const row = await proposeChange(deps(), {
      shopId: SHOP,
      kind: 'USUAL_GST',
      itemId: soap.id,
      before: null,
      after: { slab: 18 },
      evidence: {},
    });
    expect(row.status).toBe('PENDING_APPROVAL');
    expect(await lookup()).toBeNull();

    expect(await decideChange(deps(), row.id, 'APPROVE')).toEqual({ ok: true });
    expect(await lookup()).toMatchObject({ slab: 18, source: 'SHOP', confidence: 'HIGH' });
  });
});
