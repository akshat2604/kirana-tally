import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { fromPaise, round2, toPaise } from '@kirana/shared';

export { fromPaise, round2, toPaise };

export type DecodedXmlEncoding = 'utf-16le' | 'utf-16be' | 'utf-8';

export interface DecodedXmlResult {
  xml: string;
  encoding: DecodedXmlEncoding;
}

export interface ParsedTallyQuantity {
  qty: number;
  unit?: string;
}

export interface ParsedTallyRate {
  rate: number;
  unit?: string;
}

/**
 * Illegal XML 1.0 control characters (preserves TAB 0x09, LF 0x0A, CR 0x0D).
 */
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

/**
 * Illegal XML 1.0 decimal numeric character references such as Tally's infamous `&#4;`.
 * Preserves legal whitespace references `&#9;`, `&#10;`, `&#13;` and `&#32;`+.
 */
const ILLEGAL_DEC_CHAR_REF_RE = /&#0*(?:[0-8]|1[12]|1[4-9]|2\d|3[01]);/g;

/**
 * Illegal XML 1.0 hexadecimal numeric character references such as `&#x4;` or `&#x04;`.
 * Preserves legal whitespace references `&#x9;`, `&#xA;`, `&#xD;` and `&#x20;`+.
 */
const ILLEGAL_HEX_CHAR_REF_RE = /&#[xX]0*(?:[0-8bBcCeEfF]|1[0-9a-fA-F]);/g;

/**
 * Strips illegal XML 1.0 control characters from a string.
 */
export function stripIllegalXmlChars(value: string): string {
  return value.replace(ILLEGAL_XML_CHARS_RE, '');
}

/**
 * Escapes XML special characters (`&`, `<`, `>`, `"`, `'`) and strips illegal XML 1.0 control chars.
 */
export function escapeXml(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) {
    return '';
  }
  return stripIllegalXmlChars(String(value))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Decodes a Tally XML input (string, Buffer, or Uint8Array), automatically handling
 * TallyPrime's default Windows UTF-16LE (with or without BOM), UTF-16BE, and UTF-8 (with or without BOM).
 */
export function decodeTallyXmlBuffer(
  input: string | Buffer | Uint8Array,
): DecodedXmlResult {
  if (typeof input === 'string') {
    const cleaned = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    return { xml: cleaned, encoding: 'utf-8' };
  }

  const buf = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength);

  // UTF-16LE BOM: FF FE
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return {
      xml: buf.subarray(2).toString('utf16le'),
      encoding: 'utf-16le',
    };
  }

  // UTF-16BE BOM: FE FF
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    if (body.length % 2 === 0) {
      body.swap16();
    }
    return {
      xml: body.toString('utf16le'),
      encoding: 'utf-16be',
    };
  }

  // UTF-8 BOM: EF BB BF
  if (
    buf.length >= 3 &&
    buf[0] === 0xef &&
    buf[1] === 0xbb &&
    buf[2] === 0xbf
  ) {
    return {
      xml: buf.subarray(3).toString('utf8'),
      encoding: 'utf-8',
    };
  }

  // Heuristic for BOM-less UTF-16LE / UTF-16BE (common in certain Tally HTTP/file pipes)
  if (buf.length >= 4) {
    const sampleLen = Math.min(buf.length - (buf.length % 2), 64);
    let evenNulls = 0;
    let oddNulls = 0;
    for (let i = 0; i < sampleLen; i += 2) {
      if (buf[i] === 0x00) evenNulls++;
      if (buf[i + 1] === 0x00) oddNulls++;
    }
    const pairs = sampleLen / 2;
    if (oddNulls >= pairs * 0.5 && evenNulls < pairs * 0.2) {
      return {
        xml: buf.toString('utf16le'),
        encoding: 'utf-16le',
      };
    }
    if (evenNulls >= pairs * 0.5 && oddNulls < pairs * 0.2) {
      const copy = Buffer.from(buf);
      if (copy.length % 2 === 0) {
        copy.swap16();
      }
      return {
        xml: copy.toString('utf16le'),
        encoding: 'utf-16be',
      };
    }
  }

  return {
    xml: buf.toString('utf8'),
    encoding: 'utf-8',
  };
}

/**
 * Sanitizes raw TallyPrime/Tally.ERP 9 XML prior to XML parsing:
 * - Removes Tally's infamous `&#4;` markers (e.g. `&#4; Primary`, `&#4; Not Applicable`)
 * - Removes all other illegal XML 1.0 numeric character references & raw control chars
 */
export function sanitizeTallyXmlForImport(rawXml: string): string {
  const withoutBom = rawXml.charCodeAt(0) === 0xfeff ? rawXml.slice(1) : rawXml;
  return withoutBom
    .replace(ILLEGAL_DEC_CHAR_REF_RE, '')
    .replace(ILLEGAL_HEX_CHAR_REF_RE, '')
    .replace(ILLEGAL_XML_CHARS_RE, '');
}

/**
 * Cleans an extracted Tally XML text node (handling fast-xml-parser `{ '#text': ... }` objects,
 * control chars, residual `&#4;` prefix markers, and surrounding whitespace).
 */
export function cleanTallyText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str: string;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('#text' in record) {
      str = record['#text'] == null ? '' : String(record['#text']);
    } else {
      return '';
    }
  } else {
    str = String(value);
  }

  return str
    .replace(ILLEGAL_DEC_CHAR_REF_RE, '')
    .replace(ILLEGAL_HEX_CHAR_REF_RE, '')
    .replace(ILLEGAL_XML_CHARS_RE, '')
    .trim();
}

/**
 * Checks whether a cleaned Tally text value is an empty or sentinel "Not Applicable" / "End of List" marker.
 */
export function isTallyNotApplicable(value: string): boolean {
  const normalized = cleanTallyText(value).toLowerCase();
  return (
    normalized === '' ||
    normalized === 'not applicable' ||
    normalized === 'end of list'
  );
}

/**
 * Checks whether a cleaned Tally parent name represents Tally's root `Primary` node.
 */
export function isTallyPrimary(value: string): boolean {
  return cleanTallyText(value).toLowerCase() === 'primary';
}

/**
 * Formats an amount for Tally XML with exact 2 decimal places and no `-0.00`.
 */
export function formatTallyAmount(amount: number): string {
  const rounded = round2(amount);
  return rounded.toFixed(2);
}

/**
 * Formats a quantity cleanly for Tally XML (up to 3 decimal places without trailing noise).
 */
export function formatTallyQty(qty: number): string {
  const sign = qty < 0 ? -1 : 1;
  const abs = Math.abs(qty);
  const rounded =
    (sign * Math.round((abs + Number.EPSILON * Math.max(1, abs) * 1000) * 1000)) /
    1000;
  const safe = rounded === 0 ? 0 : rounded;
  if (Number.isInteger(safe)) {
    return String(safe);
  }
  return safe.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Converts an ISO date (`YYYY-MM-DD`) or already-formatted Tally date (`YYYYMMDD`) into Tally `YYYYMMDD`.
 */
export function toTallyDate(dateStr: string): string {
  const trimmed = dateStr.trim();
  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const tallyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
    if (!tallyMatch) {
      throw new Error(`Invalid date for Tally XML: "${dateStr}" (expected YYYY-MM-DD or YYYYMMDD)`);
    }
    year = Number(tallyMatch[1]);
    month = Number(tallyMatch[2]);
    day = Number(tallyMatch[3]);
  }

  validateCalendarDate(year, month, day, dateStr);
  return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

/**
 * Converts a Tally XML date (`YYYYMMDD`) or ISO date (`YYYY-MM-DD`) into ISO `YYYY-MM-DD`.
 */
export function fromTallyDate(tallyDate: string): string {
  const trimmed = cleanTallyText(tallyDate);
  let year: number;
  let month: number;
  let day: number;

  const tallyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (tallyMatch) {
    year = Number(tallyMatch[1]);
    month = Number(tallyMatch[2]);
    day = Number(tallyMatch[3]);
  } else {
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!isoMatch) {
      throw new Error(`Invalid Tally date: "${tallyDate}" (expected YYYYMMDD or YYYY-MM-DD)`);
    }
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  }

  validateCalendarDate(year, month, day, tallyDate);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function validateCalendarDate(
  year: number,
  month: number,
  day: number,
  original: string,
): void {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid calendar date: "${original}"`);
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: "${original}"`);
  }
}

/**
 * Parses a Tally XML amount string into a signed number using Tally's native sign convention:
 * - Negative (`< 0`) = Debit (Dr)
 * - Positive (`> 0`) = Credit (Cr)
 *
 * Handles: `"-5000.00"`, `"5,000.00 Dr"`, `"5,000.00 Cr"`, `"Dr 5000"`, `"Cr 5000"`, `"(5000.00)"`.
 */
export function parseTallyAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? round2(raw) : 0;
  }

  const text = cleanTallyText(raw);
  if (!text) {
    return 0;
  }

  const hasDr = /\bdr\.?\b/i.test(text);
  const hasCr = /\bcr\.?\b/i.test(text);
  const isParenNeg = /^\(.*\)$/.test(text);

  const numericStr = text
    .replace(/\b(?:dr|cr)\.?\b/gi, '')
    .replace(/[(),\s₹]/g, '');

  const parsed = Number.parseFloat(numericStr);
  if (!Number.isFinite(parsed)) {
    return 0;
  }

  if (hasDr) {
    return round2(-Math.abs(parsed));
  }
  if (hasCr) {
    return round2(Math.abs(parsed));
  }
  if (isParenNeg) {
    return round2(-Math.abs(parsed));
  }
  return round2(parsed);
}

/**
 * Converts a Tally Ledger opening balance (Tally convention: negative = Dr, positive = Cr)
 * into `@kirana/shared` `Party.openingBalance` convention (positive = receivable/Dr, negative = payable/Cr).
 */
export function tallyOpeningBalanceToPartyBalance(tallyBalance: number): number {
  return round2(-tallyBalance);
}

/**
 * Converts `@kirana/shared` `Party.openingBalance` (positive = receivable/Dr, negative = payable/Cr)
 * into Tally XML `<OPENINGBALANCE>` convention (negative = Dr, positive = Cr).
 */
export function partyBalanceToTallyOpeningBalance(partyBalance: number): number {
  return round2(-partyBalance);
}

/**
 * Parses a Tally quantity string such as `"100.00 Kg"`, `"-5.500 Ltr"`, `"20 Pkt = 1 Box"`, or `"1,250 Pcs"`.
 */
export function parseTallyQuantity(raw: unknown): ParsedTallyQuantity {
  if (typeof raw === 'number') {
    return { qty: Number.isFinite(raw) ? raw : 0 };
  }

  const text = cleanTallyText(raw);
  if (!text) {
    return { qty: 0 };
  }

  // Handle compound/alternate unit expressions like "20 Pkt = 1 Box" -> take primary side
  const primaryPart = text.split('=')[0]?.trim() ?? text;
  const match = /^([+-]?\d[\d,]*(?:\.\d+)?)\s*(.*)$/.exec(primaryPart);
  if (!match) {
    return { qty: 0 };
  }

  const qty = Number.parseFloat(match[1].replace(/,/g, ''));
  const unit = match[2]?.trim() || undefined;
  return {
    qty: Number.isFinite(qty) ? qty : 0,
    ...(unit ? { unit } : {}),
  };
}

/**
 * Parses a Tally rate string such as `"45.00/Kg"`, `"120.50 / Ltr"`, or `"45.00"`.
 */
export function parseTallyRate(raw: unknown): ParsedTallyRate {
  if (typeof raw === 'number') {
    return { rate: Number.isFinite(raw) ? round2(raw) : 0 };
  }

  const text = cleanTallyText(raw);
  if (!text) {
    return { rate: 0 };
  }

  const [numPart, unitPart] = text.split('/');
  const cleanedNum = (numPart ?? '').replace(/[,\s₹]/g, '');
  const rate = Number.parseFloat(cleanedNum);
  const unit = unitPart?.trim() || undefined;
  return {
    rate: Number.isFinite(rate) ? round2(rate) : 0,
    ...(unit ? { unit } : {}),
  };
}

/**
 * Creates a deterministic UUID-v5-shaped identifier from a seed string.
 * Guarantees idempotent `<GUID>` and `<REMOTEID>` across repeated XML exports.
 */
export function deterministicTallyGuid(seed: string): string {
  const hex = createHash('sha256').update(seed, 'utf8').digest('hex');
  // Format first 32 hex chars as UUID v5 variant 1
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = '5' + hex.slice(13, 16);
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  const part4 = variantNibble + hex.slice(17, 20);
  const part5 = hex.slice(20, 32);
  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

/**
 * Normalizes a potentially single XML child or array of children into an array.
 */
export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * Parses a Tally XML document into a plain tree (attributes under `@_` keys, text values kept as strings).
 * Runs the same Tally sanitizer as the importer first. Throws on malformed XML.
 */
export function parseTallyXmlTree(xml: string): Record<string, unknown> {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    trimValues: true,
  });
  return parser.parse(sanitizeTallyXmlForImport(xml)) as Record<string, unknown>;
}

/**
 * Collects every node stored under `key` anywhere in a parsed Tally tree (arrays flattened).
 * Does not descend into a matched node.
 */
export function findTallyNodes(node: unknown, key: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    for (const child of node) findTallyNodes(child, key, out);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === key) {
        for (const match of asArray(v)) {
          if (match && typeof match === 'object') out.push(match as Record<string, unknown>);
        }
      } else {
        findTallyNodes(v, key, out);
      }
    }
  }
  return out;
}
