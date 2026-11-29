// Pure helpers for the Bill tab rows. No React Native imports, so they run under vitest.
import type { CartLine } from '../../types';
import { cartLineAmount, unitWord } from '../../store/billingLogic';

type Lang = Parameters<typeof unitWord>[1];

/** Amount shown on a row: the override total when set, else qty x rate. */
export function billRowAmount(line: CartLine): number {
  return cartLineAmount(line);
}

/** A row with no price yet: the shopkeeper must tap it to set one. */
export function billRowUnpriced(line: CartLine): boolean {
  return cartLineAmount(line) <= 0;
}

/** Priced, but a new item or AI guess that is not verified yet (shows the Verify button). */
export function billRowAwaitingVerify(line: CartLine): boolean {
  return !billRowUnpriced(line) && Boolean(line.isNewItem || line.needsCheck) && !line.verified;
}

/** Same per-line rule as cartLinesNeedingVerification: the row is tinted and blocks the bill. */
export function billRowNeedsCheck(line: CartLine): boolean {
  return billRowUnpriced(line) || billRowAwaitingVerify(line);
}

/** Quantity with its unit word, e.g. "2 kg" (rounded to 3 decimals). */
export function billRowQtyText(line: CartLine, lang: Lang): string {
  const qty = Math.round(line.qty * 1000) / 1000;
  return `${qty} ${unitWord(line.unit, lang)}`;
}

/** First cart line that blocks the bill, so the Make bill button can open it. */
export function firstLineNeedingCheck(cart: readonly CartLine[]): CartLine | undefined {
  return cart.find(billRowNeedsCheck);
}

export interface KachaSummary {
  count: number;
  total: number;
}

/** Collapsed "Not on bill" line: how many lines and their total (rupees, 2 decimals). */
export function kachaSummary(lines: readonly CartLine[]): KachaSummary {
  const sum = lines.reduce((acc, line) => acc + cartLineAmount(line), 0);
  return { count: lines.length, total: Math.round(sum * 100) / 100 };
}
