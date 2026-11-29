import { describe, expect, it } from 'vitest';
import { lineDiff, type FinalLine, type LabelDiff, type ParsedLine } from '../src/lineDiff';

const understood: ParsedLine[] = [
  { itemText: 'tel', qty: 2, unit: 'Pcs', unitRate: 100, status: 'MATCHED', matchedItemName: 'Fortune Oil' },
  { itemText: 'atta', qty: 5, unit: 'Kg', unitRate: 40, status: 'MATCHED', matchedItemName: 'Atta' },
  { itemText: 'maggi', qty: 3, unit: 'Pcs', unitRate: 14, status: 'MATCHED', matchedItemName: 'Maggi' },
];

const approved: FinalLine[] = [
  { itemId: 'i1', itemName: 'Fortune Oil', qty: 2, unit: 'Pcs', rate: 100, lineTotal: 200 },
  { itemId: 'i2', itemName: 'Atta', qty: 10, unit: 'Kg', rate: 40, lineTotal: 400 },
  { itemId: 'i9', itemName: 'Salt', qty: 1, unit: 'Pcs', rate: 20, lineTotal: 20 },
];

const diffs: LabelDiff[] = [
  { parsedIndex: 0, diff: 'KEPT', finalIndex: 0 },
  { parsedIndex: 1, diff: 'EDITED_QTY', finalIndex: 1 },
  { parsedIndex: 2, diff: 'REMOVED' },
];

describe('lineDiff', () => {
  it('pairs kept, edited, removed and owner-added lines', () => {
    const rows = lineDiff(understood, approved, diffs);
    expect(rows.map((r) => r.kind)).toEqual(['KEPT', 'EDITED_QTY', 'REMOVED', 'ADDED']);
    expect(rows[0].left?.itemText).toBe('tel');
    expect(rows[0].right?.itemName).toBe('Fortune Oil');
    expect(rows[1].left?.qty).toBe(5);
    expect(rows[1].right?.qty).toBe(10);
    expect(rows[2].left?.itemText).toBe('maggi');
    expect(rows[2].right).toBeUndefined();
    expect(rows[3].left).toBeUndefined();
    expect(rows[3].right?.itemName).toBe('Salt');
  });

  it('keeps the diff kind the label gave for a changed item or rate', () => {
    const rows = lineDiff(
      [{ itemText: 'tel', qty: 1, status: 'MATCHED' }],
      [{ itemId: 'i3', itemName: 'Sunflower Oil', qty: 1, unit: 'Pcs', rate: 90, lineTotal: 90 }],
      [{ parsedIndex: 0, diff: 'CHANGED_ITEM', finalIndex: 0 }],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('CHANGED_ITEM');
    expect(rows[0].right?.itemName).toBe('Sunflower Oil');
  });

  it('returns an empty list when there is nothing on either side', () => {
    expect(lineDiff([], [], [])).toEqual([]);
  });
});
