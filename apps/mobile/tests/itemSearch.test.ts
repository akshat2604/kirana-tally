import { describe, expect, it } from 'vitest';
import { searchCatalogItems, type SearchableItem } from '../src/components/bill/billRows';

const items: (SearchableItem & { id: string })[] = [
  { id: 'sugar', name: 'Sugar (Loose Cheeni)', barcode: '8900001', aliases: [] },
  { id: 'oil', name: 'Fortune Oil 1L', barcode: '8900002', aliases: ['forchun'] },
  { id: 'atta', name: 'Aashirvaad Atta 10Kg', barcode: '8900003', aliases: ['atta'] },
  { id: 'soap', name: 'Lux Soap', barcode: null, aliases: [] },
];

const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe('searchCatalogItems', () => {
  it('finds a Hindi query against a Latin name', () => {
    expect(ids(searchCatalogItems(items, 'चीनी'))).toContain('sugar');
  });

  it('finds a Devanagari brand name against a Latin name', () => {
    expect(ids(searchCatalogItems(items, 'फॉर्च्यून'))).toEqual(['oil']);
  });

  it('lists a category by its English or Hindi name', () => {
    const more = [...items, { id: 'ghee', name: 'Saras Ghee 1L', barcode: null, aliases: [] }];
    expect(ids(searchCatalogItems(more, 'dairy'))).toEqual(['ghee']);
    expect(ids(searchCatalogItems(more, 'डेयरी'))).toEqual(['ghee']);
    expect(ids(searchCatalogItems(more, 'तेल'))).toContain('oil');
    expect(ids(searchCatalogItems(more, 'soap'))).toEqual(['soap']);
  });

  it('still finds a Latin query', () => {
    expect(ids(searchCatalogItems(items, 'fortune'))).toEqual(['oil']);
  });

  it('finds Aashirvaad for atta', () => {
    expect(ids(searchCatalogItems(items, 'atta'))).toContain('atta');
  });

  it('matches a barcode exactly as typed', () => {
    expect(ids(searchCatalogItems(items, '8900002'))).toEqual(['oil']);
  });

  it('returns an empty list for an empty query', () => {
    expect(searchCatalogItems(items, '')).toEqual([]);
    expect(searchCatalogItems(items, '   ')).toEqual([]);
  });
});
