/**
 * A spoken line gives up to three numbers: quantity, rate per unit and total amount.
 * When two are known the third follows. When all three are known they must agree
 * (qty x rate = amount, within max(₹1, 1%)); if they do not, the qty and rate are kept
 * and the total follows them, with a reason the owner can read.
 */

export interface QtyRateAmountInput {
  qty?: number | null;
  unitRate?: number | null;
  amount?: number | null;
}

export interface QtyRateAmountResult {
  qty?: number;
  rate?: number;
  total?: number;
  /** Set when qty x rate and the spoken amount disagree. qty and rate are kept; total = qty x rate. */
  mismatch?: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function formatRupees(n: number): string {
  return String(round2(n));
}

function positive(n: number | null | undefined): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;
}

function nonNegative(n: number | null | undefined): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function reconcileQtyRateAmount(input: QtyRateAmountInput): QtyRateAmountResult {
  const qty = positive(input.qty);
  const rate = nonNegative(input.unitRate);
  const amount = nonNegative(input.amount);

  if (qty !== undefined && rate !== undefined && amount !== undefined) {
    const product = round2(qty * rate);
    const tolerance = Math.max(1, amount * 0.01);
    if (Math.abs(product - amount) > tolerance) {
      return {
        qty,
        rate,
        total: product,
        mismatch: `said ₹${formatRupees(amount)} but ${formatRupees(qty)} × ₹${formatRupees(rate)} = ₹${formatRupees(product)}`,
      };
    }
    return { qty, rate, total: amount };
  }

  if (qty !== undefined && rate !== undefined) {
    return { qty, rate, total: round2(qty * rate) };
  }

  if (qty !== undefined && amount !== undefined) {
    return { qty, rate: round2(amount / qty), total: amount };
  }

  if (rate !== undefined && rate > 0 && amount !== undefined) {
    return { qty: round3(amount / rate), rate, total: amount };
  }

  return {
    ...(qty !== undefined ? { qty } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(amount !== undefined ? { total: amount } : {}),
  };
}
