import { describe, expect, it } from 'vitest';
import { itemCategoryFor } from '../src/components/bill/itemCategory';

describe('itemCategoryFor', () => {
  it('tags oil, flour, sugar, soap and dairy names', () => {
    expect(itemCategoryFor('Fortune Oil 1L')?.key).toBe('oil');
    expect(itemCategoryFor('Aashirvaad Atta 10Kg')?.key).toBe('flour');
    expect(itemCategoryFor('Sugar (Loose Cheeni)')?.key).toBe('sugar_salt');
    expect(itemCategoryFor('Lux Soap')?.key).toBe('soap_care');
    expect(itemCategoryFor('Saras Ghee 500g')?.key).toBe('dairy');
  });

  it('gives labels in English and Hindi with the emoji', () => {
    expect(itemCategoryFor('Fortune Oil 1L')).toEqual({
      key: 'oil',
      emoji: '🛢️',
      labelEn: 'Oil',
      labelHi: 'तेल',
    });
  });

  it('returns undefined when no keyword matches', () => {
    expect(itemCategoryFor('Mystery Gadget 5')).toBeUndefined();
    expect(itemCategoryFor('')).toBeUndefined();
  });
});
