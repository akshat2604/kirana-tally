// Bill date the shopkeeper may pick when making a bill: today or one of the last 7 days
// (owner decision 2026-12-01). Pure helpers, no React Native imports.
import { todayIsoDate } from '@kirana/shared';

export const BILL_DATE_DAYS_BACK = 7;

function shiftIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = Date.UTC(y!, (m ?? 1) - 1, d ?? 1) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Dates to offer, newest first: today (India) and the 7 days before it. */
export function billDateChoices(today: string = todayIsoDate()): string[] {
  return Array.from({ length: BILL_DATE_DAYS_BACK + 1 }, (_, i) => shiftIso(today, -i));
}

/** The date to put on the bill: the picked one when it is allowed, else today. */
export function resolveBillDate(picked: string | undefined, today: string = todayIsoDate()): string {
  return picked && billDateChoices(today).includes(picked) ? picked : today;
}
