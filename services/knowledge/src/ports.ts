/**
 * Storage and clock interfaces the knowledge service needs. apps/api implements them on top of
 * its repository; tests use in-memory fakes. Add to these interfaces rather than importing
 * anything from apps/*.
 */
import type { VoiceLogAudio, VoiceLogLabel, VoiceLogQuery, VoiceLogRecord } from './voice-log/types.js';
import type { GlobalItemKnowledge, ItemKnowledge, KiranSaleLine, TallyVoucherLine } from './kb/types.js';

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export interface SaveVoiceAudioInput {
  shopId: string;
  /** Record id; also the file name stem. */
  id: string;
  /** Used for the `<yyyy-mm>` folder. */
  createdAt: string;
  bytes: Uint8Array;
  mimeType: string;
}

/**
 * Append-only store for voice training records. Implemented by apps/api (FileVoiceLogStore).
 * Records and labels are never rewritten: a label is a later entry that `list`/`get` fold in.
 */
export interface VoiceLogStore {
  /** Writes the recording and returns its metadata (path relative to the store root). */
  saveAudio(input: SaveVoiceAudioInput): Promise<VoiceLogAudio>;
  append(record: VoiceLogRecord): Promise<void>;
  /** Appends a label for an existing record. Returns false when the record does not exist. */
  attachLabel(shopId: string, id: string, label: VoiceLogLabel): Promise<boolean>;
  get(shopId: string, id: string): Promise<VoiceLogRecord | null>;
  list(query?: VoiceLogQuery): Promise<VoiceLogRecord[]>;
}

export interface KnowledgeStore {
  /** Tally voucher lines for a shop, optionally only vouchers dated on or after `since` (YYYY-MM-DD). */
  listTallyVoucherLines(shopId: string, since?: string): Promise<TallyVoucherLine[]>;
  /** Upserts by (shopId, voucherGuid, lineIndex): re-saving the same lines never duplicates. Returns the number saved. */
  saveTallyVoucherLines(shopId: string, lines: TallyVoucherLine[]): Promise<number>;
  /** Kiran sales lines for a shop, optionally only those observed on or after `since` (ISO). */
  listKiranSaleLines(shopId: string, since?: string): Promise<KiranSaleLine[]>;
  /** Replaces the shop's whole knowledge base. */
  saveShopKnowledge(shopId: string, rows: ItemKnowledge[]): Promise<void>;
  getShopKnowledge(shopId: string): Promise<ItemKnowledge[]>;
  /** Replaces the global knowledge base. */
  saveGlobalKnowledge(rows: GlobalItemKnowledge[]): Promise<void>;
  getGlobalKnowledge(canonicalKeys?: string[]): Promise<GlobalItemKnowledge[]>;
}
