// Pure helpers for the Bill tab hero card. No React Native imports, so they run under vitest.
import { todayTotals } from '../../store/billingLogic';

export type GreetingKey = 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening';

/** Greeting translation key for a local hour (0-23): morning before 12, afternoon before 17. */
export function greetingKeyForHour(hour: number): GreetingKey {
  if (hour < 12) return 'greetingMorning';
  if (hour < 17) return 'greetingAfternoon';
  return 'greetingEvening';
}

/**
 * Today's sales for the hero card: pakka invoices plus kacha slips (same split as the Past bills
 * summary), rounded to paise. Count is the number of bills and slips together.
 */
export function todaySalesForHero(
  invoices: readonly { invoiceDate: string; grandTotal: number }[],
  kachaSlips: readonly { date: string; total: number }[] | undefined,
  todayIso: string,
): { total: number; count: number } {
  const today = todayTotals(invoices, kachaSlips, todayIso);
  return {
    total: Math.round((today.pakka + today.kacha) * 100) / 100,
    count: today.pakkaCount + today.kachaCount,
  };
}

/** Up to two initials from a shop or customer name ("?" when empty). */
export function initialsFor(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || '?'
  );
}
