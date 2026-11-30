// Client ids and rounding helpers.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
// ---------------------------------------------------------------------------
// ID & Rounding Utilities
// ---------------------------------------------------------------------------

export function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export function makeClientId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
