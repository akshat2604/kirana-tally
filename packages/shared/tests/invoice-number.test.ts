import { describe, expect, it } from 'vitest';
import {
  GST_RULE_46_MAX_LENGTH,
  formatInvoiceNumber,
  getIndianFinancialYear,
  getInvoiceSeriesForChannel,
  isValidGstInvoiceNumber,
  nextInvoiceNumber,
  parseInvoiceNumber,
} from '../src/invoice-number.js';

describe('Indian Financial Year & GST Rule 46 invoice numbering', () => {
  it('rolls over Indian FY cleanly on April 1', () => {
    expect(getIndianFinancialYear('2026-03-31')).toBe('25-26');
    expect(getIndianFinancialYear('2026-04-01')).toBe('26-27');
    expect(getIndianFinancialYear('2026-12-31')).toBe('26-27');
    expect(getIndianFinancialYear('2027-01-01')).toBe('26-27');
    expect(getIndianFinancialYear('2027-03-31')).toBe('26-27');
    expect(getIndianFinancialYear('2027-04-01')).toBe('27-28');
    expect(getIndianFinancialYear(new Date(Date.UTC(2026, 3, 1)))).toBe('26-27');
    expect(getIndianFinancialYear(new Date(Date.UTC(2026, 2, 31)))).toBe('25-26');
  });

  it('isolates COUNTER_APP (C) and WHATSAPP_BOT (W) series under 16 chars', () => {
    expect(getInvoiceSeriesForChannel('COUNTER_APP')).toBe('C');
    expect(getInvoiceSeriesForChannel('WHATSAPP_BOT')).toBe('W');

    const counter = formatInvoiceNumber({
      date: '2026-04-15',
      channel: 'COUNTER_APP',
      sequence: 1,
    });
    const whatsapp = formatInvoiceNumber({
      date: '2026-04-15',
      channel: 'WHATSAPP_BOT',
      sequence: 1,
    });

    expect(counter).toBe('26-27/C-0001');
    expect(whatsapp).toBe('26-27/W-0001');
    expect(counter.length).toBeLessThanOrEqual(GST_RULE_46_MAX_LENGTH);
    expect(whatsapp.length).toBeLessThanOrEqual(GST_RULE_46_MAX_LENGTH);
    expect(isValidGstInvoiceNumber(counter)).toBe(true);
    expect(isValidGstInvoiceNumber(whatsapp)).toBe(true);
  });

  it('generates sequential numbers with nextInvoiceNumber and parses them back', () => {
    const next = nextInvoiceNumber({
      date: '2026-05-01',
      channel: 'WHATSAPP_BOT',
      lastSequence: 41,
    });
    expect(next).toEqual({
      invoiceNumber: '26-27/W-0042',
      financialYear: '26-27',
      invoiceSeries: 'W',
      sequence: 42,
    });

    const parsed = parseInvoiceNumber(next.invoiceNumber);
    expect(parsed).toEqual({
      financialYear: '26-27',
      series: 'W',
      channel: 'WHATSAPP_BOT',
      sequence: 42,
    });
    expect(parseInvoiceNumber('INVALID')).toBeNull();
  });

  it('enforces GST Rule 46 (<= 16 chars and valid characters)', () => {
    // 8-digit sequence fits exactly in 16 chars: "26-27/C-99999999" (len 16)
    const maxLen = formatInvoiceNumber({
      financialYear: '26-27',
      series: 'C',
      sequence: 99_999_999,
    });
    expect(maxLen).toBe('26-27/C-99999999');
    expect(maxLen.length).toBe(16);

    // 9-digit sequence exceeds 16 chars -> throws
    expect(() =>
      formatInvoiceNumber({
        financialYear: '26-27',
        series: 'C',
        sequence: 100_000_000,
      }),
    ).toThrow();

    expect(isValidGstInvoiceNumber('')).toBe(false);
    expect(isValidGstInvoiceNumber('26-27/C-0001#BAD')).toBe(false);
    expect(isValidGstInvoiceNumber('12345678901234567')).toBe(false);
    expect(() => getIndianFinancialYear('2026-02-30')).toThrow();
  });
});
