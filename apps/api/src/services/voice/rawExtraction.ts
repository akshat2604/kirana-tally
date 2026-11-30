import { type RawExtractedLine, type RawGeminiExtraction } from './types.js';

export const RAW_PAYMENT_MODES = ['CASH', 'UPI', 'CREDIT', 'MIXED'] as const;

export const RAW_VOUCHER_TYPES = ['SALES', 'PURCHASE'] as const;

export const RAW_PAYMENT_CUES = ['PAID', 'CREDIT'] as const;

export const RAW_LINE_ACTIONS = ['ADD', 'SET', 'REMOVE'] as const;

export function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/** Numbers, or numeric strings such as "2". Anything else is null. */
export function readNumber(value: unknown, min: 'positive' | 'nonnegative'): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return null;
  if (min === 'positive' ? n <= 0 : n < 0) return null;
  return n;
}

export function readIsoDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function readEnum<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return (allowed as readonly string[]).includes(upper) ? (upper as T[number]) : null;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readRawLine(raw: unknown, unreadText: string[]): RawExtractedLine | null {
  if (!isPlainObject(raw)) return null;
  const rawText = readText(raw.rawText) ?? '';
  const line: RawExtractedLine = {
    rawText,
    itemText: readText(raw.itemText),
    qty: readNumber(raw.qty, 'positive'),
    unit: readText(raw.unit),
    spokenAmount: readNumber(raw.spokenAmount, 'positive'),
    unitRate: readNumber(raw.unitRate, 'nonnegative'),
    rateUnit: readText(raw.rateUnit),
    action: readEnum(raw.action, RAW_LINE_ACTIONS),
    hsnCode: readText(raw.hsnCode),
    gstSlab: readNumber(raw.gstSlab, 'nonnegative'),
  };
  if (
    line.itemText === null &&
    line.qty === null &&
    line.spokenAmount === null &&
    line.unitRate === null
  ) {
    if (rawText) unreadText.push(rawText);
    return null;
  }
  return line;
}

/**
 * Reads the model's JSON reply field by field. Never throws for an object input;
 * a non-object input gives an empty extraction.
 */
export function readGeminiExtraction(json: unknown): RawGeminiExtraction {
  const source = isPlainObject(json) ? json : {};
  const unreadText: string[] = [];
  const lines: RawExtractedLine[] = [];
  if (Array.isArray(source.lines)) {
    for (const raw of source.lines) {
      const line = readRawLine(raw, unreadText);
      if (line) lines.push(line);
    }
  }
  if (Array.isArray(source.unreadText)) {
    for (const value of source.unreadText) {
      const text = readText(value);
      if (text) unreadText.push(text);
    }
  }
  return {
    transcript: readText(source.transcript) ?? '',
    voucherType: readEnum(source.voucherType, RAW_VOUCHER_TYPES) ?? undefined,
    paymentMode: readEnum(source.paymentMode, RAW_PAYMENT_MODES) ?? undefined,
    partyText: readText(source.partyText),
    partyGstin: readText(source.partyGstin),
    invoiceDate: readIsoDate(source.invoiceDate),
    paymentCue: readEnum(source.paymentCue, RAW_PAYMENT_CUES),
    lines,
    unreadText,
  };
}
