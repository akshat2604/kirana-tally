import { createHash } from 'node:crypto';
import { redactForExport, type RedactOptions } from './redact.js';
import type { VoiceLogRecord } from './types.js';

/** One line of the training JSONL. Format documented in services/knowledge/README.md. */
export interface VoiceTrainingExample {
  id: string;
  shopId: string;
  createdAt: string;
  channel: VoiceLogRecord['channel'];
  language?: string;
  /** Relative path of the recording under the voice-log directory. */
  audio: { path: string; mimeType: string; sha256: string } | null;
  inputText?: string;
  transcript: string;
  parserSource?: VoiceLogRecord['parserSource'];
  model: string;
  rawModelOutput?: unknown;
  parsedLines: VoiceLogRecord['parsedLines'];
  currentCartContext?: VoiceLogRecord['currentCartContext'];
  catalogVersion?: VoiceLogRecord['catalogVersion'];
  labeled: boolean;
  /** Owner's final bill as the target; null until the record is labeled. */
  target: {
    invoiceId: string;
    invoiceNumber: string;
    labeledAt: string;
    lines: NonNullable<VoiceLogRecord['label']>['finalLines'];
    diffs: NonNullable<VoiceLogRecord['label']>['diffs'];
    addedByOwner: number[];
  } | null;
}

export interface TrainingExportOptions extends RedactOptions {
  /** Redact phone numbers and party names (default true). Turn off only for private analysis. */
  redact?: boolean;
}

export function toTrainingExample(record: VoiceLogRecord): VoiceTrainingExample {
  const label = record.label;
  return {
    id: record.id,
    shopId: record.shopId,
    createdAt: record.createdAt,
    channel: record.channel,
    ...(record.language ? { language: record.language } : {}),
    audio: record.audio
      ? { path: record.audio.path, mimeType: record.audio.mimeType, sha256: record.audio.sha256 }
      : null,
    ...(record.inputText !== undefined ? { inputText: record.inputText } : {}),
    transcript: record.transcript,
    ...(record.parserSource ? { parserSource: record.parserSource } : {}),
    model: record.model,
    ...(record.rawModelOutput !== undefined ? { rawModelOutput: record.rawModelOutput } : {}),
    parsedLines: record.parsedLines,
    ...(record.currentCartContext ? { currentCartContext: record.currentCartContext } : {}),
    ...(record.catalogVersion ? { catalogVersion: record.catalogVersion } : {}),
    labeled: Boolean(label),
    target: label
      ? {
          invoiceId: label.invoiceId,
          invoiceNumber: label.invoiceNumber,
          labeledAt: label.labeledAt,
          lines: label.finalLines,
          diffs: label.diffs,
          addedByOwner: label.addedByOwner,
        }
      : null,
  };
}

/**
 * One JSON object per line. Records are redacted first (unless `redact: false`), so the output
 * has no phone numbers or known party names. Audio is a relative path, never bytes.
 */
export function toTrainingJsonl(
  records: VoiceLogRecord[],
  options: TrainingExportOptions = {},
): string {
  const redact = options.redact !== false;
  const lines = records.map((r) => {
    const safe = redact ? redactForExport(r, { partyNames: options.partyNames }) : r;
    return JSON.stringify(toTrainingExample(safe));
  });
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Catalog fingerprint: item count and a short hash of the sorted item ids. */
export function catalogVersion(itemIds: string[]): { count: number; hash: string } {
  const sorted = [...itemIds].sort();
  return { count: sorted.length, hash: sha256Hex(sorted.join('\n')).slice(0, 16) };
}
