/** Counter key for draft short references ("D-<n>"); not a real financial year, so it cannot clash with invoice counters. */
export const DRAFT_REF_COUNTER_YEAR = 'DRAFT';

export const DRAFT_REF_COUNTER_SERIES = 'D';

export function formatDraftShortRef(shortRef: number | undefined): string | undefined {
  return shortRef === undefined ? undefined : `D-${shortRef}`;
}
