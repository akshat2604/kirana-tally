import type { StockItem } from './schemas.js';

/**
 * Whether a catalog item normally goes on the GST (pakka) bill.
 *
 * Shops often sell loose goods (cheeni, dal sold by the rupee) that they do not put on the GST
 * invoice. When the shop has not decided (`onPakkaBillByDefault` undefined), a loose item with
 * 0% GST or no HSN code defaults to "not on pakka bill"; everything else defaults to pakka.
 * An explicit `onPakkaBillByDefault` always wins.
 */
export function defaultOnPakkaBill(
  item: Pick<StockItem, 'isLooseItem' | 'gstSlab' | 'hsnCode' | 'onPakkaBillByDefault'>,
): boolean {
  if (item.onPakkaBillByDefault !== undefined) return item.onPakkaBillByDefault;
  if (item.isLooseItem && (item.gstSlab === 0 || !item.hsnCode)) return false;
  return true;
}
