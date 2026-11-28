import type {
  GstMode,
  GstSlab,
  GstSlabSummary,
  HsnSummaryRow,
  InvoiceLineInput,
  InvoiceLineItem,
} from './schemas.js';

// ---------------------------------------------------------------------------
// Indian GST State & Union Territory Code Registry
// ---------------------------------------------------------------------------

export const INDIAN_STATE_CODES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman and Diu',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
};

const STATE_NAME_ALIASES: Readonly<Record<string, string>> = {
  orissa: '21',
  pondicherry: '34',
  'nct of delhi': '07',
  'new delhi': '07',
  'jammu & kashmir': '01',
  'j&k': '01',
  'dadra and nagar haveli': '26',
  'andaman & nicobar islands': '35',
  'andaman and nicobar': '35',
  uttaranchal: '05',
};

const GSTIN_FORMAT_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Extracts the 2-digit Indian GST state code from a valid 15-character GSTIN.
 * Returns `undefined` if the GSTIN is missing, malformed, or uses an unknown state code.
 */
export function getStateCodeFromGstin(gstin?: string | null): string | undefined {
  if (!gstin) return undefined;
  const normalized = gstin.trim().toUpperCase();
  if (!GSTIN_FORMAT_RE.test(normalized)) return undefined;
  const code = normalized.slice(0, 2);
  return code in INDIAN_STATE_CODES ? code : undefined;
}

/**
 * Returns the canonical state/UT name for a 2-digit GST state code.
 */
export function getStateNameFromCode(stateCode?: string | null): string | undefined {
  if (!stateCode) return undefined;
  return INDIAN_STATE_CODES[stateCode.trim()];
}

/**
 * Resolves a state name (case-insensitive, supports common legacy aliases like Orissa)
 * to its 2-digit Indian GST state code.
 */
export function getStateCodeFromName(stateName?: string | null): string | undefined {
  if (!stateName) return undefined;
  const normalized = stateName.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized in STATE_NAME_ALIASES) {
    return STATE_NAME_ALIASES[normalized];
  }
  for (const [code, name] of Object.entries(INDIAN_STATE_CODES)) {
    if (name.toLowerCase() === normalized) {
      return code;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Paise-Safe Rounding & Integer Arithmetic Helpers
// ---------------------------------------------------------------------------

/**
 * Converts a rupee amount into exact integer paise using symmetric half-away-from-zero rounding.
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new RangeError(`Expected finite rupee amount, received: ${rupees}`);
  }
  const sign = rupees < 0 ? -1 : 1;
  const abs = Math.abs(rupees);
  const paise = Math.round((abs + Number.EPSILON * Math.max(1, abs) * 100) * 100);
  return paise === 0 ? 0 : sign * paise;
}

/**
 * Converts integer paise back to a 2-decimal rupee number, avoiding `-0`.
 */
export function fromPaise(paise: number): number {
  const val = Math.round(paise) / 100;
  return val === 0 ? 0 : val;
}

/**
 * Rounds a number to 2 decimal places (paise precision) without IEEE-754 drift.
 */
export function round2(value: number): number {
  return fromPaise(toPaise(value));
}

/**
 * Rounds a quantity to 3 decimal places (gram / millilitre precision).
 */
function round3(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const rounded = Math.round((abs + Number.EPSILON * Math.max(1, abs) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : sign * rounded;
}

/**
 * Exact non-negative integer division with half-up rounding: round(numerator / denominator).
 */
function divRoundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((numerator * 2 + denominator) / (2 * denominator));
}

// ---------------------------------------------------------------------------
// GST Line & Invoice Calculation Engine
// ---------------------------------------------------------------------------

export interface GstLineCalculationOptions {
  gstMode: GstMode;
  isInterState: boolean;
}

interface InternalLinePaise {
  line: InvoiceLineItem;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

function calculateGstLineInternal(
  input: InvoiceLineInput,
  options: GstLineCalculationOptions,
): InternalLinePaise {
  if (input.qty <= 0 || !Number.isFinite(input.qty)) {
    throw new RangeError(`Line quantity must be positive, received: ${input.qty}`);
  }
  if (input.rate < 0 || !Number.isFinite(input.rate)) {
    throw new RangeError(`Line rate must be non-negative, received: ${input.rate}`);
  }
  if (
    input.overrideLineTotal !== undefined &&
    (input.overrideLineTotal < 0 || !Number.isFinite(input.overrideLineTotal))
  ) {
    throw new RangeError(
      `overrideLineTotal must be non-negative, received: ${input.overrideLineTotal}`,
    );
  }

  const effectiveSlab: GstSlab = options.gstMode === 'REGULAR' ? input.gstSlab : 0;
  const tallyItemName = input.tallyItemName ?? input.itemName;

  // Determine whether this line is back-calculated from a target gross total:
  // true when isTaxInclusive is set OR when an explicit rupee overrideLineTotal is provided.
  const hasOverride = input.overrideLineTotal !== undefined;
  const grossPaise = hasOverride
    ? toPaise(input.overrideLineTotal!)
    : toPaise(input.qty * input.rate);

  let taxablePaise: number;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  let cgstRate = 0;
  let sgstRate = 0;
  let igstRate = 0;
  let lineTotalPaise: number;

  if (effectiveSlab === 0) {
    taxablePaise = grossPaise;
    lineTotalPaise = grossPaise;
  } else if (input.isTaxInclusive || hasOverride) {
    // Tax-inclusive MRP / fixed-rupee billing:
    // Guarantee exact paise identity: taxablePaise + taxPaise === grossPaise
    // AND for intra-state guarantee CGST === SGST (required by Indian GSTN validation).
    lineTotalPaise = grossPaise;
    if (options.isInterState) {
      igstRate = effectiveSlab;
      igstPaise = divRoundHalfUp(grossPaise * effectiveSlab, 100 + effectiveSlab);
      taxablePaise = grossPaise - igstPaise;
    } else {
      const halfRate = effectiveSlab / 2;
      cgstRate = halfRate;
      sgstRate = halfRate;
      const halfTaxPaise = divRoundHalfUp(
        grossPaise * effectiveSlab,
        2 * (100 + effectiveSlab),
      );
      cgstPaise = halfTaxPaise;
      sgstPaise = halfTaxPaise;
      taxablePaise = grossPaise - (cgstPaise + sgstPaise);
    }
  } else {
    // Tax-exclusive pricing (typical B2B / wholesale rate):
    taxablePaise = grossPaise;
    if (options.isInterState) {
      igstRate = effectiveSlab;
      igstPaise = divRoundHalfUp(taxablePaise * effectiveSlab, 100);
      lineTotalPaise = taxablePaise + igstPaise;
    } else {
      const halfRate = effectiveSlab / 2;
      cgstRate = halfRate;
      sgstRate = halfRate;
      // halfRate = effectiveSlab / 2, so tax = taxablePaise * effectiveSlab / 200
      const halfTaxPaise = divRoundHalfUp(taxablePaise * effectiveSlab, 200);
      cgstPaise = halfTaxPaise;
      sgstPaise = halfTaxPaise;
      lineTotalPaise = taxablePaise + cgstPaise + sgstPaise;
    }
  }

  const conversionFactor = input.conversionFactor ?? 1;
  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw new RangeError(
      `Line conversionFactor must be positive, received: ${conversionFactor}`,
    );
  }
  const baseQty =
    input.baseQty !== undefined ? round3(input.baseQty) : round3(input.qty * conversionFactor);
  const baseUnit = input.baseUnit ?? (conversionFactor === 1 ? input.unit : undefined);

  const line: InvoiceLineItem = {
    itemId: input.itemId,
    itemName: input.itemName,
    tallyItemName,
    ...(input.hsnCode !== undefined ? { hsnCode: input.hsnCode } : {}),
    qty: input.qty,
    unit: input.unit,
    conversionFactor,
    ...(baseUnit !== undefined ? { baseUnit } : {}),
    baseQty,
    rate: input.rate,
    isTaxInclusive: input.isTaxInclusive,
    gstSlab: effectiveSlab,
    taxableValue: fromPaise(taxablePaise),
    cgstRate,
    cgstAmount: fromPaise(cgstPaise),
    sgstRate,
    sgstAmount: fromPaise(sgstPaise),
    igstRate,
    igstAmount: fromPaise(igstPaise),
    lineTotal: fromPaise(lineTotalPaise),
  };

  return {
    line,
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    lineTotalPaise,
  };
}

/**
 * Calculates a single GST line item with exact paise-safe arithmetic.
 * Supports tax-inclusive (kirana MRP), tax-exclusive (B2B), intra-state (CGST+SGST),
 * inter-state (IGST), and Composition / Non-GST modes.
 */
export function calculateGstLine(
  input: InvoiceLineInput,
  options: GstLineCalculationOptions,
): InvoiceLineItem {
  return calculateGstLineInternal(input, options).line;
}

export interface GstInvoiceCalculationOptions {
  gstMode: GstMode;
  shopStateCode: string;
  partyStateCode?: string;
  partyGstin?: string;
  /** Round grandTotal to nearest Rs 1 (max +/- Rs 0.50). Defaults to `true`. */
  enableRoundOff?: boolean;
}

export interface GstInvoiceCalculationResult {
  isInterState: boolean;
  resolvedPartyStateCode: string;
  lines: InvoiceLineItem[];
  gstSummary: GstSlabSummary[];
  hsnSummary: HsnSummaryRow[];
  totalTaxableValue: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalTax: number;
  subtotal: number;
  roundOff: number;
  grandTotal: number;
}

/**
 * Calculates a complete Indian GST invoice from raw line inputs.
 * Guarantees exact paise invariant:
 *   `round2(totalTaxableValue + totalCgst + totalSgst + totalIgst + roundOff) === grandTotal`
 */
export function calculateGstInvoice(
  lineInputs: readonly InvoiceLineInput[],
  options: GstInvoiceCalculationOptions,
): GstInvoiceCalculationResult {
  const shopState = options.shopStateCode.trim();
  const gstinState = getStateCodeFromGstin(options.partyGstin);
  const resolvedPartyStateCode =
    gstinState ?? options.partyStateCode?.trim() ?? shopState;
  const isInterState = resolvedPartyStateCode !== shopState;
  const enableRoundOff = options.enableRoundOff ?? true;

  const calculated = lineInputs.map((input) =>
    calculateGstLineInternal(input, {
      gstMode: options.gstMode,
      isInterState,
    }),
  );

  let totalTaxablePaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;
  let totalIgstPaise = 0;

  // Slab summary accumulator (in integer paise)
  const slabMap = new Map<
    GstSlab,
    {
      gstSlab: GstSlab;
      cgstRate: number;
      sgstRate: number;
      igstRate: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
    }
  >();

  // HSN summary accumulator (keyed by hsnCode + gstSlab + unit)
  const hsnMap = new Map<
    string,
    {
      hsnCode: string;
      gstSlab: GstSlab;
      unit: string;
      totalQty: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
    }
  >();

  for (const item of calculated) {
    totalTaxablePaise += item.taxablePaise;
    totalCgstPaise += item.cgstPaise;
    totalSgstPaise += item.sgstPaise;
    totalIgstPaise += item.igstPaise;

    const slab = item.line.gstSlab;
    const existingSlab = slabMap.get(slab);
    if (existingSlab) {
      existingSlab.taxablePaise += item.taxablePaise;
      existingSlab.cgstPaise += item.cgstPaise;
      existingSlab.sgstPaise += item.sgstPaise;
      existingSlab.igstPaise += item.igstPaise;
    } else {
      slabMap.set(slab, {
        gstSlab: slab,
        cgstRate: item.line.cgstRate,
        sgstRate: item.line.sgstRate,
        igstRate: item.line.igstRate,
        taxablePaise: item.taxablePaise,
        cgstPaise: item.cgstPaise,
        sgstPaise: item.sgstPaise,
        igstPaise: item.igstPaise,
      });
    }

    const hsnCode = item.line.hsnCode?.trim() || 'UNSPECIFIED';
    const hsnKey = `${hsnCode}|${slab}|${item.line.unit}`;
    const existingHsn = hsnMap.get(hsnKey);
    if (existingHsn) {
      existingHsn.totalQty = round3(existingHsn.totalQty + item.line.qty);
      existingHsn.taxablePaise += item.taxablePaise;
      existingHsn.cgstPaise += item.cgstPaise;
      existingHsn.sgstPaise += item.sgstPaise;
      existingHsn.igstPaise += item.igstPaise;
    } else {
      hsnMap.set(hsnKey, {
        hsnCode,
        gstSlab: slab,
        unit: item.line.unit,
        totalQty: round3(item.line.qty),
        taxablePaise: item.taxablePaise,
        cgstPaise: item.cgstPaise,
        sgstPaise: item.sgstPaise,
        igstPaise: item.igstPaise,
      });
    }
  }

  const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
  const subtotalPaise = totalTaxablePaise + totalTaxPaise;

  let roundOffPaise = 0;
  let grandTotalPaise = subtotalPaise;
  if (enableRoundOff) {
    // Round to nearest rupee (100 paise); half-up at .50 gives +0.50 (max |roundOff| <= 0.50).
    const roundedRupees = Math.floor((subtotalPaise + 50) / 100);
    grandTotalPaise = roundedRupees * 100;
    roundOffPaise = grandTotalPaise - subtotalPaise;
  }

  const gstSummary: GstSlabSummary[] = Array.from(slabMap.values())
    .sort((a, b) => a.gstSlab - b.gstSlab)
    .map((entry) => {
      const slabTaxPaise = entry.cgstPaise + entry.sgstPaise + entry.igstPaise;
      return {
        gstSlab: entry.gstSlab,
        taxableValue: fromPaise(entry.taxablePaise),
        cgstRate: entry.cgstRate,
        cgstAmount: fromPaise(entry.cgstPaise),
        sgstRate: entry.sgstRate,
        sgstAmount: fromPaise(entry.sgstPaise),
        igstRate: entry.igstRate,
        igstAmount: fromPaise(entry.igstPaise),
        totalTax: fromPaise(slabTaxPaise),
        totalAmount: fromPaise(entry.taxablePaise + slabTaxPaise),
      };
    });

  const hsnSummary: HsnSummaryRow[] = Array.from(hsnMap.values())
    .sort(
      (a, b) =>
        a.hsnCode.localeCompare(b.hsnCode) ||
        a.gstSlab - b.gstSlab ||
        a.unit.localeCompare(b.unit),
    )
    .map((entry) => {
      const rowTaxPaise = entry.cgstPaise + entry.sgstPaise + entry.igstPaise;
      return {
        hsnCode: entry.hsnCode,
        gstSlab: entry.gstSlab,
        unit: entry.unit,
        totalQty: entry.totalQty,
        taxableValue: fromPaise(entry.taxablePaise),
        cgstAmount: fromPaise(entry.cgstPaise),
        sgstAmount: fromPaise(entry.sgstPaise),
        igstAmount: fromPaise(entry.igstPaise),
        totalTax: fromPaise(rowTaxPaise),
        totalValue: fromPaise(entry.taxablePaise + rowTaxPaise),
      };
    });

  return {
    isInterState,
    resolvedPartyStateCode,
    lines: calculated.map((c) => c.line),
    gstSummary,
    hsnSummary,
    totalTaxableValue: fromPaise(totalTaxablePaise),
    totalCgst: fromPaise(totalCgstPaise),
    totalSgst: fromPaise(totalSgstPaise),
    totalIgst: fromPaise(totalIgstPaise),
    totalTax: fromPaise(totalTaxPaise),
    subtotal: fromPaise(subtotalPaise),
    roundOff: fromPaise(roundOffPaise),
    grandTotal: fromPaise(grandTotalPaise),
  };
}
