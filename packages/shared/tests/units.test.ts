import { describe, expect, it } from 'vitest';
import { calculateGstLine } from '../src/gst.js';
import { convertRupeeAmountToQty, parseIndianQuantity } from '../src/units.js';

describe('parseIndianQuantity', () => {
  it('parses Hindi/Mewari traditional fractions and weight words', () => {
    expect(parseIndianQuantity('pao')).toMatchObject({ qty: 0.25, unit: 'Kg', rawUnit: 'pao' });
    expect(parseIndianQuantity('pav cheeni')).toMatchObject({
      qty: 0.25,
      unit: 'Kg',
      remainingText: 'cheeni',
    });
    expect(parseIndianQuantity('ek pao mirch')).toMatchObject({
      qty: 0.25,
      unit: 'Kg',
      remainingText: 'mirch',
    });
    expect(parseIndianQuantity('teen pao')).toMatchObject({ qty: 0.75, unit: 'Kg' });
    expect(parseIndianQuantity('pao litre doodh')).toMatchObject({
      qty: 0.25,
      unit: 'Ltr',
      remainingText: 'doodh',
    });

    expect(parseIndianQuantity('adha kilo')).toMatchObject({ qty: 0.5, unit: 'Kg' });
    expect(parseIndianQuantity('aadha litre doodh')).toMatchObject({
      qty: 0.5,
      unit: 'Ltr',
      remainingText: 'doodh',
    });
    expect(parseIndianQuantity('sawa')).toMatchObject({ qty: 1.25 });
    expect(parseIndianQuantity('sawa kilo atta')).toMatchObject({
      qty: 1.25,
      unit: 'Kg',
      remainingText: 'atta',
    });
    expect(parseIndianQuantity('sawa do kilo')).toMatchObject({ qty: 2.25, unit: 'Kg' });

    expect(parseIndianQuantity('dedh')).toMatchObject({ qty: 1.5 });
    expect(parseIndianQuantity('dedh kilo chawal')).toMatchObject({
      qty: 1.5,
      unit: 'Kg',
      remainingText: 'chawal',
    });
    expect(parseIndianQuantity('dhai kilo')).toMatchObject({ qty: 2.5, unit: 'Kg' });
    expect(parseIndianQuantity('dhaai litre')).toMatchObject({ qty: 2.5, unit: 'Ltr' });
    expect(parseIndianQuantity('dhai sau gram cheeni')).toMatchObject({
      qty: 0.25,
      unit: 'Kg',
      rawQty: 250,
      rawUnit: 'gram',
      remainingText: 'cheeni',
    });

    expect(parseIndianQuantity('paune kilo')).toMatchObject({ qty: 0.75, unit: 'Kg' });
    expect(parseIndianQuantity('paune do')).toMatchObject({ qty: 1.75 });
    expect(parseIndianQuantity('paune do kilo')).toMatchObject({ qty: 1.75, unit: 'Kg' });
    expect(parseIndianQuantity('sadhe teen kilo')).toMatchObject({ qty: 3.5, unit: 'Kg' });

    expect(parseIndianQuantity('chhatak')).toMatchObject({ qty: 0.05, unit: 'Kg' });
    expect(parseIndianQuantity('2 chhatak haldi')).toMatchObject({
      qty: 0.1,
      unit: 'Kg',
      remainingText: 'haldi',
    });
  });

  it('parses metric, pack, container, and dozen/darjan units', () => {
    expect(parseIndianQuantity('500gm atta')).toMatchObject({
      qty: 0.5,
      unit: 'Kg',
      rawQty: 500,
      remainingText: 'atta',
    });
    expect(parseIndianQuantity('250 ml tel')).toMatchObject({
      qty: 0.25,
      unit: 'Ltr',
      rawQty: 250,
      remainingText: 'tel',
    });
    expect(parseIndianQuantity('darjan')).toMatchObject({ qty: 12, unit: 'Pcs' });
    expect(parseIndianQuantity('2 dozen ande')).toMatchObject({
      qty: 24,
      unit: 'Pcs',
      remainingText: 'ande',
    });
    expect(parseIndianQuantity('adha darjan')).toMatchObject({ qty: 6, unit: 'Pcs' });
    expect(parseIndianQuantity('3 packet maggi')).toMatchObject({
      qty: 3,
      unit: 'Pkt',
      remainingText: 'maggi',
    });
    expect(parseIndianQuantity('2 thaili doodh')).toMatchObject({
      qty: 2,
      unit: 'Pkt',
      rawUnit: 'thaili',
      remainingText: 'doodh',
    });
    expect(parseIndianQuantity('5 pudiya elaichi')).toMatchObject({
      qty: 5,
      unit: 'Pkt',
      rawUnit: 'pudiya',
    });
    expect(parseIndianQuantity('1 dabba ghee')).toMatchObject({
      qty: 1,
      unit: 'Box',
      rawUnit: 'dabba',
    });
    expect(parseIndianQuantity('2 bori atta')).toMatchObject({
      qty: 2,
      unit: 'Bag',
      rawUnit: 'bori',
    });
    expect(parseIndianQuantity('4 nag sabun')).toMatchObject({
      qty: 4,
      unit: 'Pcs',
      rawUnit: 'nag',
    });
  });

  it('parses Hindi number words and Devanagari numerals/units', () => {
    expect(parseIndianQuantity('paanch sau gram dal')).toMatchObject({
      qty: 0.5,
      unit: 'Kg',
      remainingText: 'dal',
    });
    expect(parseIndianQuantity('das packet parle')).toMatchObject({
      qty: 10,
      unit: 'Pkt',
      remainingText: 'parle',
    });
    expect(parseIndianQuantity('२ किलो आटा')).toMatchObject({
      qty: 2,
      unit: 'Kg',
      remainingText: 'आटा',
    });
    expect(parseIndianQuantity('आधा किलो चीनी')).toMatchObject({
      qty: 0.5,
      unit: 'Kg',
      remainingText: 'चीनी',
    });
    expect(parseIndianQuantity('पौने दो किलो')).toMatchObject({
      qty: 1.75,
      unit: 'Kg',
    });
  });

  it('parses rupee-amount loose purchase expressions', () => {
    expect(parseIndianQuantity('₹50 ki cheeni')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 50,
      remainingText: 'cheeni',
    });
    expect(parseIndianQuantity('50 rs ka tel')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 50,
      remainingText: 'tel',
    });
    expect(parseIndianQuantity('pachas rupaye ki cheeni')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 50,
      remainingText: 'cheeni',
    });
    expect(parseIndianQuantity('100/- ka besan')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 100,
      remainingText: 'besan',
    });
  });

  it('returns null for empty, zero-quantity, or non-quantity text', () => {
    expect(parseIndianQuantity('')).toBeNull();
    expect(parseIndianQuantity('cheeni')).toBeNull();
    expect(parseIndianQuantity('0 kg atta')).toBeNull();
    expect(parseIndianQuantity('0.00 gm')).toBeNull();
    expect(parseIndianQuantity('₹0 ki cheeni')).toBeNull();
  });

  it('handles Indian/Western comma-formatted numbers and compound fractional hundreds', () => {
    expect(parseIndianQuantity('₹1,500 ka tel')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 1500,
      remainingText: 'tel',
    });
    expect(parseIndianQuantity('1,500 gm atta')).toMatchObject({
      qty: 1.5,
      unit: 'Kg',
      rawQty: 1500,
      remainingText: 'atta',
    });
    expect(parseIndianQuantity('₹1,00,000')).toMatchObject({
      unit: 'INR',
      rupeeAmount: 100000,
    });

    expect(parseIndianQuantity('sadhe teen sau gram cheeni')).toMatchObject({
      qty: 0.35,
      unit: 'Kg',
      rawQty: 350,
      rawUnit: 'gram',
      remainingText: 'cheeni',
    });
    expect(parseIndianQuantity('sawa do sau gram')).toMatchObject({
      qty: 0.225,
      unit: 'Kg',
      rawQty: 225,
      rawUnit: 'gram',
    });
    expect(parseIndianQuantity('paune teen sau gram')).toMatchObject({
      qty: 0.275,
      unit: 'Kg',
      rawQty: 275,
      rawUnit: 'gram',
    });
  });
});

describe('convertRupeeAmountToQty', () => {
  it('converts "₹50 ki cheeni" at ₹44/kg to 1.136 kg with exact ₹50.00 line total', () => {
    const res = convertRupeeAmountToQty(50, 44, 'Kg');
    expect(res.qty).toBe(1.136);
    expect(res.unit).toBe('Kg');
    expect(res.rate).toBe(44);
    expect(res.lineTotal).toBe(50);
    expect(res.displayQty).toBe('1.136 Kg');

    // Verify end-to-end integration with calculateGstLine keeps exact Rs 50.00 total
    const line = calculateGstLine(
      {
        itemId: 'cheeni',
        itemName: 'Loose Cheeni',
        qty: res.qty,
        unit: res.unit,
        rate: res.rate,
        isTaxInclusive: true,
        gstSlab: 5,
        overrideLineTotal: res.lineTotal,
      },
      { gstMode: 'REGULAR', isInterState: false },
    );
    expect(line.lineTotal).toBe(50);
    expect(line.cgstAmount).toBe(line.sgstAmount);
  });

  it('throws on non-positive rupees or price', () => {
    expect(() => convertRupeeAmountToQty(0, 44, 'Kg')).toThrow();
    expect(() => convertRupeeAmountToQty(50, 0, 'Kg')).toThrow();
    expect(() => convertRupeeAmountToQty(50, 44, '  ')).toThrow();
  });
});
