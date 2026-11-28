import type { InvoiceChannel, InvoiceSeries } from './schemas.js';

export const GST_RULE_46_MAX_LENGTH = 16;
const GST_RULE_46_PATTERN = /^[A-Za-z0-9/-]{1,16}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const STANDARD_INVOICE_NO_RE = /^(\d{2}-\d{2})\/([CW])-(\d+)$/;

/**
 * Returns the Indian Financial Year (`Apr 1 – Mar 31`) in `YY-YY` format.
 * Examples:
 * - `'2026-03-31'` -> `'25-26'`
 * - `'2026-04-01'` -> `'26-27'`
 * - `'2027-01-15'` -> `'26-27'`
 */
export function getIndianFinancialYear(date: Date | string): string {
  let year: number;
  let month: number; // 1-12

  if (typeof date === 'string') {
    const match = date.trim().match(ISO_DATE_RE);
    if (!match) {
      throw new RangeError(`Expected ISO date YYYY-MM-DD, received: "${date}"`);
    }
    year = Number(match[1]);
    month = Number(match[2]);
    const day = Number(match[3]);
    const verify = new Date(Date.UTC(year, month - 1, day));
    if (
      verify.getUTCFullYear() !== year ||
      verify.getUTCMonth() !== month - 1 ||
      verify.getUTCDate() !== day
    ) {
      throw new RangeError(`Invalid calendar date: "${date}"`);
    }
  } else {
    if (Number.isNaN(date.getTime())) {
      throw new RangeError('Invalid Date object');
    }
    year = date.getUTCFullYear();
    month = date.getUTCMonth() + 1;
  }

  const fyStartYear = month >= 4 ? year : year - 1;
  const fyEndYear = fyStartYear + 1;
  const startShort = String(fyStartYear % 100).padStart(2, '0');
  const endShort = String(fyEndYear % 100).padStart(2, '0');

  return `${startShort}-${endShort}`;
}

/**
 * Maps an invoice origin channel to its isolated series prefix so concurrent
 * Counter App and WhatsApp Bot writes never collide.
 */
export function getInvoiceSeriesForChannel(channel: InvoiceChannel): InvoiceSeries {
  return channel === 'COUNTER_APP' ? 'C' : 'W';
}

/**
 * Validates compliance with Indian GST Rule 46(b):
 * consecutive serial number not exceeding 16 characters, containing alphabets,
 * numerals, hyphen (`-`), or slash (`/`).
 */
export function isValidGstInvoiceNumber(invoiceNumber: string): boolean {
  return (
    invoiceNumber.length >= 1 &&
    invoiceNumber.length <= GST_RULE_46_MAX_LENGTH &&
    GST_RULE_46_PATTERN.test(invoiceNumber)
  );
}

export interface FormatInvoiceNumberInput {
  /** Calendar date (`YYYY-MM-DD` or `Date`), used to derive Indian FY if `financialYear` is not given. */
  date?: Date | string;
  /** Explicit `YY-YY` financial year (e.g. `'26-27'`). Takes precedence over `date`. */
  financialYear?: string;
  /** Origin channel (`COUNTER_APP` -> `'C'`, `WHATSAPP_BOT` -> `'W'`). */
  channel?: InvoiceChannel;
  /** Explicit series (`'C' | 'W'`). Takes precedence over `channel`. */
  series?: InvoiceSeries;
  /** Positive integer sequence number (1, 2, 3, ...). */
  sequence: number;
  /** Zero-padding width for the sequence number (default: 4, e.g. `0001`). */
  padLength?: number;
}

/**
 * Formats a GST Rule 46 compliant (<= 16 chars) channel-isolated invoice number:
 * e.g. `26-27/C-0001` (Counter App) or `26-27/W-0001` (WhatsApp Bot).
 */
export function formatInvoiceNumber(input: FormatInvoiceNumberInput): string {
  if (!Number.isInteger(input.sequence) || input.sequence <= 0) {
    throw new RangeError(
      `Invoice sequence must be a positive integer, received: ${input.sequence}`,
    );
  }

  const fy =
    input.financialYear ??
    (input.date !== undefined ? getIndianFinancialYear(input.date) : undefined);
  if (!fy || !/^\d{2}-\d{2}$/.test(fy)) {
    throw new RangeError(
      'Either a valid date or YY-YY financialYear must be provided',
    );
  }

  const series: InvoiceSeries | undefined =
    input.series ??
    (input.channel ? getInvoiceSeriesForChannel(input.channel) : undefined);
  if (!series) {
    throw new RangeError('Either channel or series must be provided');
  }

  const padLength = input.padLength ?? 4;
  const seqStr = String(input.sequence).padStart(padLength, '0');
  const invoiceNumber = `${fy}/${series}-${seqStr}`;

  if (!isValidGstInvoiceNumber(invoiceNumber)) {
    throw new RangeError(
      `Generated invoice number "${invoiceNumber}" violates GST Rule 46 (max ${GST_RULE_46_MAX_LENGTH} chars, alphanumeric/-// only)`,
    );
  }

  return invoiceNumber;
}

export interface NextInvoiceNumberResult {
  invoiceNumber: string;
  financialYear: string;
  invoiceSeries: InvoiceSeries;
  sequence: number;
}

/**
 * Generates the next channel-isolated invoice number for a given date and channel.
 */
export function nextInvoiceNumber(params: {
  date: Date | string;
  channel: InvoiceChannel;
  lastSequence: number;
  padLength?: number;
}): NextInvoiceNumberResult {
  if (!Number.isInteger(params.lastSequence) || params.lastSequence < 0) {
    throw new RangeError(
      `lastSequence must be a non-negative integer, received: ${params.lastSequence}`,
    );
  }
  const financialYear = getIndianFinancialYear(params.date);
  const invoiceSeries = getInvoiceSeriesForChannel(params.channel);
  const sequence = params.lastSequence + 1;
  const invoiceNumber = formatInvoiceNumber({
    financialYear,
    series: invoiceSeries,
    sequence,
    padLength: params.padLength,
  });

  return {
    invoiceNumber,
    financialYear,
    invoiceSeries,
    sequence,
  };
}

export interface ParsedInvoiceNumber {
  financialYear: string;
  series: InvoiceSeries;
  channel: InvoiceChannel;
  sequence: number;
}

/**
 * Parses a standard Kirana-Tally invoice number (e.g. `26-27/C-0042`).
 * Returns `null` if the string does not match the standard channel-isolated format.
 */
export function parseInvoiceNumber(
  invoiceNumber: string,
): ParsedInvoiceNumber | null {
  const match = invoiceNumber.trim().match(STANDARD_INVOICE_NO_RE);
  if (!match) return null;
  const series = match[2] as InvoiceSeries;
  const sequence = Number(match[3]);
  if (!Number.isInteger(sequence) || sequence <= 0) return null;

  return {
    financialYear: match[1],
    series,
    channel: series === 'C' ? 'COUNTER_APP' : 'WHATSAPP_BOT',
    sequence,
  };
}
