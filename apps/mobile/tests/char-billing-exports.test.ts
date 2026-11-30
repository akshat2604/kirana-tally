import { describe, expect, it } from 'vitest';
import {
  applyKachaHintToDraft,
  buildCartLineFromItem,
  buildLocalKachaDraftFromText,
  createPartyLocally,
  finalizeOfflineInvoice,
  formatWhatsAppBillText,
  generateOfflineMastersXmlPreview,
  generateOfflineVouchersXmlPreview,
} from '../src/store/billingLogic';
import { createDemoSnapshot, createSampleKachaDraft } from '../src/data/demoShop';

// Characterization tests for billingLogic.ts export and kacha-draft branches with no coverage before Phase 0.
// Each case asserts what the code does today; see the drift/bug list in the Phase 0 report.

function demo() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  if (!snap.shop) throw new Error('demo shop missing');
  return { ...snap, shop: snap.shop };
}

function finalizedInvoice(paymentMode: 'CASH' | 'CREDIT' = 'CASH') {
  const snap = demo();
  const maggi = snap.items.find((i) => /maggi/i.test(i.name))!;
  const cheeni = snap.items.find((i) => i.isLooseItem)!;
  const res = finalizeOfflineInvoice({
    role: 'PRIMARY_COUNTER',
    shop: snap.shop,
    cart: [buildCartLineFromItem(maggi, { qty: 2 }), buildCartLineFromItem(cheeni, { rupeeAmount: 50 })],
    items: snap.items,
    parties: snap.parties,
    counterSequence: snap.counterSequence,
    options: { paymentMode, party: snap.parties[0] },
    now: '2026-12-01T10:00:00.000Z',
  });
  return { ...snap, invoice: res.invoice! };
}

describe('characterization: Tally XML previews', () => {
  // characterization: current behaviour, see drift/bug list
  it('escapes XML special characters in party and company names and picks the parent group by role', () => {
    const snap = demo();
    const party = createPartyLocally('PRIMARY_COUNTER', snap.shop.id, {
      name: 'Ram & Sons <A> "B" \'C\'',
      role: 'SUPPLIER',
    } as Parameters<typeof createPartyLocally>[2]);
    const xml = generateOfflineMastersXmlPreview({ ...snap.shop, tallyCompanyName: 'Co & "X"' }, [], [party]);
    expect(xml).toContain('<LEDGER NAME="Ram &amp; Sons &lt;A&gt; &quot;B&quot; &apos;C&apos;"');
    expect(xml).toContain('<PARENT>Sundry Creditors</PARENT>');
    expect(xml).toContain('<SVCURRENTCOMPANY>Co &amp; &quot;X&quot;</SVCURRENTCOMPANY>');
    expect(xml).not.toContain('<STOCKITEM');
  });

  // characterization: current behaviour, see drift/bug list
  it('masters preview lists customers as Sundry Debtors and stock items with their base unit', () => {
    const snap = demo();
    const customer = snap.parties.find((p) => p.role === 'CUSTOMER')!;
    const xml = generateOfflineMastersXmlPreview(snap.shop, snap.items.slice(0, 1), [customer]);
    expect(xml).toContain('<PARENT>Sundry Debtors</PARENT>');
    expect(xml).toContain(`<BASEUNITS>${snap.items[0]!.baseUnit}</BASEUNITS>`);
    expect(xml).toContain('<REPORTNAME>All Masters</REPORTNAME>');
  });

  // characterization: current behaviour, see drift/bug list
  it('vouchers preview writes the date without dashes and uses Purchase for non-sales vouchers', () => {
    const { shop, invoice } = finalizedInvoice();
    const sales = generateOfflineVouchersXmlPreview(shop, [invoice]);
    expect(sales).toContain(`<DATE>${invoice.invoiceDate.replace(/-/g, '')}</DATE>`);
    expect(sales).toContain('VCHTYPE="Sales"');
    expect(sales).toContain(`<VOUCHERNUMBER>${invoice.invoiceNumber}</VOUCHERNUMBER>`);
    const purchase = generateOfflineVouchersXmlPreview(shop, [{ ...invoice, voucherType: 'PURCHASE' }]);
    expect(purchase).toContain('VCHTYPE="Purchase"');
    const none = generateOfflineVouchersXmlPreview(shop, []);
    expect(none).not.toContain('<VOUCHER ');
  });
});

describe('characterization: WhatsApp bill text', () => {
  // characterization: current behaviour, see drift/bug list
  it('formats an English bill with GST line, item lines, CGST/SGST summary and grand total', () => {
    const { shop, invoice } = finalizedInvoice();
    const text = formatWhatsAppBillText(shop, invoice, 'en');
    expect(text.split('\n')[0]).toBe(`*${shop.name}*`);
    expect(text).toContain(`Bill No: ${invoice.invoiceNumber} | Date: ${invoice.invoiceDate}`);
    expect(text).toContain(`GSTIN: ${shop.gstin}`);
    expect(text).toContain(`Customer: ${invoice.partyName} (${invoice.paymentMode})`);
    expect(text).toContain(`1. ${invoice.lines[0]!.itemName}`);
    expect(text).toContain(`*Grand Total: ₹${invoice.grandTotal.toFixed(2)}*`);
    expect(text.endsWith('_Powered by Kiran_')).toBe(true);
  });

  // characterization: current behaviour, see drift/bug list
  it('uses Hindi labels for language hi and drops the GSTIN line when the shop has none', () => {
    const { shop, invoice } = finalizedInvoice('CREDIT');
    const text = formatWhatsAppBillText({ ...shop, gstin: undefined }, invoice, 'hi');
    expect(text).toContain('बिल नं.:');
    expect(text).toContain('ग्राहक:');
    expect(text).toContain('कुल राशि:');
    expect(text).not.toContain('GSTIN:');
    expect(text.split('\n').filter(Boolean)).not.toContain('');
  });

  // characterization: current behaviour, see drift/bug list
  it('shows IGST only when the invoice has IGST, and no tax line when all tax is zero', () => {
    const { shop, invoice } = finalizedInvoice();
    const igst = formatWhatsAppBillText(shop, { ...invoice, totalIgst: 9, totalCgst: 0, totalSgst: 0 }, 'en');
    expect(igst).toContain('IGST: ₹9.00');
    expect(igst).not.toContain('CGST:');
    const none = formatWhatsAppBillText(shop, { ...invoice, totalIgst: 0, totalCgst: 0, totalSgst: 0 }, 'en');
    expect(none).not.toMatch(/IGST|CGST/);
  });
});

describe('characterization: kacha draft from typed text', () => {
  // characterization: current behaviour, see drift/bug list
  it('returns an empty PENDING_CLARIFICATION draft for text with no trailing amounts', () => {
    const { shop, items } = demo();
    const draft = buildLocalKachaDraftFromText(shop.id, 'no amounts here\nalso none', items);
    expect(draft.id).toMatch(/^draft_kacha_/);
    expect(draft).toMatchObject({
      shopId: shop.id,
      channel: 'COUNTER_APP',
      partyName: 'Walk-in Cash Customer',
      paymentMode: 'CASH',
      lines: [],
      rawInputText: 'no amounts here\nalso none',
      status: 'PENDING_CLARIFICATION',
      sourceLabel: 'KACHA_PHOTO',
    });
    expect(draft.kachaBillResult).toBeUndefined();
  });

  // characterization: current behaviour, see drift/bug list
  it('ignores blank lines and lines whose amount is zero, and reconciles lines that end in an amount', () => {
    const { shop, items } = demo();
    const draft = buildLocalKachaDraftFromText(shop.id, '\n   \nmaggi 0\nforchun tel 290\n', items);
    expect(draft.kachaBillResult).toBeDefined();
    expect(draft.kachaBillResult!.lines).toHaveLength(1);
    expect(draft.kachaBillResult!.lines[0]!.rawText).toBe('forchun tel 290');
    expect(draft.status).toBe(draft.kachaBillResult!.isGstReady ? 'READY' : 'PENDING_CLARIFICATION');
  });
});

describe('characterization: applying a kacha price hint', () => {
  // characterization: current behaviour, see drift/bug list
  it('returns the same draft when the draft has no kacha result or the hinted item is unknown', () => {
    const { items } = demo();
    const plain = { ...createSampleKachaDraft(items), kachaBillResult: undefined };
    const hint = { itemId: items[0]!.id, qty: 1, unit: items[0]!.baseUnit, baseQty: 1, conversionFactor: 1, effectiveRate: 10, reason: 'test' };
    expect(applyKachaHintToDraft(plain, 0, hint as never, items)).toBe(plain);
    const sample = createSampleKachaDraft(items);
    expect(applyKachaHintToDraft(sample, 0, { ...hint, itemId: 'no-such-item' } as never, items)).toBe(sample);
  });

  // characterization: current behaviour, see drift/bug list
  it('tags the named kacha line as AUTO_RESOLVED with a "Tagged:" reason and recomputes readiness', () => {
    const { items } = demo();
    const sample = createSampleKachaDraft(items);
    const target = sample.kachaBillResult!.lines.find((l) => l.status !== 'AUTO_RESOLVED') ?? sample.kachaBillResult!.lines[0]!;
    const maggi = items.find((i) => /maggi/i.test(i.name))!;
    const hint = { itemId: maggi.id, qty: 2, unit: maggi.baseUnit, baseQty: 2, conversionFactor: 1, effectiveRate: 14, reason: 'shop median' };
    const out = applyKachaHintToDraft(sample, target.lineIndex, hint as never, items);
    expect(out).not.toBe(sample);
    const tagged = out.kachaBillResult!.lines.find((l) => l.lineIndex === target.lineIndex)!;
    expect(tagged).toMatchObject({ status: 'AUTO_RESOLVED', matchedItemId: maggi.id, matchedItemName: maggi.name, qty: 2 });
    expect(tagged.reason).toBe('Tagged: shop median');
    expect(out.kachaBillResult!.isGstReady).toBe(out.kachaBillResult!.lines.every((l) => l.status === 'AUTO_RESOLVED'));
    expect(sample.kachaBillResult!.lines.find((l) => l.lineIndex === target.lineIndex)!.status).toBe(target.status);
  });
});
