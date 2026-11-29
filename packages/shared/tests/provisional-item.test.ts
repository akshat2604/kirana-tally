import { describe, expect, it } from 'vitest';
import {
  buildProvisionalInvoiceLine,
  buildStockItemFromLine,
  isProvisionalItemId,
  provisionalItemIdFor,
} from '../src/index.js';

describe('provisional (new) items', () => {
  it('gives the same id to the same spoken name, including Devanagari', () => {
    expect(provisionalItemIdFor('Kurkure  Masala')).toBe('new_kurkure_masala');
    expect(provisionalItemIdFor('kurkure masala')).toBe('new_kurkure_masala');
    expect(provisionalItemIdFor('काजू')).toBe('new_काजू');
    expect(isProvisionalItemId('new_kaju')).toBe(true);
    expect(isProvisionalItemId('item-maggi-70g')).toBe(false);
  });

  it('prices a line from what was said and suggests GST from the HSN table', () => {
    const line = buildProvisionalInvoiceLine({ spokenName: 'kurkure', qty: 3, spokenAmount: 50 });
    expect(line).toMatchObject({ itemName: 'Kurkure', qty: 3, rate: 16.67, overrideLineTotal: 50, unit: 'Pcs' });
    const unpriced = buildProvisionalInvoiceLine({ spokenName: 'kaju', unit: 'kg' });
    expect(unpriced).toMatchObject({ rate: 0, unit: 'Kg', qty: 1 });
  });

  it('builds a gstPending inventory record from a billed line', () => {
    const line = buildProvisionalInvoiceLine({ spokenName: 'kurkure', qty: 2, spokenAmount: 40 });
    const item = buildStockItemFromLine('shop-1', line, 'kurkure');
    expect(item).toMatchObject({ id: 'new_kurkure', name: 'Kurkure', gstPending: true, sellingPrice: 20, openingStock: 0 });
    expect(item.aliases).toEqual(['kurkure']);
  });

  it('marks where the GST slab came from: DEFAULT (no hint), HINT (HSN table), GIVEN (spoken or passed)', () => {
    const none = buildProvisionalInvoiceLine({ spokenName: 'zzqq widget', spokenAmount: 20 });
    expect(none).toMatchObject({ gstSlab: 5, gstSource: 'DEFAULT' });
    const hinted = buildProvisionalInvoiceLine({ spokenName: 'maggi', spokenAmount: 20 });
    expect(hinted.gstSource).toBe('HINT');
    const given = buildProvisionalInvoiceLine({ spokenName: 'zzqq widget', gstSlab: 18 });
    expect(given).toMatchObject({ gstSlab: 18, gstSource: 'GIVEN' });
  });
});
