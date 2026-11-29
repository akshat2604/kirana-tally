import type { VoiceLogRecord } from './types.js';

export const CUSTOMER_PLACEHOLDER = '<CUSTOMER>';
export const PHONE_PLACEHOLDER = '<PHONE>';

export interface RedactOptions {
  /** Customer and supplier names known to the shop (full names are matched first). */
  partyNames?: string[];
}

// Indian mobiles: 10 digits starting 6-9, optionally with +91/91 and a space or dash.
const PHONE_PATTERNS: RegExp[] = [
  /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)/g,
  /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]\d{5}(?!\d)/g,
];

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Builds the regexes for party names: whole names first (longest first), then each word of
 * three or more letters, so a spoken "Ramesh" is caught even when the name is "Ramesh Sharma".
 * Word parts are over-matched on purpose: redacting too much is safer than leaking a name.
 */
function partyPatterns(partyNames: string[] | undefined): RegExp[] {
  const names = [...new Set((partyNames ?? []).map((n) => n.trim()).filter((n) => n.length >= 2))];
  const words = names.flatMap((n) => n.split(/\s+/)).filter((w) => w.length >= 3);
  const ordered = [...names, ...words].sort((a, b) => b.length - a.length);
  const unique = [...new Set(ordered)];
  return unique.map((n) => new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(n)}(?![\\p{L}\\p{M}])`, 'giu'));
}

/** Replaces phone numbers and known party names in one string. */
export function redactText(text: string, options: RedactOptions = {}): string {
  let out = text;
  for (const re of PHONE_PATTERNS) out = out.replace(re, PHONE_PLACEHOLDER);
  for (const re of partyPatterns(options.partyNames)) out = out.replace(re, CUSTOMER_PLACEHOLDER);
  return out;
}

function redactDeep(value: unknown, options: RedactOptions): unknown {
  if (typeof value === 'string') return redactText(value, options);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, options));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, options);
    return out;
  }
  return value;
}

/**
 * Copy of a record that is safe to export: phone numbers and known party names are removed from
 * the transcript, typed input, current-cart names and the raw model output. Audio is referenced
 * by path only and is not touched here.
 */
export function redactForExport(record: VoiceLogRecord, options: RedactOptions = {}): VoiceLogRecord {
  const out: VoiceLogRecord = {
    ...record,
    transcript: redactText(record.transcript, options),
    parsedLines: record.parsedLines.map((l) => redactDeep(l, options) as VoiceLogRecord['parsedLines'][number]),
  };
  if (record.inputText !== undefined) out.inputText = redactText(record.inputText, options);
  if (record.rawModelOutput !== undefined) {
    out.rawModelOutput = redactDeep(record.rawModelOutput, options);
  }
  if (record.currentCartContext) {
    out.currentCartContext = record.currentCartContext.map((c) => ({
      ...c,
      itemName: redactText(c.itemName, options),
    }));
  }
  return out;
}
