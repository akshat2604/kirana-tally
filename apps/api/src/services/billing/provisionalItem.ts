import { type KiranStoreOperations } from '../../db/repository.js';
import {
  GstSlabSchema,
  type InvoiceLineInput,
  type StockItem,
  buildStockItemFromLine,
  canonicalPriceKey,
} from '@kirana/shared';

/**
 * Stock item for a new item heard in a bill. Its GST comes from the global knowledge base when that
 * knows the item with at least MEDIUM confidence (GST is then not pending); otherwise the line's
 * own slab is kept and GST stays pending for the Tally preflight.
 */
export async function provisionalStockItem(
  tx: KiranStoreOperations,
  shopId: string,
  line: InvoiceLineInput,
): Promise<StockItem> {
  const item = buildStockItemFromLine(shopId, line);
  const [global] = await tx.listGlobalKnowledge([canonicalPriceKey(line.itemName, line.baseUnit ?? line.unit)]);
  const slab = GstSlabSchema.safeParse(global?.usualGstSlab);
  if (global && slab.success && global.confidence !== 'LOW') {
    return { ...item, gstSlab: slab.data, gstPending: false };
  }
  return item;
}
