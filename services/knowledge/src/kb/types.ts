/**
 * Data shapes for the knowledge base. Money is integer paise. Rates are tax-inclusive per base unit,
 * the same convention as price observations, so Tally and Kiran history can be compared directly.
 * No shop identity leaves `buildGlobalKnowledge`.
 */

export type KnowledgeConfidence = 'LOW' | 'MEDIUM' | 'HIGH';

/** One stock-item line of a Tally sales voucher, as pulled from TallyPrime. */
export interface TallyVoucherLine {
  shopId: string;
  voucherGuid: string;
  lineIndex: number;
  /** YYYY-MM-DD */
  voucherDate: string;
  voucherNumber: string;
  partyName: string;
  stockItemName: string;
  qty: number;
  /** Unit as Tally printed it on ACTUALQTY, e.g. "Pkt". */
  unit: string;
  /** Taxable amount of the line, positive, in paise. */
  taxablePaise: number;
  /** GST slab read from the line's sales ledger (e.g. "Sales @ 5%"). Undefined when not readable. */
  gstSlab?: number;
}

/** One sales line of a finalized Kiran invoice, derived from a price observation. */
export interface KiranSaleLine {
  shopId: string;
  invoiceId: string;
  itemId: string;
  itemName: string;
  canonicalKey: string;
  /** Base unit of the item. */
  unit: string;
  /** Tax-inclusive paise per base unit. */
  ratePaise: number;
  qtyBase: number;
  gstSlab?: number;
  /** True when the invoice went to a GST-registered buyer (a pakka tax invoice). Cash counter sales are not pakka. */
  pakka: boolean;
  /** ISO timestamp. */
  observedAt: string;
}

/** Catalog item as the knowledge base sees it (a subset of StockItem). */
export interface KbItemInput {
  id: string;
  name: string;
  tallyName?: string;
  baseUnit: string;
  /** Undefined while the GST rate is still pending for a provisional item. */
  gstSlab?: number;
}

export interface ShopKnowledgeInput {
  shopId: string;
  items: readonly KbItemInput[];
  tallyVoucherLines: readonly TallyVoucherLine[];
  kiranSaleLines: readonly KiranSaleLine[];
  /** Defaults to now. Passed in so rebuilds are deterministic in tests. */
  now?: Date;
}

/**
 * How often an item reaches Tally as a pakka (GST) bill, judged over the KB window.
 * PAKKA: usually on pakka bills. KACHA: usually kept off them. Undefined: too little evidence.
 */
export type PakkaCategory = 'PAKKA' | 'KACHA';

/** Shop-level knowledge for one item. */
export interface ItemKnowledge {
  shopId: string;
  /** Catalog itemId when the item is in the shop catalog, else the canonical price key. */
  itemKey: string;
  canonicalKey: string;
  itemName: string;
  baseUnit: string;
  /** Distinct Tally vouchers that contained the item. */
  tallyBillCount: number;
  /** Distinct Kiran invoices that contained the item. */
  kiranBillCount: number;
  /**
   * Distinct Kiran invoices that carried the item on a pakka line. These are pushed to Tally, so they
   * count toward "on Tally". Undefined on rows read back from storage that does not keep this field.
   */
  kiranPakkaBillCount?: number;
  /** Pakka/kacha classification from `pakkaCategoryFor`. Undefined when there is too little evidence. */
  pakkaCategory?: PakkaCategory;
  /**
   * The `onPakkaBillByDefault` value the knowledge base last wrote to the item, or undefined when it
   * has never written one. Used so an owner's own choice of the flag is never overwritten.
   */
  pakkaSetByKnowledge?: boolean;
  /** ISO timestamp of the latest sale from either source. */
  lastSoldAt?: string;
  medianRatePaise?: number;
  p10RatePaise?: number;
  p90RatePaise?: number;
  usualGstSlab?: number;
  /** Share of sales (lines) at the usual slab. */
  gstConsistency?: number;
  /** Share of sales (lines) that were on a pakka GST invoice. Undefined below 5 sales. */
  onPakkaShare?: number;
  confidence: KnowledgeConfidence;
  updatedAt: string;
}

/** Cross-shop knowledge for one canonical item. Carries no shop identities. */
export interface GlobalItemKnowledge {
  canonicalKey: string;
  itemName: string;
  baseUnit: string;
  shopCount: number;
  sampleCount: number;
  /** Median of the per-shop medians. */
  medianRatePaise?: number;
  p10RatePaise?: number;
  p90RatePaise?: number;
  usualGstSlab?: number;
  gstConsistency?: number;
  confidence: KnowledgeConfidence;
  updatedAt: string;
}
