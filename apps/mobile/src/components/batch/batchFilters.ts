/**
 * Filter chips for the Kacha to Pakka batch list. Pure, so it can be tested without React Native.
 * The filter names match the row status, except ALL.
 */
import type { BatchRow } from '../../store/kachaBatch';

export type BatchFilter = 'ALL' | 'CHECK' | 'READY' | 'DONE';

export const BATCH_FILTERS: readonly BatchFilter[] = ['ALL', 'CHECK', 'READY', 'DONE'];

export function countBatchFilters(rows: BatchRow[]): Record<BatchFilter, number> {
  return {
    ALL: rows.length,
    CHECK: rows.filter((row) => row.status === 'CHECK').length,
    READY: rows.filter((row) => row.status === 'READY').length,
    DONE: rows.filter((row) => row.status === 'DONE').length,
  };
}

export function filterBatchRows(rows: BatchRow[], filter: BatchFilter): BatchRow[] {
  return filter === 'ALL' ? rows : rows.filter((row) => row.status === filter);
}
