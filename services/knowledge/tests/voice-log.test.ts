import { describe, expect, it } from 'vitest';
import {
  catalogVersion,
  labelFromFinalBill,
  redactForExport,
  redactText,
  toTrainingJsonl,
  type VoiceLogFinalLine,
  type VoiceLogRecord,
} from '../src/index.js';

const base = (over: Partial<VoiceLogRecord> = {}): VoiceLogRecord => ({
  id: 'vl-1',
  shopId: 'shop-1',
  createdAt: '2026-11-20T10:00:00.000Z',
  channel: 'COUNTER_APP',
  transcript: 'Ramesh ji ko 2 kilo cheeni aur 1 Fortune tel',
  model: 'gemini-test',
  parserSource: 'GEMINI',
  parsedLines: [
    { itemText: 'cheeni', qty: 2, unit: 'Kg', status: 'MATCHED', matchedItemId: 'item-sugar', matchedItemName: 'Sugar' },
    { itemText: 'tel', qty: 1, unit: 'Ltr', unitRate: 180, status: 'MATCHED', matchedItemId: 'item-oil', matchedItemName: 'Fortune Oil 1L' },
    { itemText: 'maggi', qty: 3, unit: 'Pcs', status: 'MATCHED', matchedItemId: 'item-maggi', matchedItemName: 'Maggi' },
  ],
  ...over,
});

const line = (itemId: string, itemName: string, qty: number, rate: number, unit = 'Kg'): VoiceLogFinalLine => ({
  itemId,
  itemName,
  qty,
  unit,
  rate,
  lineTotal: qty * rate,
});

describe('labelFromFinalBill', () => {
  it('marks unchanged lines KEPT and finds nothing added when the bill matches the voice order', () => {
    const label = labelFromFinalBill(base(), [
      line('item-sugar', 'Sugar', 2, 50),
      line('item-oil', 'Fortune Oil 1L', 1, 180, 'Ltr'),
      line('item-maggi', 'Maggi', 3, 14, 'Pcs'),
    ]);
    expect(label.diffs.map((d) => d.diff)).toEqual(['KEPT', 'KEPT', 'KEPT']);
    expect(label.addedByOwner).toEqual([]);
    expect(label.source).toBe('FINAL_BILL');
  });

  it('detects an edited quantity, an edited rate, a removed line and an owner-added line', () => {
    const record = base({
      parsedLines: [
        { itemText: 'cheeni', qty: 2, unit: 'Kg', status: 'MATCHED', matchedItemId: 'item-sugar', matchedItemName: 'Sugar' },
        { itemText: 'tel', qty: 1, unit: 'Ltr', unitRate: 180, status: 'MATCHED', matchedItemId: 'item-oil', matchedItemName: 'Fortune Oil 1L' },
        { itemText: 'maggi', qty: 3, unit: 'Pcs', status: 'MATCHED', matchedItemId: 'item-maggi', matchedItemName: 'Maggi' },
      ],
    });
    const label = labelFromFinalBill(record, [
      line('item-sugar', 'Sugar', 3, 50), // owner bumped qty
      line('item-oil', 'Fortune Oil 1L', 1, 175, 'Ltr'), // owner changed rate
      line('item-tea', 'Tata Tea', 1, 120, 'Pcs'), // owner added this
    ]);
    expect(label.diffs).toEqual([
      { parsedIndex: 0, diff: 'EDITED_QTY', finalIndex: 0 },
      { parsedIndex: 1, diff: 'EDITED_RATE', finalIndex: 1 },
      { parsedIndex: 2, diff: 'REMOVED' },
    ]);
    expect(label.addedByOwner).toEqual([2]);
  });

  it('pairs by name when the item id was re-created, and reports CHANGED_ITEM for a swapped item', () => {
    const record = base({
      parsedLines: [
        { itemText: 'chai', qty: 2, unit: 'Pcs', status: 'NEW_ITEM', isNewItem: true },
        { itemText: 'cheeni', qty: 1, unit: 'Kg', status: 'MATCHED', matchedItemId: 'item-sugar', matchedItemName: 'Sugar' },
      ],
    });
    const label = labelFromFinalBill(record, [
      line('item-tea-new', 'Chai', 2, 10, 'Pcs'), // same name as the heard item, new id
      line('item-salt', 'Tata Salt', 1, 25, 'Kg'), // owner swapped the sugar line for salt (same qty and unit)
    ]);
    expect(label.diffs[0]).toEqual({ parsedIndex: 0, diff: 'KEPT', finalIndex: 0 });
    expect(label.diffs[1]).toEqual({ parsedIndex: 1, diff: 'CHANGED_ITEM', finalIndex: 1 });
    expect(label.addedByOwner).toEqual([]);
  });

  it('does not count lines that were already on the cart before this recording as added by the owner', () => {
    const record = base({
      parsedLines: [],
      currentCartContext: [{ itemId: 'item-sugar', itemName: 'Sugar', qty: 2, unit: 'Kg' }],
    });
    const label = labelFromFinalBill(record, [line('item-sugar', 'Sugar', 2, 50)], {
      invoiceId: 'inv-1',
      invoiceNumber: '26-27/C-0007',
      labeledAt: '2026-11-20T10:05:00.000Z',
    });
    expect(label.addedByOwner).toEqual([]);
    expect(label.invoiceNumber).toBe('26-27/C-0007');
    expect(label.labeledAt).toBe('2026-11-20T10:05:00.000Z');
  });
});

describe('redaction', () => {
  it('replaces party names and phone numbers in text', () => {
    const out = redactText('Ramesh Sharma ko bolo 9876543210 aur +91 98765 43210 par', {
      partyNames: ['Ramesh Sharma'],
    });
    expect(out).toBe('<CUSTOMER> ko bolo <PHONE> aur <PHONE> par');
  });

  it('catches a single spoken word of a party name, but not a word inside another word', () => {
    expect(redactText('Sharma ji ka udhaar', { partyNames: ['Suresh Sharma'] })).toBe(
      '<CUSTOMER> ji ka udhaar',
    );
    expect(redactText('Rameshwar ka atta', { partyNames: ['Ramesh'] })).toBe('Rameshwar ka atta');
  });

  it('redacts the record: transcript, input text, raw model output and cart names', () => {
    const record = base({
      inputText: 'Ramesh ko 9876543210 wala',
      rawModelOutput: { partyText: 'Ramesh Sharma', lines: [{ rawText: 'Ramesh ke liye cheeni' }] },
      currentCartContext: [{ itemId: 'item-sugar', itemName: 'Sugar Ramesh Special', qty: 1, unit: 'Kg' }],
    });
    const safe = redactForExport(record, { partyNames: ['Ramesh Sharma'] });
    const text = JSON.stringify(safe);
    expect(text).not.toContain('Ramesh');
    expect(text).not.toContain('9876543210');
    expect(safe.inputText).toBe('<CUSTOMER> ko <PHONE> wala');
    // The original record is not mutated.
    expect(record.transcript).toContain('Ramesh');
  });
});

describe('toTrainingJsonl', () => {
  it('writes one JSON object per line with relative audio path and label target', () => {
    const labeled = base({
      audio: { path: 'audio/shop-1/2026-11/vl-1.m4a', mimeType: 'audio/mp4', bytes: 12, sha256: 'abc' },
    });
    labeled.label = labelFromFinalBill(labeled, [line('item-sugar', 'Sugar', 2, 50)], {
      invoiceId: 'inv-1',
      invoiceNumber: '26-27/C-0001',
      labeledAt: '2026-11-20T10:05:00.000Z',
    });
    const unlabeled = base({ id: 'vl-2' });

    const out = toTrainingJsonl([labeled, unlabeled], { partyNames: ['Ramesh Sharma'] });
    const rows = out.trimEnd().split('\n').map((l) => JSON.parse(l));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'vl-1',
      labeled: true,
      audio: { path: 'audio/shop-1/2026-11/vl-1.m4a', mimeType: 'audio/mp4', sha256: 'abc' },
      target: { invoiceNumber: '26-27/C-0001', lines: [expect.objectContaining({ itemId: 'item-sugar' })] },
    });
    expect(rows[1]).toMatchObject({ id: 'vl-2', labeled: false, audio: null, target: null });
    expect(out).not.toContain('Ramesh');
  });

  it('returns an empty string for no records', () => {
    expect(toTrainingJsonl([])).toBe('');
  });
});

describe('catalogVersion', () => {
  it('is order-independent and changes when the catalog changes', () => {
    expect(catalogVersion(['b', 'a'])).toEqual(catalogVersion(['a', 'b']));
    expect(catalogVersion(['a', 'b']).count).toBe(2);
    expect(catalogVersion(['a', 'b', 'c']).hash).not.toBe(catalogVersion(['a', 'b']).hash);
  });
});
