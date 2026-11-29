import { describe, expect, it } from 'vitest';
import {
  INDIAN_STATE_CODES,
  calculateGstInvoice,
  calculateGstLine,
  getStateCodeFromGstin,
  getStateCodeFromName,
  getStateNameFromCode,
  round2,
} from '../src/gst.js';
import type { GstSlab, InvoiceLineInput } from '../src/schemas.js';

describe('Indian GST State Code utilities', () => {
  it('resolves valid Indian state codes from GSTIN and names', () => {
    expect(INDIAN_STATE_CODES['08']).toBe('Rajasthan');
    expect(INDIAN_STATE_CODES['27']).toBe('Maharashtra');
    expect(INDIAN_STATE_CODES['07']).toBe('Delhi');
    expect(getStateCodeFromGstin('08AABCS1429B1Z5')).toBe('08');
    expect(getStateCodeFromGstin('27aaapa1234a1z5')).toBe('27');
    expect(getStateCodeFromGstin('00AABCS1429B1Z5')).toBeUndefined();
    expect(getStateCodeFromGstin('INVALID')).toBeUndefined();
    expect(getStateCodeFromGstin(undefined)).toBeUndefined();

    expect(getStateNameFromCode('08')).toBe('Rajasthan');
    expect(getStateCodeFromName('Rajasthan')).toBe('08');
    expect(getStateCodeFromName('Orissa')).toBe('21');
    expect(getStateCodeFromName('NCT of Delhi')).toBe('07');
  });
});

describe('calculateGstLine', () => {
  it('back-calculates tax-inclusive intra-state MRP pricing with exact CGST === SGST and zero paise drift', () => {
    const line = calculateGstLine(
      {
        itemId: 'i1',
        itemName: 'Parle-G Family Pack',
        hsnCode: '1905',
        qty: 1,
        unit: 'Pkt',
        rate: 100,
        isTaxInclusive: true,
        gstSlab: 18,
      },
      { gstMode: 'REGULAR', isInterState: false },
    );

    expect(line.taxableValue).toBe(84.74);
    expect(line.cgstRate).toBe(9);
    expect(line.sgstRate).toBe(9);
    expect(line.cgstAmount).toBe(7.63);
    expect(line.sgstAmount).toBe(7.63);
    expect(line.igstRate).toBe(0);
    expect(line.igstAmount).toBe(0);
    expect(line.lineTotal).toBe(100);
    expect(round2(line.taxableValue + line.cgstAmount + line.sgstAmount)).toBe(line.lineTotal);
  });

  it('back-calculates tax-inclusive inter-state pricing with IGST cleanly', () => {
    const line = calculateGstLine(
      {
        itemId: 'i1',
        itemName: 'Parle-G Family Pack',
        hsnCode: '1905',
        qty: 1,
        unit: 'Pkt',
        rate: 100,
        isTaxInclusive: true,
        gstSlab: 18,
      },
      { gstMode: 'REGULAR', isInterState: true },
    );

    expect(line.taxableValue).toBe(84.75);
    expect(line.cgstAmount).toBe(0);
    expect(line.sgstAmount).toBe(0);
    expect(line.igstRate).toBe(18);
    expect(line.igstAmount).toBe(15.25);
    expect(line.lineTotal).toBe(100);
    expect(round2(line.taxableValue + line.igstAmount)).toBe(line.lineTotal);
  });

  it('GST 2.0 40% slab, tax-inclusive intra-state: CGST 20 + SGST 20, paise-exact', () => {
    const line = calculateGstLine(
      {
        itemId: 'cola',
        itemName: 'Thums Up 750ml',
        hsnCode: '2202',
        qty: 1,
        unit: 'Btl',
        rate: 140,
        isTaxInclusive: true,
        gstSlab: 40,
      },
      { gstMode: 'REGULAR', isInterState: false },
    );

    expect(line.taxableValue).toBe(100);
    expect(line.cgstRate).toBe(20);
    expect(line.sgstRate).toBe(20);
    expect(line.cgstAmount).toBe(20);
    expect(line.sgstAmount).toBe(20);
    expect(line.igstRate).toBe(0);
    expect(line.igstAmount).toBe(0);
    expect(line.lineTotal).toBe(140);
    expect(round2(line.taxableValue + line.cgstAmount + line.sgstAmount)).toBe(line.lineTotal);
  });

  it('GST 2.0 40% slab, tax-inclusive inter-state: IGST 40, paise-exact', () => {
    const line = calculateGstLine(
      {
        itemId: 'cola',
        itemName: 'Thums Up 750ml',
        hsnCode: '2202',
        qty: 1,
        unit: 'Btl',
        rate: 140,
        isTaxInclusive: true,
        gstSlab: 40,
      },
      { gstMode: 'REGULAR', isInterState: true },
    );

    expect(line.taxableValue).toBe(100);
    expect(line.cgstRate).toBe(0);
    expect(line.sgstRate).toBe(0);
    expect(line.cgstAmount).toBe(0);
    expect(line.sgstAmount).toBe(0);
    expect(line.igstRate).toBe(40);
    expect(line.igstAmount).toBe(40);
    expect(line.lineTotal).toBe(140);
    expect(round2(line.taxableValue + line.igstAmount)).toBe(line.lineTotal);
  });

  it('GST 2.0 40% slab, tax-exclusive with odd paise: intra and inter-state stay exact', () => {
    const base = {
      itemId: 'pan',
      itemName: 'Pan Masala 40% test',
      qty: 3,
      unit: 'Pkt',
      rate: 33.33,
      isTaxInclusive: false,
      gstSlab: 40 as GstSlab,
    };
    // taxable = round2(3 * 33.33) = 99.99 -> tax = 99.99 * 40% = 39.996 -> 40.00 on IGST
    const inter = calculateGstLine(base, { gstMode: 'REGULAR', isInterState: true });
    expect(inter.taxableValue).toBe(99.99);
    expect(inter.igstRate).toBe(40);
    expect(inter.igstAmount).toBe(40);
    expect(inter.lineTotal).toBe(139.99);

    // intra: half tax = 19.998 -> 20.00 each, total 139.99 (CGST === SGST)
    const intra = calculateGstLine(base, { gstMode: 'REGULAR', isInterState: false });
    expect(intra.cgstRate).toBe(20);
    expect(intra.sgstRate).toBe(20);
    expect(intra.cgstAmount).toBe(20);
    expect(intra.sgstAmount).toBe(20);
    expect(intra.lineTotal).toBe(139.99);
    expect(round2(intra.taxableValue + intra.cgstAmount + intra.sgstAmount)).toBe(intra.lineTotal);
  });

  it('calculates tax-exclusive pricing across all 5 GST slabs (0/5/12/18/28/40%)', () => {
    const slabs: GstSlab[] = [0, 5, 12, 18, 28, 40];

    for (const slab of slabs) {
      const intra = calculateGstLine(
        {
          itemId: `item_${slab}`,
          itemName: `Slab ${slab} Item`,
          qty: 2,
          unit: 'Pcs',
          rate: 50,
          isTaxInclusive: false,
          gstSlab: slab,
        },
        { gstMode: 'REGULAR', isInterState: false },
      );

      expect(intra.taxableValue).toBe(100);
      expect(intra.cgstRate).toBe(slab / 2);
      expect(intra.sgstRate).toBe(slab / 2);
      expect(intra.cgstAmount).toBe(slab / 2);
      expect(intra.sgstAmount).toBe(slab / 2);
      expect(intra.igstAmount).toBe(0);
      expect(intra.lineTotal).toBe(100 + slab);

      const inter = calculateGstLine(
        {
          itemId: `item_${slab}`,
          itemName: `Slab ${slab} Item`,
          qty: 2,
          unit: 'Pcs',
          rate: 50,
          isTaxInclusive: false,
          gstSlab: slab,
        },
        { gstMode: 'REGULAR', isInterState: true },
      );

      expect(inter.taxableValue).toBe(100);
      expect(inter.cgstAmount).toBe(0);
      expect(inter.sgstAmount).toBe(0);
      expect(inter.igstRate).toBe(slab);
      expect(inter.igstAmount).toBe(slab);
      expect(inter.lineTotal).toBe(100 + slab);
    }
  });

  it('zeros out taxes in COMPOSITION and NON_GST modes', () => {
    for (const gstMode of ['COMPOSITION', 'NON_GST'] as const) {
      const line = calculateGstLine(
        {
          itemId: 'i1',
          itemName: 'Maggi 12-pack',
          qty: 3,
          unit: 'Pkt',
          rate: 14,
          isTaxInclusive: true,
          gstSlab: 12,
        },
        { gstMode, isInterState: false },
      );

      expect(line.gstSlab).toBe(0);
      expect(line.taxableValue).toBe(42);
      expect(line.cgstAmount).toBe(0);
      expect(line.sgstAmount).toBe(0);
      expect(line.igstAmount).toBe(0);
      expect(line.lineTotal).toBe(42);
    }
  });

  it('preserves exact lineTotal when overrideLineTotal is used for loose rupee billing', () => {
    // "₹50 ki cheeni" at ₹44/kg -> 1.136 kg, exact ₹50.00 line total inclusive of 5% GST
    const line = calculateGstLine(
      {
        itemId: 'sugar',
        itemName: 'Loose Cheeni',
        hsnCode: '1701',
        qty: 1.136,
        unit: 'Kg',
        rate: 44,
        isTaxInclusive: true,
        gstSlab: 5,
        overrideLineTotal: 50,
      },
      { gstMode: 'REGULAR', isInterState: false },
    );

    expect(line.lineTotal).toBe(50);
    expect(line.cgstAmount).toBe(line.sgstAmount);
    expect(round2(line.taxableValue + line.cgstAmount + line.sgstAmount)).toBe(50);
  });

  it('maintains exact paise balance and CGST === SGST across 500 tax-inclusive price points', () => {
    const slabs: GstSlab[] = [0, 5, 12, 18, 28];
    for (const slab of slabs) {
      for (let paise = 1; paise <= 100; paise++) {
        const rate = round2(paise * 0.37 + 0.01);
        const intra = calculateGstLine(
          {
            itemId: 'stress',
            itemName: 'Stress Item',
            qty: 1,
            unit: 'Pcs',
            rate,
            isTaxInclusive: true,
            gstSlab: slab,
          },
          { gstMode: 'REGULAR', isInterState: false },
        );
        expect(intra.cgstAmount).toBe(intra.sgstAmount);
        expect(
          round2(intra.taxableValue + intra.cgstAmount + intra.sgstAmount + intra.igstAmount),
        ).toBe(intra.lineTotal);
        expect(intra.lineTotal).toBe(rate);
      }
    }
  });
});

describe('calculateGstInvoice', () => {
  const mixedLines: InvoiceLineInput[] = [
    {
      itemId: 'atta',
      itemName: 'Chakki Atta 10kg',
      tallyItemName: 'Chakki Atta 10Kg',
      hsnCode: '1101',
      qty: 1,
      unit: 'Bag',
      rate: 380,
      isTaxInclusive: true,
      gstSlab: 0,
    },
    {
      itemId: 'oil',
      itemName: 'Fortune Soyabean Oil 1L',
      hsnCode: '1507',
      qty: 2,
      unit: 'Ltr',
      rate: 145.35,
      isTaxInclusive: false,
      gstSlab: 5,
    },
    {
      itemId: 'maggi',
      itemName: 'Maggi Masala 70g',
      hsnCode: '1902',
      qty: 5,
      unit: 'Pkt',
      rate: 14,
      isTaxInclusive: true,
      gstSlab: 12,
    },
    {
      itemId: 'parle',
      itemName: 'Parle-G 800g',
      hsnCode: '1905',
      qty: 2,
      unit: 'Pkt',
      rate: 95,
      isTaxInclusive: true,
      gstSlab: 18,
    },
    {
      itemId: 'cola',
      itemName: 'Aerated Drink 2L',
      hsnCode: '2202',
      qty: 1,
      unit: 'Pcs',
      rate: 99,
      isTaxInclusive: true,
      gstSlab: 28,
    },
  ];

  it('computes multi-slab intra-state invoice with exact round-off invariant', () => {
    const result = calculateGstInvoice(mixedLines, {
      gstMode: 'REGULAR',
      shopStateCode: '08',
      partyGstin: '08AABCS1429B1Z5',
      enableRoundOff: true,
    });

    expect(result.isInterState).toBe(false);
    expect(result.totalIgst).toBe(0);
    expect(result.totalCgst).toBe(result.totalSgst);
    expect(Math.abs(result.roundOff)).toBeLessThanOrEqual(0.5);
    expect(Number.isInteger(result.grandTotal)).toBe(true);
    expect(
      round2(
        result.totalTaxableValue +
          result.totalCgst +
          result.totalSgst +
          result.totalIgst +
          result.roundOff,
      ),
    ).toBe(result.grandTotal);

    // Slab summaries match invoice totals exactly
    expect(result.gstSummary.map((s) => s.gstSlab)).toEqual([0, 5, 12, 18, 28]);
    expect(
      round2(result.gstSummary.reduce((acc, s) => acc + s.taxableValue, 0)),
    ).toBe(result.totalTaxableValue);
    expect(
      round2(result.gstSummary.reduce((acc, s) => acc + s.cgstAmount, 0)),
    ).toBe(result.totalCgst);
    expect(
      round2(result.gstSummary.reduce((acc, s) => acc + s.sgstAmount, 0)),
    ).toBe(result.totalSgst);

    // HSN summary covers all 5 HSN codes
    expect(result.hsnSummary).toHaveLength(5);
    expect(
      round2(result.hsnSummary.reduce((acc, h) => acc + h.totalValue, 0)),
    ).toBe(result.subtotal);
  });

  it('switches to IGST for inter-state party GSTIN (overriding partyStateCode)', () => {
    const result = calculateGstInvoice(mixedLines, {
      gstMode: 'REGULAR',
      shopStateCode: '08', // Rajasthan
      partyStateCode: '08', // stale state code overridden by Maharashtra GSTIN
      partyGstin: '27AAAPA1234A1Z5',
      enableRoundOff: false,
    });

    expect(result.isInterState).toBe(true);
    expect(result.resolvedPartyStateCode).toBe('27');
    expect(result.totalCgst).toBe(0);
    expect(result.totalSgst).toBe(0);
    expect(result.totalIgst).toBeGreaterThan(0);
    expect(result.roundOff).toBe(0);
    expect(
      round2(result.totalTaxableValue + result.totalIgst + result.roundOff),
    ).toBe(result.grandTotal);
  });

  it('aggregates duplicate HSN codes with same slab and unit into one HsnSummaryRow', () => {
    const result = calculateGstInvoice(
      [
        {
          itemId: 'b1',
          itemName: 'Parle-G 100g',
          hsnCode: '1905',
          qty: 2,
          unit: 'Pkt',
          rate: 10,
          isTaxInclusive: true,
          gstSlab: 18,
        },
        {
          itemId: 'b2',
          itemName: 'Good Day 100g',
          hsnCode: '1905',
          qty: 3,
          unit: 'Pkt',
          rate: 20,
          isTaxInclusive: true,
          gstSlab: 18,
        },
      ],
      { gstMode: 'REGULAR', shopStateCode: '08', enableRoundOff: false },
    );

    expect(result.hsnSummary).toHaveLength(1);
    expect(result.hsnSummary[0].hsnCode).toBe('1905');
    expect(result.hsnSummary[0].totalQty).toBe(5);
    expect(result.hsnSummary[0].totalValue).toBe(80);
  });

  it('verifies exact roundOff bounds (+/- 0.50) around half-rupee threshold', () => {
    // 100.49 -> rounds down (-0.49) to 100
    const down = calculateGstInvoice(
      [
        {
          itemId: 'x',
          itemName: 'Item',
          qty: 1,
          unit: 'Pcs',
          rate: 100.49,
          isTaxInclusive: true,
          gstSlab: 0,
        },
      ],
      { gstMode: 'REGULAR', shopStateCode: '08', enableRoundOff: true },
    );
    expect(down.roundOff).toBe(-0.49);
    expect(down.grandTotal).toBe(100);

    // 100.50 -> rounds up (+0.50) to 101
    const up = calculateGstInvoice(
      [
        {
          itemId: 'x',
          itemName: 'Item',
          qty: 1,
          unit: 'Pcs',
          rate: 100.5,
          isTaxInclusive: true,
          gstSlab: 0,
        },
      ],
      { gstMode: 'REGULAR', shopStateCode: '08', enableRoundOff: true },
    );
    expect(up.roundOff).toBe(0.5);
    expect(up.grandTotal).toBe(101);
  });
});
