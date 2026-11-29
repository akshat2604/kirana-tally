/** Indian digit grouping for the integer part: 1234567 -> "12,34,567". */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${digits.slice(-3)}`;
}

/** Rupees to two decimals, e.g. 1234.5 -> "₹1,234.50". Null or missing shows an em dash. */
export function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const sign = amount < 0 ? '-' : '';
  const [whole, paise] = Math.abs(amount).toFixed(2).split('.');
  return `${sign}₹${groupIndian(whole ?? '0')}.${paise}`;
}

/** A 0..1 ratio as a whole percentage, e.g. 0.8 -> "80%". Null shows an em dash. */
export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}
