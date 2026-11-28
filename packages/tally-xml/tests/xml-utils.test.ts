import { describe, expect, it } from 'vitest';
import {
  cleanTallyText,
  decodeTallyXmlBuffer,
  deterministicTallyGuid,
  escapeXml,
  formatTallyAmount,
  formatTallyQty,
  fromTallyDate,
  parseTallyAmount,
  parseTallyQuantity,
  parseTallyRate,
  partyBalanceToTallyOpeningBalance,
  round2,
  sanitizeTallyXmlForImport,
  tallyOpeningBalanceToPartyBalance,
  toTallyDate,
} from '../src/xml-utils.js';

describe('xml-utils', () => {
  describe('escapeXml & sanitization', () => {
    it('escapes all five XML special characters and strips illegal XML 1.0 control chars', () => {
      const input = `Atta & Grains <"5kg"> 'Fresh'\x04\x00\x0B\nLine2`;
      expect(escapeXml(input)).toBe(
        `Atta &amp; Grains &lt;&quot;5kg&quot;&gt; &apos;Fresh&apos;\nLine2`,
      );
    });

    it('strips Tally &#4; and illegal char refs while preserving legal whitespace refs', () => {
      const raw =
        '<PARENT>&#4; Primary</PARENT><NOTE>Line1&#13;&#10;Line2&#9;Tab&#x04;&#0;</NOTE>';
      expect(sanitizeTallyXmlForImport(raw)).toBe(
        '<PARENT> Primary</PARENT><NOTE>Line1&#13;&#10;Line2&#9;Tab</NOTE>',
      );
      expect(cleanTallyText('&#4; Primary')).toBe('Primary');
      expect(cleanTallyText({ '#text': '\x04 Not Applicable ' })).toBe(
        'Not Applicable',
      );
    });
  });

  describe('decodeTallyXmlBuffer', () => {
    const sample = '<?xml version="1.0"?><ENVELOPE><NAME>Shree Laxmi</NAME></ENVELOPE>';

    it('decodes UTF-16LE with BOM (TallyPrime Windows default)', () => {
      const bom = Buffer.from([0xff, 0xfe]);
      const payload = Buffer.from(sample, 'utf16le');
      const result = decodeTallyXmlBuffer(Buffer.concat([bom, payload]));
      expect(result.encoding).toBe('utf-16le');
      expect(result.xml).toBe(sample);
    });

    it('decodes UTF-16LE without BOM via null-byte heuristic', () => {
      const payload = Buffer.from(sample, 'utf16le');
      const result = decodeTallyXmlBuffer(payload);
      expect(result.encoding).toBe('utf-16le');
      expect(result.xml).toBe(sample);
    });

    it('decodes UTF-16BE with BOM', () => {
      const bom = Buffer.from([0xfe, 0xff]);
      const payload = Buffer.from(sample, 'utf16le');
      payload.swap16();
      const result = decodeTallyXmlBuffer(Buffer.concat([bom, payload]));
      expect(result.encoding).toBe('utf-16be');
      expect(result.xml).toBe(sample);
    });

    it('decodes UTF-8 with and without BOM', () => {
      const utf8Bom = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from(sample, 'utf8'),
      ]);
      expect(decodeTallyXmlBuffer(utf8Bom)).toEqual({
        encoding: 'utf-8',
        xml: sample,
      });
      expect(decodeTallyXmlBuffer(Buffer.from(sample, 'utf8'))).toEqual({
        encoding: 'utf-8',
        xml: sample,
      });
    });
  });

  describe('date formatters', () => {
    it('converts between ISO YYYY-MM-DD and Tally YYYYMMDD', () => {
      expect(toTallyDate('2026-04-15')).toBe('20260415');
      expect(toTallyDate('20260415')).toBe('20260415');
      expect(fromTallyDate('20260415')).toBe('2026-04-15');
      expect(fromTallyDate('2026-04-15')).toBe('2026-04-15');
    });

    it('rejects invalid calendar dates', () => {
      expect(() => toTallyDate('2026-02-30')).toThrow();
      expect(() => fromTallyDate('20261301')).toThrow();
    });
  });

  describe('amount, quantity, and rate parsers', () => {
    it('parses Tally signed amounts and Dr/Cr notations accurately', () => {
      expect(parseTallyAmount('-5000.00')).toBe(-5000);
      expect(parseTallyAmount('12,345.50')).toBe(12345.5);
      expect(parseTallyAmount('5,000.00 Dr')).toBe(-5000);
      expect(parseTallyAmount('5,000.00 Cr')).toBe(5000);
      expect(parseTallyAmount('Dr 750.25')).toBe(-750.25);
      expect(parseTallyAmount('(100.50)')).toBe(-100.5);
    });

    it('converts Tally opening balance signs to and from Party receivable/payable signs', () => {
      // Tally -12500 (Dr) <-> Party +12500 (Receivable)
      expect(tallyOpeningBalanceToPartyBalance(-12500)).toBe(12500);
      expect(partyBalanceToTallyOpeningBalance(12500)).toBe(-12500);
      // Tally +24500 (Cr) <-> Party -24500 (Payable)
      expect(tallyOpeningBalanceToPartyBalance(24500)).toBe(-24500);
      expect(partyBalanceToTallyOpeningBalance(-24500)).toBe(24500);
      expect(formatTallyAmount(-0)).toBe('0.00');
    });

    it('uses symmetric half-away-from-zero rounding for negative half-paise amounts', () => {
      expect(round2(1.005)).toBe(1.01);
      expect(round2(-1.005)).toBe(-1.01);
      expect(round2(-0.145)).toBe(-0.15);
      expect(formatTallyAmount(-1.005)).toBe('-1.01');
      expect(formatTallyAmount(-0.145)).toBe('-0.15');
    });

    it('parses Tally quantities including compound units and rates', () => {
      expect(parseTallyQuantity('100.00 Kg')).toEqual({ qty: 100, unit: 'Kg' });
      expect(parseTallyQuantity('-5.250 Ltr')).toEqual({ qty: -5.25, unit: 'Ltr' });
      expect(parseTallyQuantity('24 Pcs = 2 Box')).toEqual({ qty: 24, unit: 'Pcs' });
      expect(parseTallyRate('118.50/Ltr')).toEqual({ rate: 118.5, unit: 'Ltr' });
      expect(formatTallyQty(1.5)).toBe('1.5');
      expect(formatTallyQty(10)).toBe('10');
    });

    it('generates deterministic UUID-shaped Tally GUIDs', () => {
      const a = deterministicTallyGuid('invoice:shop-1:evt-123');
      const b = deterministicTallyGuid('invoice:shop-1:evt-123');
      const c = deterministicTallyGuid('invoice:shop-1:evt-124');
      expect(a).toBe(b);
      expect(a).not.toBe(c);
      expect(a).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    });
  });
});
