import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

let app: FastifyInstance;
let counterToken = '';
let staffToken = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;

async function login(deviceId: string, role: 'PRIMARY_COUNTER' | 'READ_ONLY_STAFF') {
  const otpRes = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  expect(otpRes.statusCode).toBe(200);
  const { devOtp } = otpRes.json();
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId, role, shopId: DEMO_SHOP_ID },
  });
  expect(verify.statusCode).toBe(200);
  return verify.json().token as string;
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  ({ app } = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  }));
  await app.ready();
  counterToken = await login('counter-1', 'PRIMARY_COUNTER');
  staffToken = await login('staff-1', 'READ_ONLY_STAFF');
});

afterAll(async () => {
  await app.close();
});

describe('Kiran core API', () => {
  it('serves health without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it('rejects unauthenticated shop access with 401', async () => {
    const res = await app.inject({ method: 'GET', url: `${base}/items` });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('UNAUTHORIZED');
  });

  it('returns the shop and the seeded items/parties', async () => {
    const shop = await app.inject({ method: 'GET', url: base, headers: auth(counterToken) });
    expect(shop.statusCode).toBe(200);
    expect(shop.json().shop.id).toBe(DEMO_SHOP_ID);

    const items = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(staffToken) });
    expect(items.statusCode).toBe(200);
    expect(items.json().items.length).toBeGreaterThan(0);

    const parties = await app.inject({ method: 'GET', url: `${base}/parties`, headers: auth(staffToken) });
    expect(parties.statusCode).toBe(200);
    expect(Array.isArray(parties.json().parties)).toBe(true);
  });

  it('forbids writes from read-only staff devices', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(staffToken),
      payload: { name: 'Staff Should Not Create' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('READ_ONLY_STAFF_FORBIDDEN');
  });

  it('returns 400 for invalid bodies', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/items/merge`,
      headers: auth(counterToken),
      payload: { primaryId: '' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('lets the owner switch Tally sending on via PATCH, and rejects non-boolean values', async () => {
    const bad = await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { tallySendEnabled: 'yes' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('VALIDATION_ERROR');

    const on = await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { tallySendEnabled: true },
    });
    expect(on.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: base, headers: auth(counterToken) });
    expect(after.json().shop.tallySendEnabled).toBe(true);

    // Restore to the demo shop's live setting: anything but true is practice mode, and later tests
    // expect bills to reach the outbox as PENDING.
    const off = await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { tallySendEnabled: true },
    });
    expect(off.statusCode).toBe(200);
  });

  it('rejects malformed counter invoice lines with 400, not 500', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          { clientEventId: 'x', invoiceDate: '2026-11-29', lines: [{ itemId: 'a', qty: 1 }] },
        ],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('syncs a counter invoice idempotently and lists it', async () => {
    const items = (
      await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(counterToken) })
    ).json().items as Array<{
      id: string;
      name: string;
      sellingPrice: number;
      baseUnit: string;
      gstSlab: number;
      isTaxInclusive?: boolean;
    }>;
    const item = items[0]!;
    const invoice = {
      clientEventId: '11111111-1111-4111-8111-111111111111',
      invoiceDate: '2026-11-29',
      paymentMode: 'CASH',
      lines: [
        {
          itemId: item.id,
          itemName: item.name,
          qty: 2,
          unit: item.baseUnit,
          rate: item.sellingPrice,
          isTaxInclusive: item.isTaxInclusive ?? true,
          gstSlab: item.gstSlab,
        },
      ],
    };

    const first = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: { invoices: [invoice] },
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().syncedCount).toBe(1);
    const created = first.json().results[0].invoice;
    expect(created.invoiceNumber).toMatch(/C-/);

    const again = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: { invoices: [invoice] },
    });
    expect(again.json().duplicateCount).toBe(1);
    expect(again.json().results[0].invoice.id).toBe(created.id);

    const list = await app.inject({ method: 'GET', url: `${base}/invoices`, headers: auth(staffToken) });
    expect(list.json().invoices.some((i: { id: string }) => i.id === created.id)).toBe(true);

    const pdf = await app.inject({
      method: 'GET',
      url: `${base}/invoices/${created.id}/pdf?format=a4`,
      headers: auth(staffToken),
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('exports Tally masters and vouchers XML', async () => {
    const masters = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-masters`,
      headers: auth(staffToken),
    });
    expect(masters.statusCode).toBe(200);
    expect(masters.body).toContain('<ENVELOPE>');

    const vouchers = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers`,
      headers: auth(counterToken),
    });
    expect(vouchers.statusCode).toBe(200);
    expect(vouchers.body).toContain('VOUCHER');

    const staffMark = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers?markExported=true`,
      headers: auth(staffToken),
    });
    expect(staffMark.statusCode).toBe(403);

    const outbox = await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(staffToken) });
    expect(outbox.statusCode).toBe(200);
    expect(Array.isArray(outbox.json().events)).toBe(true);
  });

  it('enforces single Primary Counter device rotation (PRIMARY_DEVICE_ROTATED) while allowing multiple Read-Only Staff devices', async () => {
    const staff2Token = await login('staff-2', 'READ_ONLY_STAFF');
    const r1 = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(staffToken) });
    const r2 = await app.inject({ method: 'GET', url: `${base}/items`, headers: auth(staff2Token) });
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);

    // Rotate Primary Counter to counter-2
    const oldCounterToken = counterToken;
    const newCounterToken = await login('counter-2', 'PRIMARY_COUNTER');

    const staleWrite = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(oldCounterToken),
      payload: { name: 'Should Be Rejected By Rotation' },
    });
    expect(staleWrite.statusCode).toBe(403);
    expect(staleWrite.json().code).toBe('PRIMARY_DEVICE_ROTATED');

    const freshWrite = await app.inject({
      method: 'POST',
      url: `${base}/parties`,
      headers: auth(newCounterToken),
      payload: { name: 'Allowed After Rotation', role: 'CUSTOMER' },
    });
    expect(freshWrite.statusCode).toBe(201);

    // Keep module-level counterToken updated to the active primary device
    counterToken = newCounterToken;
  });

  it('handles concurrent C-series counter sync + W-series WhatsApp draft confirm, double-confirm 409 race safety, and multi-pack base-unit stock deduction', async () => {
    const luxBefore = (
      await app.inject({ method: 'GET', url: `${base}/items/item-lux-soap`, headers: auth(counterToken) })
    ).json().item as { currentStock: number };

    // Create a WhatsApp draft for 1 Box of Lux Soap (= 12 Pcs base units @ ₹220)
    const draftRes = await app.inject({
      method: 'POST',
      url: `${base}/drafts`,
      headers: auth(counterToken),
      payload: {
        channel: 'WHATSAPP_BOT',
        voucherType: 'SALES',
        invoiceDate: '2026-11-29',
        paymentMode: 'CASH',
        lines: [
          {
            itemId: 'item-lux-soap',
            itemName: 'Lux International Soap 100g',
            qty: 1,
            unit: 'Box',
            rate: 220,
            isTaxInclusive: true,
            gstSlab: 18,
          },
        ],
      },
    });
    expect(draftRes.statusCode, draftRes.body).toBe(201);
    const draftId = draftRes.json().draft.id as string;

    // Fire TWO simultaneous confirm requests + a simultaneous Counter App sync!
    const [confirmA, confirmB, counterSync] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `${base}/drafts/${draftId}/confirm`,
        headers: auth(counterToken),
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `${base}/drafts/${draftId}/confirm`,
        headers: auth(counterToken),
        payload: {},
      }),
      app.inject({
        method: 'POST',
        url: `${base}/sync/counter`,
        headers: auth(counterToken),
        payload: {
          invoices: [
            {
              clientEventId: 'concurrent-counter-box-1',
              invoiceDate: '2026-11-29',
              paymentMode: 'CASH',
              lines: [
                {
                  itemId: 'item-lux-soap',
                  itemName: 'Lux International Soap 100g',
                  qty: 2,
                  unit: 'Pcs',
                  rate: 20,
                  isTaxInclusive: true,
                  gstSlab: 18,
                },
              ],
            },
          ],
        },
      }),
    ]);

    const statuses = [confirmA.statusCode, confirmB.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    const winner = confirmA.statusCode === 200 ? confirmA : confirmB;
    const loser = confirmA.statusCode === 409 ? confirmA : confirmB;
    expect(winner.json().invoice.invoiceNumber).toMatch(/\/W-\d{4}$/);
    expect(loser.json().code).toBe('DRAFT_ALREADY_FINALIZED');
    expect(counterSync.statusCode).toBe(200);
    expect(counterSync.json().results[0].invoice.invoiceNumber).toMatch(/\/C-\d{4}$/);

    // Stock must drop by exactly 12 (1 Box) + 2 (2 Pcs) = 14 Pcs in base units!
    const luxAfter = (
      await app.inject({ method: 'GET', url: `${base}/items/item-lux-soap`, headers: auth(counterToken) })
    ).json().item as { currentStock: number };
    expect(luxAfter.currentStock).toBe(luxBefore.currentStock - 14);
  });

  it('tracks Udhaar credit billing and Receipt payment accurately (S6)', async () => {
    const before = (
      await app.inject({
        method: 'GET',
        url: `${base}/parties/party-ramesh-sharma`,
        headers: auth(counterToken),
      })
    ).json().party as { currentBalance: number };

    const creditBill = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: 'udhaar-sale-ramesh-1',
            invoiceDate: '2026-11-29',
            partyId: 'party-ramesh-sharma',
            paymentMode: 'CREDIT',
            lines: [
              {
                itemId: 'item-atta-10kg',
                itemName: 'Aashirvaad Shudh Chakki Atta 10Kg',
                qty: 1,
                unit: 'Bag',
                rate: 420,
                isTaxInclusive: true,
                gstSlab: 5,
              },
            ],
          },
        ],
      },
    });
    expect(creditBill.statusCode).toBe(200);
    const grandTotal = creditBill.json().results[0].invoice.grandTotal as number;
    expect(grandTotal).toBe(420);

    const afterBill = (
      await app.inject({
        method: 'GET',
        url: `${base}/parties/party-ramesh-sharma`,
        headers: auth(staffToken),
      })
    ).json().party as { currentBalance: number };
    expect(afterBill.currentBalance).toBe(before.currentBalance + 420);

    const receiptRes = await app.inject({
      method: 'POST',
      url: `${base}/receipts`,
      headers: auth(counterToken),
      payload: {
        clientEventId: 'rcpt-ramesh-200',
        voucherDate: '2026-11-29',
        voucherType: 'RECEIPT',
        partyId: 'party-ramesh-sharma',
        amount: 200,
        paymentMode: 'CASH',
      },
    });
    expect(receiptRes.statusCode, receiptRes.body).toBe(201);

    // Idempotent duplicate receipt retry returns 200 without double-crediting
    const receiptRetry = await app.inject({
      method: 'POST',
      url: `${base}/receipts`,
      headers: auth(counterToken),
      payload: {
        clientEventId: 'rcpt-ramesh-200',
        voucherDate: '2026-11-29',
        voucherType: 'RECEIPT',
        partyId: 'party-ramesh-sharma',
        amount: 200,
        paymentMode: 'CASH',
      },
    });
    expect(receiptRetry.statusCode).toBe(200);
    expect(receiptRetry.json().duplicate).toBe(true);

    const afterReceipt = (
      await app.inject({
        method: 'GET',
        url: `${base}/parties/party-ramesh-sharma`,
        headers: auth(staffToken),
      })
    ).json().party as { currentBalance: number };
    expect(afterReceipt.currentBalance).toBe(before.currentBalance + 220);
  });

  it('calculates IGST for inter-state parties and zero GST for Composition / Non-GST modes (S12)', async () => {
    // Inter-state B2B party (Maharashtra 27 vs Rajasthan 08)
    const mhParty = (
      await app.inject({
        method: 'POST',
        url: `${base}/parties`,
        headers: auth(counterToken),
        payload: {
          name: 'Mumbai Wholesale Mart',
          role: 'CUSTOMER',
          gstin: '27AABCM1234F1Z2',
        },
      })
    ).json().party as { id: string };

    const igstRes = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: 'igst-bill-1',
            invoiceDate: '2026-11-29',
            partyId: mhParty.id,
            paymentMode: 'UPI',
            lines: [
              {
                itemId: 'item-lux-soap',
                itemName: 'Lux International Soap 100g',
                qty: 10,
                unit: 'Pcs',
                rate: 20,
                isTaxInclusive: true,
                gstSlab: 18,
              },
            ],
          },
        ],
      },
    });
    expect(igstRes.statusCode).toBe(200);
    const igstInv = igstRes.json().results[0].invoice;
    expect(igstInv.totalIgst).toBeGreaterThan(0);
    expect(igstInv.totalCgst).toBe(0);
    expect(igstInv.totalSgst).toBe(0);

    // Switch shop to COMPOSITION -> zero CGST/SGST/IGST
    await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { gstMode: 'COMPOSITION' },
    });
    const compRes = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: 'composition-bill-1',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [
              {
                itemId: 'item-lux-soap',
                itemName: 'Lux International Soap 100g',
                qty: 5,
                unit: 'Pcs',
                rate: 20,
                isTaxInclusive: true,
                gstSlab: 18,
              },
            ],
          },
        ],
      },
    });
    const compInv = compRes.json().results[0].invoice;
    expect(compInv.totalCgst).toBe(0);
    expect(compInv.totalSgst).toBe(0);
    expect(compInv.totalIgst).toBe(0);
    expect(compInv.grandTotal).toBe(100);

    // Switch shop to NON_GST -> zero tax
    await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { gstMode: 'NON_GST' },
    });
    const nonGstRes = await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: 'nongst-bill-1',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [
              {
                itemId: 'item-lux-soap',
                itemName: 'Lux International Soap 100g',
                qty: 5,
                unit: 'Pcs',
                rate: 20,
                isTaxInclusive: true,
                gstSlab: 18,
              },
            ],
          },
        ],
      },
    });
    const nonGstInv = nonGstRes.json().results[0].invoice;
    expect(nonGstInv.totalCgst + nonGstInv.totalSgst + nonGstInv.totalIgst).toBe(0);

    // Restore REGULAR mode
    await app.inject({
      method: 'PATCH',
      url: base,
      headers: auth(counterToken),
      payload: { gstMode: 'REGULAR' },
    });
  });

  it('merges duplicate items and parties, learns aliases, and imports Tally XML preserving existing aliases', async () => {
    const dupItem = (
      await app.inject({
        method: 'POST',
        url: `${base}/items`,
        headers: auth(counterToken),
        payload: {
          name: 'Fortune Tel Duplicate',
          gstSlab: 5,
          baseUnit: 'Ltr',
          sellingPrice: 145,
          openingStock: 10,
          aliases: ['soyabin tel'],
        },
      })
    ).json().item as { id: string };

    const mergeItemRes = await app.inject({
      method: 'POST',
      url: `${base}/items/merge`,
      headers: auth(counterToken),
      payload: {
        primaryId: 'item-fortune-oil-1l',
        duplicateId: dupItem.id,
        reason: 'Duplicate entry',
      },
    });
    expect(mergeItemRes.statusCode).toBe(200);
    expect(mergeItemRes.json().merged.aliases).toContain('soyabin tel');

    // Add a custom local alias before Tally XML re-import
    const aliasRes = await app.inject({
      method: 'POST',
      url: `${base}/items/item-fortune-oil-1l/aliases`,
      headers: auth(counterToken),
      payload: { alias: 'mewari tel' },
    });
    expect(aliasRes.statusCode).toBe(200);

    // Import UTF-16LE Tally Masters XML matching Fortune Soyabean Oil 1L -> must preserve local aliases & barcode!
    const rawXml = `<?xml version="1.0" encoding="UTF-16"?>
<ENVELOPE>
  <BODY>
    <IMPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <STOCKITEM NAME="Fortune Soyabean Oil 1L" ACTION="Create">
            <NAME>Fortune Soyabean Oil 1L</NAME>
            <BASEUNITS>Ltr</BASEUNITS>
            <OPENINGBALANCE>100 Ltr</OPENINGBALANCE>
            <HSNDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <HSNCODE>15079010</HSNCODE>
            </HSNDETAILS.LIST>
            <GSTDETAILS.LIST>
              <APPLICABLEFROM>20260401</APPLICABLEFROM>
              <TAXABILITY>Taxable</TAXABILITY>
              <STATEWISEDETAILS.LIST>
                <STATENAME>Any</STATENAME>
                <RATEDETAILS.LIST>
                  <GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD>
                  <GSTRATE>5</GSTRATE>
                </RATEDETAILS.LIST>
              </STATEWISEDETAILS.LIST>
            </GSTDETAILS.LIST>
          </STOCKITEM>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
    const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rawXml, 'utf16le')]);

    const importRes = await app.inject({
      method: 'POST',
      url: `${base}/tally/import-masters`,
      headers: auth(counterToken),
      payload: { xmlBase64: utf16Buf.toString('base64') },
    });
    expect(importRes.statusCode, importRes.body).toBe(200);
    expect(importRes.json().encoding).toBe('utf-16le');
    expect(importRes.json().itemsUpdated).toBe(1);

    const updatedOil = (
      await app.inject({
        method: 'GET',
        url: `${base}/items/item-fortune-oil-1l`,
        headers: auth(staffToken),
      })
    ).json().item as { aliases: string[]; barcode?: string; hsnCode?: string };
    expect(updatedOil.aliases).toContain('mewari tel');
    expect(updatedOil.aliases).toContain('forchun tel');
    expect(updatedOil.barcode).toBe('8906007280115');
    expect(updatedOil.hsnCode).toBe('15079010');

    // Read-only staff exporting vouchers without markExported must NOT mutate pending outbox events!
    const pendingBefore = (
      await app.inject({
        method: 'GET',
        url: `${base}/tally/outbox?status=PENDING`,
        headers: auth(staffToken),
      })
    ).json().events as Array<{ eventId: string }>;
    expect(pendingBefore.length).toBeGreaterThan(0);

    const staffExport = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers`,
      headers: auth(staffToken),
    });
    expect(staffExport.statusCode).toBe(200);

    const pendingAfterStaff = (
      await app.inject({
        method: 'GET',
        url: `${base}/tally/outbox?status=PENDING`,
        headers: auth(staffToken),
      })
    ).json().events as Array<{ eventId: string }>;
    expect(pendingAfterStaff.length).toBe(pendingBefore.length);
  });

  it('saves Kacha Slips without GST invoice numbers or Tally outbox rows, reverses stock on cancel, and avoids double deduction on Pakka conversion', async () => {
    const getSugarStock = async () =>
      (
        await app.inject({
          method: 'GET',
          url: `${base}/items/item-cheeni-loose`,
          headers: auth(staffToken),
        })
      ).json().item.currentStock as number;

    const invCountBefore = (
      await app.inject({ method: 'GET', url: `${base}/invoices`, headers: auth(staffToken) })
    ).json().invoices.length as number;
    const outboxBefore = (
      await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(staffToken) })
    ).json().events.length as number;
    const stockBefore = await getSugarStock();

    // 1. Create Kacha Slip with deductStockOnKacha = true -> deducts 2 Kg internal stock, NO invoice, NO outbox
    const kachaRes = await app.inject({
      method: 'POST',
      url: `${base}/drafts`,
      headers: auth(counterToken),
      payload: {
        channel: 'COUNTER_APP',
        voucherType: 'SALES',
        invoiceDate: '2026-11-29',
        paymentMode: 'CASH',
        documentKind: 'KACHA_SLIP',
        deductStockOnKacha: true,
        lines: [
          {
            itemId: 'item-cheeni-loose',
            itemName: 'Sugar (Loose Cheeni)',
            qty: 2,
            unit: 'Kg',
            rate: 45,
            isTaxInclusive: true,
            gstSlab: 5,
          },
        ],
      },
    });
    expect(kachaRes.statusCode, kachaRes.body).toBe(201);
    const kachaDraft = kachaRes.json().draft as {
      id: string;
      documentKind: string;
      stockDeductedOnKacha: boolean;
    };
    expect(kachaDraft.documentKind).toBe('KACHA_SLIP');
    expect(kachaDraft.stockDeductedOnKacha).toBe(true);
    expect(await getSugarStock()).toBeCloseTo(stockBefore - 2, 3);

    // Still no new GST invoice or Tally outbox entry!
    expect(
      (await app.inject({ method: 'GET', url: `${base}/invoices`, headers: auth(staffToken) }))
        .json().invoices.length,
    ).toBe(invCountBefore);
    expect(
      (await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(staffToken) }))
        .json().events.length,
    ).toBe(outboxBefore);

    // 2. Cancel that Kacha Slip -> internal stock cleanly reverses back!
    const cancelRes = await app.inject({
      method: 'DELETE',
      url: `${base}/drafts/${kachaDraft.id}`,
      headers: auth(counterToken),
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(await getSugarStock()).toBeCloseTo(stockBefore, 3);

    // 3. Create another Kacha Slip with deductStockOnKacha = true, then convert to Pakka -> deducts ONCE total!
    const kacha2Id = (
      await app.inject({
        method: 'POST',
        url: `${base}/drafts`,
        headers: auth(counterToken),
        payload: {
          channel: 'COUNTER_APP',
          voucherType: 'SALES',
          invoiceDate: '2026-11-29',
          paymentMode: 'CASH',
          documentKind: 'KACHA_SLIP',
          deductStockOnKacha: true,
          lines: [
            {
              itemId: 'item-cheeni-loose',
              itemName: 'Sugar (Loose Cheeni)',
              qty: 3,
              unit: 'Kg',
              rate: 45,
              isTaxInclusive: true,
              gstSlab: 5,
            },
          ],
        },
      })
    ).json().draft.id as string;
    expect(await getSugarStock()).toBeCloseTo(stockBefore - 3, 3);

    const confirmRes = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${kacha2Id}/confirm`,
      headers: auth(counterToken),
      payload: {},
    });
    expect(confirmRes.statusCode, confirmRes.body).toBe(200);
    expect(confirmRes.json().invoice.invoiceNumber).toMatch(/^26-27\/C-\d{4}$/);
    // Stock must STILL be stockBefore - 3 (NO double deduction!)
    expect(await getSugarStock()).toBeCloseTo(stockBefore - 3, 3);
    expect(
      (await app.inject({ method: 'GET', url: `${base}/tally/outbox`, headers: auth(staffToken) }))
        .json().events.length,
    ).toBe(outboxBefore + 1);
  });

  it('flags gstPending items in Tally preflight & export header, and auto-learns HSN/GST from Purchase drafts', async () => {
    // 1. Create rush-hour Quick Item with gstPending = true
    const quickRes = await app.inject({
      method: 'POST',
      url: `${base}/items`,
      headers: auth(counterToken),
      payload: {
        name: 'New Local Papad Packet',
        gstSlab: 0,
        baseUnit: 'Pkt',
        sellingPrice: 60,
        isQuickItem: true,
        gstPending: true,
        openingStock: 10,
      },
    });
    expect(quickRes.statusCode, quickRes.body).toBe(201);
    const quickItemId = quickRes.json().item.id as string;

    // 2. Tally preflight reports ready: false and lists the pending item
    const preflightBefore = await app.inject({
      method: 'GET',
      url: `${base}/tally/preflight`,
      headers: auth(staffToken),
    });
    expect(preflightBefore.statusCode).toBe(200);
    expect(preflightBefore.json().ready).toBe(false);
    expect(
      (preflightBefore.json().pendingGstItems as Array<{ id: string }>).some(
        (it) => it.id === quickItemId,
      ),
    ).toBe(true);

    // 3. Bill that item in a Pakka invoice and check X-Kiran-Gst-Pending-Count header on export
    await app.inject({
      method: 'POST',
      url: `${base}/sync/counter`,
      headers: auth(counterToken),
      payload: {
        invoices: [
          {
            clientEventId: 'evt-gst-pending-1',
            invoiceDate: '2026-11-29',
            paymentMode: 'CASH',
            lines: [
              {
                itemId: quickItemId,
                itemName: 'New Local Papad Packet',
                qty: 1,
                unit: 'Pkt',
                rate: 60,
                isTaxInclusive: true,
                gstSlab: 0,
              },
            ],
          },
        ],
      },
    });

    const exportWithPending = await app.inject({
      method: 'GET',
      url: `${base}/tally/export-vouchers?markExported=false`,
      headers: auth(staffToken),
    });
    expect(exportWithPending.statusCode).toBe(200);
    expect(exportWithPending.headers['x-kiran-gst-pending-count']).toBe('1');

    // 4. Confirm a wholesaler PURCHASE draft carrying HSN 1905 + 5% GST -> auto-learns & clears gstPending!
    const purchaseDraftId = (
      await app.inject({
        method: 'POST',
        url: `${base}/drafts`,
        headers: auth(counterToken),
        payload: {
          channel: 'COUNTER_APP',
          voucherType: 'PURCHASE',
          invoiceDate: '2026-11-29',
          partyId: 'party-maheshwari-traders',
          paymentMode: 'CREDIT',
          lines: [
            {
              itemId: quickItemId,
              itemName: 'New Local Papad Packet',
              hsnCode: '19059040',
              qty: 20,
              unit: 'Pkt',
              rate: 48,
              isTaxInclusive: false,
              gstSlab: 5,
            },
          ],
        },
      })
    ).json().draft.id as string;

    // The purchase line's GST is not yet approved by the owner: confirm is refused until it is.
    const blockedPurchase = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${purchaseDraftId}/confirm`,
      headers: auth(counterToken),
      payload: {},
    });
    expect(blockedPurchase.statusCode).toBe(409);
    expect(blockedPurchase.json().code).toBe('DRAFT_NEEDS_VERIFICATION');

    const approvePurchase = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${purchaseDraftId}/lines/0/approve-gst`,
      headers: auth(counterToken),
      payload: { gstSlab: 5 },
    });
    expect(approvePurchase.statusCode, approvePurchase.body).toBe(200);
    expect(approvePurchase.json().draft.lines[0].gstApproved).toBe(true);

    const confirmPurchase = await app.inject({
      method: 'POST',
      url: `${base}/drafts/${purchaseDraftId}/confirm`,
      headers: auth(counterToken),
      payload: {},
    });
    expect(confirmPurchase.statusCode, confirmPurchase.body).toBe(200);

    const learnedItem = (
      await app.inject({
        method: 'GET',
        url: `${base}/items/${quickItemId}`,
        headers: auth(staffToken),
      })
    ).json().item as { hsnCode?: string; gstSlab: number; gstPending?: boolean; currentStock: number };
    expect(learnedItem.hsnCode).toBe('19059040');
    expect(learnedItem.gstSlab).toBe(5);
    expect(learnedItem.gstPending).toBe(false);
    expect(learnedItem.currentStock).toBe(29); // 10 - 1 sold + 20 purchased

    const preflightAfter = await app.inject({
      method: 'GET',
      url: `${base}/tally/preflight`,
      headers: auth(staffToken),
    });
    expect(preflightAfter.statusCode).toBe(200);
    expect(preflightAfter.json().ready).toBe(true);
    expect(preflightAfter.json().pendingGstItems).toHaveLength(0);
  });
});
