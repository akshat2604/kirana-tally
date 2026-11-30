// Barcode matching (primary and alternate pack barcodes).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { StockItemWithLive } from '../../types';

// ---------------------------------------------------------------------------
// Barcode Matching (Primary + Alternate Pack Barcodes)
// ---------------------------------------------------------------------------

export interface BarcodeMatchResult {
  item: StockItemWithLive;
  unit: string;
  conversionFactor: number;
  rate: number;
}

export function findItemByBarcode(
  rawCode: string,
  items: readonly StockItemWithLive[],
): BarcodeMatchResult | null {
  const code = rawCode.trim().toLowerCase();
  if (!code) return null;

  for (const item of items) {
    if (item.barcode && item.barcode.trim().toLowerCase() === code) {
      return {
        item,
        unit: item.baseUnit,
        conversionFactor: 1,
        rate: item.sellingPrice,
      };
    }

    const matchedAlt = item.alternateUnits?.find(
      (alt) => alt.barcode && alt.barcode.trim().toLowerCase() === code,
    );
    if (matchedAlt) {
      return {
        item,
        unit: matchedAlt.unit,
        conversionFactor: matchedAlt.conversionFactor,
        rate: matchedAlt.sellingPrice,
      };
    }
  }

  return null;
}
