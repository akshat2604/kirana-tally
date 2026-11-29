/**
 * Voice training log: one record per voice (or photo) order sent to the parser, plus an
 * optional label once the owner's final bill is known. Used to train and evaluate the
 * speech + parsing model. Recordings contain real customer voices: keep the store private.
 */

export type VoiceLogChannel = 'COUNTER_APP' | 'WHATSAPP' | 'PHOTO';

export interface VoiceLogAudio {
  /** Relative to the store root, e.g. `audio/<shopId>/<yyyy-mm>/<id>.m4a`. */
  path: string;
  mimeType: string;
  bytes: number;
  sha256: string;
}

export type VoiceLogAction = 'ADD' | 'SET' | 'REMOVE';

/** One line as the parser understood it (before any owner edits). */
export interface VoiceLogParsedLine {
  itemText?: string | null;
  qty?: number | null;
  unit?: string | null;
  spokenAmount?: number | null;
  unitRate?: number | null;
  action?: VoiceLogAction | null;
  /** Parser decision for the line, e.g. MATCHED / AMBIGUOUS / NEW_ITEM (free string). */
  status: string;
  matchedItemId?: string;
  matchedItemName?: string;
  isNewItem?: boolean;
}

export interface VoiceLogFinalLine {
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
  rate: number;
  lineTotal: number;
}

/**
 * How the owner changed one parsed line on the final bill.
 * - KEPT: same item, same qty (and same rate when the parser gave one).
 * - EDITED_QTY / EDITED_RATE: same item, different qty / rate.
 * - CHANGED_ITEM: the owner swapped the item for another one.
 * - REMOVED: the line is not on the final bill.
 */
export type VoiceLineDiff = 'KEPT' | 'EDITED_QTY' | 'EDITED_RATE' | 'CHANGED_ITEM' | 'REMOVED';

export interface VoiceLogLineDiff {
  /** Index into `record.parsedLines`. */
  parsedIndex: number;
  diff: VoiceLineDiff;
  /** Index into `label.finalLines` (absent for REMOVED). */
  finalIndex?: number;
}

export interface VoiceLogLabel {
  labeledAt: string;
  source: 'FINAL_BILL';
  invoiceId: string;
  invoiceNumber: string;
  finalLines: VoiceLogFinalLine[];
  diffs: VoiceLogLineDiff[];
  /** Indexes into `finalLines` that did not come from the voice order (added by the owner). */
  addedByOwner: number[];
}

export interface VoiceLogCartLine {
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
}

export interface VoiceLogRecord {
  id: string;
  shopId: string;
  createdAt: string;
  channel: VoiceLogChannel;
  /** Optional language hint sent by the client, e.g. `hi`, `mwr`, `en`. */
  language?: string;
  audio?: VoiceLogAudio;
  /** Typed text (WhatsApp text, or the `text` field on the counter app). */
  inputText?: string;
  transcript: string;
  /** Which parser produced the output: live Gemini or the deterministic offline fallback. */
  parserSource?: 'GEMINI' | 'FALLBACK';
  model: string;
  /** The JSON the model returned (parsed object). */
  rawModelOutput?: unknown;
  parsedLines: VoiceLogParsedLine[];
  /** Lines already on the bill when this recording was made (corrections refer to them). */
  currentCartContext?: VoiceLogCartLine[];
  /** Catalog fingerprint at parse time: number of items plus a hash of their ids. */
  catalogVersion?: { count: number; hash: string };
  label?: VoiceLogLabel;
}

export interface VoiceLogQuery {
  shopId?: string;
  /** ISO timestamp; only records created at or after it. */
  since?: string;
  labeledOnly?: boolean;
}
