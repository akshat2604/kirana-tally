import { describe, expect, it } from 'vitest';
import { findDuplicateItems, itemSaleCounts, itemSizeSignature } from '../src/store/itemDuplicates';
import { duplicatePairKey } from '../src/store/duplicates';
import type { AppPersistedSnapshot, StockItemWithLive } from '../src/types';
import { dismissDuplicateItemPairSnapshot } from '../src/store/actions/masters';

function item(id: string, name: string, extra: Partial<StockItemWithLive> = {}): StockItemWithLive {
  return {
    id,
    shopId: 'shop-1',
    name,
    tallyName: name,
    gstSlab: 5,
    baseUnit: 'Pcs',
    sellingPrice: 100,
    isTaxInclusive: true,
    isQuickItem: false,
    aliases: [],
    openingStock: 0,
    liveStock: 0,
    ...extra,
  };
}

describe('itemSizeSignature', () => {
  it('reads number and unit, with spelling variants treated as the same unit', () => {
    expect(itemSizeSignature('Fortune Oil 1 Litre')).toBe(itemSizeSignature('Fortune Oil 1L'));
    expect(itemSizeSignature('Atta 5 kg')).toBe(itemSizeSignature('Atta 5Kg'));
    expect(itemSizeSignature('Maggi 70 gm')).toBe(itemSizeSignature('Maggi 70g'));
  });

  it('is empty for a name without a size', () => {
    expect(itemSizeSignature('Lux Soap')).toBe('');
  });

  it('differs for different sizes', () => {
    expect(itemSizeSignature('Fortune Oil 1L')).not.toBe(itemSizeSignature('Fortune Oil 5L'));
    expect(itemSizeSignature('Wire 16 mm')).not.toBe(itemSizeSignature('Wire 12 mm'));
  });
});

describe('itemSaleCounts', () => {
  it('counts invoice lines per item id', () => {
    const counts = itemSaleCounts([
      { lines: [{ itemId: 'a' }, { itemId: 'b' }] },
      { lines: [{ itemId: 'a' }] },
    ]);
    expect(counts.get('a')).toBe(2);
    expect(counts.get('b')).toBe(1);
    expect(counts.get('c')).toBeUndefined();
  });
});

describe('dismissDuplicateItemPairSnapshot', () => {
  const base = { dismissedDuplicateItemPairs: [] as string[] } as unknown as AppPersistedSnapshot;

  it('adds the unordered pair key to the item list', () => {
    const next = dismissDuplicateItemPairSnapshot(base, 'b', 'a');
    expect(next?.dismissedDuplicateItemPairs).toEqual(['a|b']);
  });

  it('returns null when the pair is already dismissed', () => {
    const once = dismissDuplicateItemPairSnapshot(base, 'a', 'b')!;
    expect(dismissDuplicateItemPairSnapshot(once, 'b', 'a')).toBeNull();
  });

  it('keeps item and customer dismissals in separate lists', () => {
    const withParty = { ...base, dismissedDuplicatePairs: ['a|b'] } as unknown as AppPersistedSnapshot;
    const next = dismissDuplicateItemPairSnapshot(withParty, 'a', 'b');
    expect(next?.dismissedDuplicatePairs).toEqual(['a|b']);
    expect(next?.dismissedDuplicateItemPairs).toEqual(['a|b']);
  });
});

describe('findDuplicateItems: matching rules', () => {
  it('pairs items with the same name, ignoring case and spacing', () => {
    const pairs = findDuplicateItems([item('a', 'Lux Soap'), item('b', '  lux   SOAP ')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('SAME_NAME');
  });

  it('pairs a Devanagari name with its Latin spelling', () => {
    const pairs = findDuplicateItems([item('a', 'नमक'), item('b', 'Namak')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('SCRIPT');
  });

  it('pairs names that sound the same (cheeni / chini)', () => {
    const pairs = findDuplicateItems([item('a', 'Cheeni'), item('b', 'Chini')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('SOUND');
  });

  it('pairs when all words of the shorter name are inside the longer (2+ shared words)', () => {
    const pairs = findDuplicateItems([item('a', 'Fortune Oil'), item('b', 'Fortune Oil Tin')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('WORDS');
  });

  it('does not pair one shared word only', () => {
    expect(findDuplicateItems([item('a', 'Sugar'), item('b', 'Sugar Safed Daana')])).toEqual([]);
  });

  it('pairs when one item alias equals the other item name', () => {
    const pairs = findDuplicateItems([
      item('a', 'Maggi Noodles', { aliases: ['Maggi Masala'] }),
      item('b', 'Maggi Masala'),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.kind).toBe('ALIAS');
  });

  it('pairs names with the same size written differently', () => {
    const pairs = findDuplicateItems([item('a', 'Fortune Oil 1 Litre'), item('b', 'Fortune Oil 1L')]);
    expect(pairs).toHaveLength(1);
  });

  it('returns nothing for unrelated items', () => {
    expect(findDuplicateItems([item('a', 'Lux Soap'), item('b', 'Tata Salt')])).toEqual([]);
  });
});

describe('findDuplicateItems: never pair', () => {
  it('different sizes, even when the words match', () => {
    expect(findDuplicateItems([item('a', 'Fortune Oil 1L'), item('b', 'Fortune Oil 5L')])).toEqual([]);
  });

  it('different sizes for weight and length units', () => {
    expect(findDuplicateItems([item('a', 'Aashirvaad Atta 5kg'), item('b', 'Aashirvaad Atta 10kg')])).toEqual([]);
    expect(findDuplicateItems([item('a', 'Wire 16 mm'), item('b', 'Wire 12 mm')])).toEqual([]);
  });

  it('a sized item and an unsized item with the same words', () => {
    expect(findDuplicateItems([item('a', 'Atta'), item('b', 'Atta 5kg')])).toEqual([]);
  });

  it('different base units, unless one is a new item (gstPending)', () => {
    expect(findDuplicateItems([item('a', 'Sugar', { baseUnit: 'Kg' }), item('b', 'Sugar', { baseUnit: 'Pcs' })])).toEqual([]);
    const pairs = findDuplicateItems([
      item('a', 'Sugar', { baseUnit: 'Kg' }),
      item('b', 'Sugar', { baseUnit: 'Pcs', gstPending: true }),
    ]);
    expect(pairs).toHaveLength(1);
  });

  it('two items that both came from Tally (both have a tallyGuid)', () => {
    const pairs = findDuplicateItems([
      item('a', 'Parle-G', { tallyGuid: 'guid-a' }),
      item('b', 'Parle G', { tallyGuid: 'guid-b' }),
    ]);
    expect(pairs).toEqual([]);
  });

  it('never pairs an item with itself', () => {
    expect(findDuplicateItems([item('a', 'Lux Soap')])).toEqual([]);
  });
});

describe('findDuplicateItems: keep rule and options', () => {
  it('keeps the Tally-imported item even when the other sold more', () => {
    const pairs = findDuplicateItems(
      [item('a', 'Tata Salt', { tallyGuid: 'guid-a' }), item('b', 'Tata Salt')],
      { saleCounts: new Map([['b', 50]]) },
    );
    expect(pairs[0]!.keep.id).toBe('a');
    expect(pairs[0]!.duplicate.id).toBe('b');
  });

  it('keeps the item with more sales when neither is from Tally', () => {
    const pairs = findDuplicateItems([item('a', 'Tata Salt'), item('b', 'Tata Salt')], {
      saleCounts: new Map([['b', 3], ['a', 1]]),
    });
    expect(pairs[0]!.keep.id).toBe('b');
  });

  it('falls back to the longer name when sales tie', () => {
    const pairs = findDuplicateItems([item('a', 'Fortune Oil'), item('b', 'Fortune Oil Tin')]);
    expect(pairs[0]!.keep.id).toBe('b');
  });

  it('skips dismissed pairs', () => {
    const dismissed = new Set([duplicatePairKey('a', 'b')]);
    expect(findDuplicateItems([item('a', 'Lux Soap'), item('b', 'Lux Soap')], { dismissed })).toEqual([]);
  });

  it('keeps a pair listed once even when several rules match it', () => {
    const pairs = findDuplicateItems([item('a', 'Lux Soap'), item('b', 'Lux Soap', { aliases: ['Lux Soap'] })]);
    expect(pairs).toHaveLength(1);
  });
});
