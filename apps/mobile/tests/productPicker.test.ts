import { describe, expect, it } from 'vitest';
import { isProvisionalItemId } from '@kirana/shared';
import { searchCatalogItems } from '../src/components/bill/billRows';
import { chooseCatalogItemForLine, newProductForCartLine } from '../src/store/billingLogic';
import type { CartLine, StockItemWithLive } from '../src/types';

const item = (o: Partial<StockItemWithLive> = {}): StockItemWithLive =>
  ({
    id: 'item-maggi',
    name: 'Maggi 2 Min',
    tallyName: 'Maggi 2 Min',
    baseUnit: 'Pcs',
    sellingPrice: 14,
    gstSlab: 12,
    hsnCode: '1902',
    aliases: ['maggi'],
    barcode: '8901058',
    liveStock: 20,
    ...o,
  }) as StockItemWithLive;

const line = (o: Partial<CartLine> = {}): CartLine =>
  ({
    lineId: 'L1',
    itemId: 'new_maggi_masala',
    itemName: 'Maggi Masala',
    tallyItemName: 'Maggi Masala',
    qty: 3,
    unit: 'Pcs',
    baseUnit: 'Pcs',
    conversionFactor: 1,
    baseQty: 3,
    rate: 0,
    isTaxInclusive: true,
    gstSlab: 5,
    isNewItem: true,
    gstNeedsPick: true,
    needsCheck: true,
    spokenText: 'maggi masala',
    heardText: 'maggi masala 3',
    checkReason: 'Not in your catalog yet',
    onPakkaBill: true,
    ...o,
  }) as CartLine;

describe('searchCatalogItems', () => {
  const catalog = [
    item(),
    item({ id: 'item-atta', name: 'Aashirvaad Atta 10Kg', aliases: ['atta'], barcode: undefined }),
    item({ id: 'item-tea', name: 'Tata Tea Gold', aliases: [], barcode: undefined }),
  ];

  it('matches name, alias and barcode, case-insensitive', () => {
    expect(searchCatalogItems(catalog, 'MAGGI').map((i) => i.id)).toEqual(['item-maggi']);
    expect(searchCatalogItems(catalog, 'atta').map((i) => i.id)).toEqual(['item-atta']);
    expect(searchCatalogItems(catalog, '890105').map((i) => i.id)).toEqual(['item-maggi']);
  });

  it('is empty for a blank query and caps the results', () => {
    expect(searchCatalogItems(catalog, '   ')).toEqual([]);
    const many = Array.from({ length: 20 }, (_, n) => item({ id: `m${n}`, name: `Masala ${n}` }));
    expect(searchCatalogItems(many, 'masala')).toHaveLength(8);
    expect(searchCatalogItems(many, 'masala', 3)).toHaveLength(3);
  });
});

describe('chooseCatalogItemForLine', () => {
  it('points the line at the catalog item and keeps qty and the spoken price', () => {
    const cart = [line({ rate: 15 })];
    const [out] = chooseCatalogItemForLine(cart, 'L1', item());
    expect(out.itemId).toBe('item-maggi');
    expect(out.itemName).toBe('Maggi 2 Min');
    expect(out.qty).toBe(3);
    expect(out.rate).toBe(15);
    expect(out.gstSlab).toBe(12);
    expect(out.hsnCode).toBe('1902');
    expect(out.baseQty).toBe(3);
  });

  it('takes the shop price when no price was on the line', () => {
    const [out] = chooseCatalogItemForLine([line({ rate: 0 })], 'L1', item({ sellingPrice: 14 }));
    expect(out.rate).toBe(14);
  });

  it('clears the new-item and check flags, so the line counts as verified', () => {
    const [out] = chooseCatalogItemForLine([line()], 'L1', item());
    expect(out.verified).toBe(true);
    expect(out.isNewItem).toBeUndefined();
    expect(out.needsCheck).toBe(false);
    expect(out.gstNeedsPick).toBe(false);
    expect(out.checkReason).toBeUndefined();
    expect(isProvisionalItemId(out.itemId)).toBe(false);
  });

  it('keeps the spoken word and other lines untouched', () => {
    const other = line({ lineId: 'L2', itemName: 'Tea', itemId: 'item-tea' });
    const out = chooseCatalogItemForLine([line(), other], 'L1', item());
    expect(out[0].spokenText).toBe('maggi masala');
    expect(out[1]).toBe(other);
  });

  it('uses the matching alternate pack unit when the spoken unit is a pack', () => {
    const packed = item({
      baseUnit: 'Pcs',
      alternateUnits: [{ unit: 'Box', conversionFactor: 12, sellingPrice: 150, aliases: [] }],
    } as Partial<StockItemWithLive>);
    const [out] = chooseCatalogItemForLine([line({ unit: 'Box', qty: 2, rate: 0 })], 'L1', packed);
    expect(out.unit).toBe('Box');
    expect(out.conversionFactor).toBe(12);
    expect(out.baseQty).toBe(24);
    expect(out.rate).toBe(150);
  });
});

describe('newProductForCartLine', () => {
  it('makes the line a new product with the typed name, keeping qty and price', () => {
    const [out] = newProductForCartLine([line({ rate: 20, itemName: 'Maggi Masala' })], 'L1', '  kurkure  masala ');
    expect(out.itemName).toBe('Kurkure Masala');
    expect(isProvisionalItemId(out.itemId)).toBe(true);
    expect(out.itemId).toBe('new_kurkure_masala');
    expect(out.qty).toBe(3);
    expect(out.rate).toBe(20);
    expect(out.isNewItem).toBe(true);
    expect(out.verified).toBe(true);
  });

  it('still asks for GST before the bill, since the product is new', () => {
    const [out] = newProductForCartLine([line({ gstSlab: 0 })], 'L1', 'Kurkure');
    expect(out.gstNeedsPick).toBe(true);
  });

  it('keeps the spoken word and the not-on-bill choice', () => {
    const [out] = newProductForCartLine([line({ onPakkaBill: false })], 'L1', 'Kurkure');
    expect(out.spokenText).toBe('maggi masala');
    expect(out.heardText).toBe('maggi masala 3');
    expect(out.onPakkaBill).toBe(false);
  });

  it('ignores an empty name', () => {
    const cart = [line()];
    expect(newProductForCartLine(cart, 'L1', '   ')).toEqual(cart);
  });
});
