import { describe, expect, it } from 'vitest';
import { countBatchFilters, filterBatchRows } from '../src/components/batch/batchFilters';
import type { BatchRow } from '../src/store/kachaBatch';

function row(draftId: string, status: BatchRow['status']): BatchRow {
  return {
    draftId,
    date: '2026-11-30',
    customer: '',
    totalPaise: 0,
    status,
    checks: status === 'CHECK' ? 1 : 0,
    needsCustomer: false,
    paymentMode: 'CASH',
    source: 'PHOTO',
  };
}

const rows = [row('a', 'CHECK'), row('b', 'READY'), row('c', 'READY'), row('d', 'DONE')];

describe('batch filters', () => {
  it('counts every filter from the same rows', () => {
    expect(countBatchFilters(rows)).toEqual({ ALL: 4, CHECK: 1, READY: 2, DONE: 1 });
    expect(countBatchFilters([])).toEqual({ ALL: 0, CHECK: 0, READY: 0, DONE: 0 });
  });

  it('ALL keeps every row, in order', () => {
    expect(filterBatchRows(rows, 'ALL').map((r) => r.draftId)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('each status filter keeps only its rows', () => {
    expect(filterBatchRows(rows, 'CHECK').map((r) => r.draftId)).toEqual(['a']);
    expect(filterBatchRows(rows, 'READY').map((r) => r.draftId)).toEqual(['b', 'c']);
    expect(filterBatchRows(rows, 'DONE').map((r) => r.draftId)).toEqual(['d']);
  });
});
