import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { canonicalPriceKey, suggestKiranaHsnGst } from '@kirana/shared';
import type { GlobalItemKnowledge } from '@kirana/knowledge';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { draftVerificationChecks, resolveDraftLineGst } from '../src/services/billing.js';
import { decideChange, proposeChange } from '../src/services/knowledgeChanges.js';

let app: FastifyInstance;
let repo: Awaited<ReturnType<typeof buildServer>>['ctx']['repo'];
let adminStore: Awaited<ReturnType<typeof buildServer>>['ctx']['adminStore'];
let token: string;

const base = `/api/shops/${DEMO_SHOP_ID}`;

async function login(deviceId: string): Promise<string> {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  const { devOtp } = otpRes.json() as { devOtp: string };
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId, role: 'PRIMARY_COUNTER' },
  });
  return verify.json().token as string;
}

const headers = () => ({ authorization: `Bearer ${token}` });

function line(itemId: string, itemName: string, unit: string, gstSlab: 0 | 5 | 12 | 18 | 28 | 40) {
  return { itemId, itemName, qty: 2, unit, rate: 100, isTaxInclusive: true, gstSlab };
}

async function createDraft(lines: ReturnType<typeof line>[]) {
  const res = await app.inject({
    method: 'POST',
    url: `${base}/drafts`,
    headers: headers(),
    payload: {
      channel: 'COUNTER_APP',
      voucherType: 'SALES',
      invoiceDate: '2026-11-29',
      paymentMode: 'CASH',
      lines,
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().draft as {
    id: string;
    lines: Array<{ gstSlab: number; gstSource: string; gstApproved: boolean }>;
  };
}

async function confirm(draftId: string) {
  return app.inject({
    method: 'POST',
    url: `${base}/drafts/${draftId}/confirm`,
    headers: headers(),
    payload: {},
  });
}

beforeAll(async () => {
  const built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  });
  app = built.app;
  repo = built.ctx.repo;
  adminStore = built.ctx.adminStore;
  await app.ready();
  token = await login('draft-gst-1');
});

afterAll(async () => {
  await app.close();
});

describe('draft line GST source and approval', () => {
  it('a catalog item with its own GST is ITEM and approved', async () => {
    const draft = await createDraft([line('item-lux-soap', 'Lux International Soap 100g', 'Box', 18)]);
    const res = await app.inject({ method: 'GET', url: `${base}/drafts/${draft.id}`, headers: headers() });
    const got = res.json().draft.lines[0];
    expect(got.gstSource).toBe('ITEM');
    expect(got.gstApproved).toBe(true);
    expect(got.gstSlab).toBe(18);
  });

  it('a new item with no knowledge gets a SUGGESTED rate from the HSN table, not approved', async () => {
    const name = 'Chana Dal Packet';
    const hsn = suggestKiranaHsnGst(name);
    expect(hsn).not.toBeNull();
    const draft = await createDraft([line('new_chana_dal_packet', name, 'Pkt', 5)]);
    const got = draft.lines[0]!;
    expect(got.gstSource).toBe('SUGGESTED');
    expect(got.gstSlab).toBe(hsn!.gstSlab);
    expect(got.gstApproved).toBe(false);
  });

  it('a new item nothing knows is UNKNOWN and not approved', async () => {
    const draft = await createDraft([line('new_zorblax_widget', 'Zorblax Widget', 'Pcs', 18)]);
    const got = draft.lines[0]!;
    expect(suggestKiranaHsnGst('Zorblax Widget')).toBeNull();
    expect(got.gstSource).toBe('UNKNOWN');
    expect(got.gstApproved).toBe(false);
    expect(got.gstSlab).toBe(18);
  });

  it('a new item with MEDIUM+ cross-shop knowledge is KNOWLEDGE with the usual GST', async () => {
    const seeded: GlobalItemKnowledge = {
      canonicalKey: canonicalPriceKey('Glorp Snack', 'Pcs'),
      itemName: 'Glorp Snack',
      baseUnit: 'Pcs',
      shopCount: 4,
      sampleCount: 12,
      medianRatePaise: 1000,
      usualGstSlab: 12,
      confidence: 'MEDIUM',
      updatedAt: new Date().toISOString(),
    };
    await repo.replaceGlobalKnowledge([seeded]);
    // The cross-shop usual GST is only served once the owner has approved it.
    const unapproved = await createDraft([line('new_glorp_snack', 'Glorp Snack', 'Pcs', 5)]);
    expect(unapproved.lines[0]!.gstSource).not.toBe('KNOWLEDGE');
    const proposal = await proposeChange(
      { repo, adminStore },
      { shopId: null, kind: 'USUAL_GST', itemId: seeded.canonicalKey, before: null, after: { slab: 12 }, evidence: {} },
    );
    expect(await decideChange({ repo, adminStore }, proposal.id, 'APPROVE')).toEqual({ ok: true });
    const draft = await createDraft([line('new_glorp_snack', 'Glorp Snack', 'Pcs', 5)]);
    const got = draft.lines[0]!;
    expect(got.gstSource).toBe('KNOWLEDGE');
    expect(got.gstSlab).toBe(12);
    expect(got.gstApproved).toBe(false);
  });

  it('confirm is blocked until every unapproved GST line is approved, then approval lets it through', async () => {
    const draft = await createDraft([
      line('item-lux-soap', 'Lux International Soap 100g', 'Box', 18),
      line('new_zorblax_widget', 'Zorblax Widget', 'Pcs', 18),
    ]);

    const blocked = await confirm(draft.id);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe('DRAFT_NEEDS_VERIFICATION');
    expect(blocked.json().details.checks).toContain('GST not approved: Zorblax Widget');

    const approve = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${draft.id}/lines/1/approve-gst`,
      headers: headers(),
      payload: { gstSlab: 5 },
    });
    expect(approve.statusCode, approve.body).toBe(200);
    const approved = approve.json().draft.lines[1];
    expect(approved.gstApproved).toBe(true);
    expect(approved.gstSlab).toBe(5);

    // A provisional (new_) line still needs its existing NEW_ITEM check; the GST check is gone.
    const after = await confirm(draft.id);
    expect(after.statusCode).toBe(409);
    expect(after.json().details.checks).toEqual(['Zorblax Widget (new item)']);
  });

  it('approving a line that does not exist or with a bad slab is refused', async () => {
    const draft = await createDraft([line('new_zorblax_widget', 'Zorblax Widget', 'Pcs', 18)]);
    const missing = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${draft.id}/lines/9/approve-gst`,
      headers: headers(),
      payload: { gstSlab: 5 },
    });
    expect(missing.statusCode).toBe(404);
    const badSlab = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${draft.id}/lines/0/approve-gst`,
      headers: headers(),
      payload: { gstSlab: 7 },
    });
    expect(badSlab.statusCode).toBe(400);
  });

  it('an edit that keeps an approved line keeps its approval', async () => {
    const draft = await createDraft([line('new_zorblax_widget', 'Zorblax Widget', 'Pcs', 18)]);
    await app.inject({
      method: 'POST',
      url: `${base}/drafts/${draft.id}/lines/0/approve-gst`,
      headers: headers(),
      payload: { gstSlab: 12 },
    });
    const patched = await app.inject({
      method: 'PATCH',
      url: `${base}/drafts/${draft.id}`,
      headers: headers(),
      payload: { lines: [line('new_zorblax_widget', 'Zorblax Widget', 'Pcs', 5)] },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    const got = patched.json().draft.lines[0];
    expect(got.gstApproved).toBe(true);
    expect(got.gstSlab).toBe(12);
  });
});

describe('draftVerificationChecks GST rule (pure)', () => {
  it('lines with an unapproved GST source add a check; ITEM and approved lines do not', () => {
    const base = line('x', 'Thing', 'Pcs', 5);
    const checks = draftVerificationChecks({
      lines: [
        { ...base, gstSource: 'SUGGESTED', gstApproved: false } as never,
        { ...base, itemName: 'Other', gstSource: 'KNOWLEDGE', gstApproved: true } as never,
        { ...base, itemName: 'Catalog', gstSource: 'ITEM', gstApproved: true } as never,
      ],
    } as never);
    expect(checks).toEqual(['GST not approved: Thing']);
  });

  it('resolveDraftLineGst: no stock item, no knowledge, no HSN match -> UNKNOWN keeps the line slab', () => {
    const out = resolveDraftLineGst(line('new_q', 'Zorblax Widget', 'Pcs', 18), undefined, null);
    expect(out).toMatchObject({ gstSource: 'UNKNOWN', gstApproved: false, gstSlab: 18 });
  });
});
