import { round3, todayIsoDate } from '@kirana/shared';

// Client ids and rounding helpers.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
// ---------------------------------------------------------------------------
// ID & Rounding Utilities
// ---------------------------------------------------------------------------

export { round3, todayIsoDate };
export const getTodayIso = todayIsoDate;

export function makeClientId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
