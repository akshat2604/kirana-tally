// Catalog product picker for a voice/cart line.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import type { StockItem } from '@kirana/shared';
import type { CartLine } from '../../types';
import { round3 } from './ids';
import { invoiceLineToCartLine } from './cartLines';

/**
 * Points a cart line at a catalog item the shopkeeper picked in the product search (a voice line
 * that was a new item or a guess). Qty, and any price already on the line, stay. The item brings
 * its GST, HSN and base unit (or the matching alternate pack unit). The line counts as verified:
 * the shopkeeper chose it.
 */
export function chooseCatalogItemForLine(
  cart: readonly CartLine[],
  lineId: string,
  item: StockItem,
): CartLine[] {
  return cart.map((l) => {
    if (l.lineId !== lineId) return l;
    const alt =
      l.unit.toLowerCase() !== item.baseUnit.toLowerCase()
        ? item.alternateUnits?.find((a) => a.unit.toLowerCase() === l.unit.toLowerCase())
        : undefined;
    const factor = alt ? alt.conversionFactor : 1;
    const priceFromItem = alt ? alt.sellingPrice : item.sellingPrice;
    const next: CartLine = {
      ...l,
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName ?? item.name,
      gstSlab: item.gstSlab,
      unit: alt ? alt.unit : item.baseUnit,
      baseUnit: item.baseUnit,
      conversionFactor: factor,
      baseQty: round3(l.qty * factor),
      rate: l.rate > 0 ? l.rate : priceFromItem,
      verified: true,
      needsCheck: false,
      gstNeedsPick: false,
    };
    delete next.isNewItem;
    delete next.checkReason;
    delete next.note;
    if (item.hsnCode) next.hsnCode = item.hsnCode;
    else delete next.hsnCode;
    return next;
  });
}

/**
 * Turns a cart line into a new product with the name the shopkeeper typed. Qty and price stay. The
 * line counts as verified (the shopkeeper made it), but its GST is still asked before the bill.
 */
export function newProductForCartLine(
  cart: readonly CartLine[],
  lineId: string,
  name: string,
): CartLine[] {
  const spoken = name.trim().replace(/\s+/g, ' ');
  if (!spoken) return [...cart];
  return cart.map((l) => {
    if (l.lineId !== lineId) return l;
    const built = buildProvisionalInvoiceLine({ spokenName: spoken, qty: l.qty, unit: l.unit });
    const fresh = invoiceLineToCartLine(
      {
        ...built,
        rate: l.rate,
        ...(l.overrideLineTotal !== undefined ? { overrideLineTotal: l.overrideLineTotal } : {}),
      },
      {
        lineId: l.lineId,
        isNewItem: true,
        onPakkaBill: l.onPakkaBill,
        ...(l.spokenText ? { spokenText: l.spokenText } : {}),
        ...(l.heardText ? { heardText: l.heardText } : {}),
      },
    );
    return { ...fresh, verified: true };
  });
}
