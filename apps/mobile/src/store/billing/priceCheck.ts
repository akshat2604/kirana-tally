// Unusual-price check for offline / typed orders, the server's rule on the phone (drift item 5,
// owner decision 2026-12-01). Same statistics as apps/api/src/services/priceStats.ts
// (`priceCheckForLine`): the shop's own selling prices for the item over the last 90 days,
// robust median/MAD band, at least 5 prices. The phone uses the bills it holds; the cross-shop
// fallback needs the server and is not available offline.
import { checkPriceOutlier, robustPriceStats } from '@kirana/shared';
import type { FinalizedInvoice } from '@kirana/shared';
import type { CartLine, KachaSlip } from '../../types';

/** Same as the server's SHOP_MIN_SAMPLES and DEFAULT_DAYS. */
export const PRICE_MIN_SAMPLES = 5;
export const PRICE_WINDOW_DAYS = 90;

/** Paise per base unit, tax-inclusive, of each item's recent sales (pakka bills and kacha slips). */
export function shopPriceHistory(
  invoices: readonly FinalizedInvoice[],
  kachaSlips: readonly KachaSlip[] = [],
  now: Date = new Date(),
): Map<string, number[]> {
  const since = new Date(now.getTime() - PRICE_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const history = new Map<string, number[]>();
  const add = (itemId: string, ratePaise: number) => {
    const list = history.get(itemId) ?? [];
    list.push(ratePaise);
    history.set(itemId, list);
  };
  for (const inv of invoices) {
    if (inv.voucherType !== 'SALES' || inv.invoiceDate < since) continue;
    for (const line of inv.lines) {
      const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
      if (line.rate <= 0 || line.lineTotal <= 0 || baseQty <= 0) continue;
      add(line.itemId, Math.round((line.lineTotal * 100) / baseQty));
    }
  }
  for (const slip of kachaSlips) {
    if (slip.date < since) continue;
    for (const line of slip.lines) {
      const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
      const amount = line.overrideLineTotal ?? line.qty * line.rate;
      if (line.rate <= 0 || amount <= 0 || baseQty <= 0) continue;
      add(line.itemId, Math.round((amount * 100) / baseQty));
    }
  }
  return history;
}

/** The line's tax-inclusive price per base unit, in paise (as the server computes it). */
function linePricePaise(line: CartLine): number | undefined {
  const baseQty = line.baseQty ?? line.qty * (line.conversionFactor ?? 1);
  const gross =
    line.overrideLineTotal ??
    (line.isTaxInclusive ? line.qty * line.rate : line.qty * line.rate * (1 + line.gstSlab / 100));
  if (line.rate <= 0 || gross <= 0 || baseQty <= 0) return undefined;
  return Math.round((gross * 100) / baseQty);
}

/**
 * Marks catalog lines whose price is far from the shop's usual price as Check (billed, but the
 * shopkeeper must Verify). New items are left alone, as on the server.
 */
export function flagUnusualCartPrices(
  lines: readonly CartLine[],
  history: ReadonlyMap<string, readonly number[]>,
): CartLine[] {
  return lines.map((line) => {
    if (line.isNewItem) return line;
    const ratePaise = linePricePaise(line);
    const rates = history.get(line.itemId);
    if (ratePaise === undefined || !rates || rates.length < PRICE_MIN_SAMPLES) return line;
    const check = checkPriceOutlier(ratePaise, robustPriceStats([...rates]), { minSamples: PRICE_MIN_SAMPLES });
    if (!check.outlier) return line;
    return {
      ...line,
      needsCheck: true,
      verified: false,
      checkReason: `Unusual price: ${check.reason ?? 'far from the usual price'}`,
    };
  });
}
