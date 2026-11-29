import { getIndianFinancialYear } from '@kirana/shared';
import type { AppPersistedSnapshot } from '../types';

export function createEmptySnapshot(): AppPersistedSnapshot {
  const today = new Date().toISOString().slice(0, 10);
  return {
    session: null,
    language: 'hi',
    shop: null,
    items: [],
    parties: [],
    drafts: [],
    invoices: [],
    receipts: [],
    pendingInvoices: [],
    pendingReceipts: [],
    pendingAiQueue: [],
    pendingParties: [],
    counterSequence: {
      financialYear: getIndianFinancialYear(today),
      lastSequence: 0,
    },
    tallyOutbox: [],
  };
}

export interface KiranStorage {
  init(): Promise<void>;
  loadSnapshot(): Promise<AppPersistedSnapshot>;
  saveSnapshot(snapshot: AppPersistedSnapshot): Promise<void>;
  saveSection<K extends keyof AppPersistedSnapshot>(
    key: K,
    value: AppPersistedSnapshot[K],
  ): Promise<void>;
  clear(): Promise<void>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Pure in-memory storage adapter for Vitest unit tests & zero-config fallback.
 */
export class MemoryKiranStorage implements KiranStorage {
  private snapshot: AppPersistedSnapshot;

  constructor(initial?: Partial<AppPersistedSnapshot>) {
    this.snapshot = {
      ...createEmptySnapshot(),
      ...(initial ? cloneJson(initial) : {}),
    };
  }

  async init(): Promise<void> {
    // No-op for memory storage
  }

  async loadSnapshot(): Promise<AppPersistedSnapshot> {
    return cloneJson(this.snapshot);
  }

  async saveSnapshot(snapshot: AppPersistedSnapshot): Promise<void> {
    this.snapshot = cloneJson(snapshot);
  }

  async saveSection<K extends keyof AppPersistedSnapshot>(
    key: K,
    value: AppPersistedSnapshot[K],
  ): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      [key]: cloneJson(value),
    };
  }

  async clear(): Promise<void> {
    this.snapshot = createEmptySnapshot();
  }
}

interface ExpoSqliteDatabaseLike {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

/**
 * On-device SQLite storage adapter backed by `expo-sqlite` (iOS & Android).
 * Stores each domain collection atomically in SQLite tables so offline bills,
 * stock catalog, alternate packs, aliases, local counter sequences, and
 * pending sync queues survive app restarts and phone reboots.
 */
export class SqliteKiranStorage implements KiranStorage {
  private readonly dbName: string;
  private db: ExpoSqliteDatabaseLike | null = null;
  private readonly fallback = new MemoryKiranStorage();

  constructor(dbName = 'kiran_kirana_v1.db') {
    this.dbName = dbName;
  }

  async init(): Promise<void> {
    if (this.db) return;
    try {
      const sqlite = await import('expo-sqlite');
      if (typeof sqlite.openDatabaseAsync !== 'function') {
        return;
      }
      const db = (await sqlite.openDatabaseAsync(this.dbName)) as unknown as ExpoSqliteDatabaseLike;
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS kiran_state (
          section_key TEXT PRIMARY KEY NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pending_sync_invoices (
          client_event_id TEXT PRIMARY KEY NOT NULL,
          invoice_number TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          queued_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pending_ai_queue (
          id TEXT PRIMARY KEY NOT NULL,
          kind TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
      this.db = db;
    } catch {
      // Gracefully fall back to in-memory storage when running outside Expo runtime (e.g. Node tests)
      this.db = null;
    }
  }

  async loadSnapshot(): Promise<AppPersistedSnapshot> {
    await this.init();
    if (!this.db) {
      return this.fallback.loadSnapshot();
    }

    const base = createEmptySnapshot();
    const rows = await this.db.getAllAsync<{ section_key: string; payload_json: string }>(
      'SELECT section_key, payload_json FROM kiran_state',
    );

    const record = base as unknown as Record<string, unknown>;
    for (const row of rows) {
      try {
        record[row.section_key] = JSON.parse(row.payload_json);
      } catch {
        // Ignore corrupted individual section
      }
    }

    return base;
  }

  async saveSnapshot(snapshot: AppPersistedSnapshot): Promise<void> {
    await this.init();
    if (!this.db) {
      return this.fallback.saveSnapshot(snapshot);
    }

    const now = new Date().toISOString();
    const entries = Object.entries(snapshot) as Array<
      [keyof AppPersistedSnapshot, AppPersistedSnapshot[keyof AppPersistedSnapshot]]
    >;

    for (const [key, value] of entries) {
      // An optional field that is now unset (e.g. the draft party was cleared) must not keep its old row.
      if (value === undefined) {
        await this.db.runAsync('DELETE FROM kiran_state WHERE section_key = ?', key);
        continue;
      }
      await this.db.runAsync(
        `INSERT INTO kiran_state (section_key, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(section_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
        key,
        JSON.stringify(value),
        now,
      );
    }

    // Mirror pending queues into dedicated SQLite tables for durability & inspection
    await this.db.execAsync('DELETE FROM pending_sync_invoices;');
    for (const pending of snapshot.pendingInvoices) {
      await this.db.runAsync(
        `INSERT OR REPLACE INTO pending_sync_invoices
         (client_event_id, invoice_number, payload_json, attempts, queued_at)
         VALUES (?, ?, ?, ?, ?)`,
        pending.clientEventId,
        // Kacha-only bills have no invoice number; the column is NOT NULL, so mirror a marker.
        pending.invoice?.invoiceNumber ?? 'KACHA',
        JSON.stringify(pending),
        pending.attempts,
        pending.queuedAt,
      );
    }

    await this.db.execAsync('DELETE FROM pending_ai_queue;');
    for (const aiItem of snapshot.pendingAiQueue) {
      await this.db.runAsync(
        `INSERT OR REPLACE INTO pending_ai_queue
         (id, kind, payload_json, attempts, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        aiItem.id,
        aiItem.kind,
        JSON.stringify(aiItem),
        aiItem.attempts,
        aiItem.createdAt,
      );
    }
  }

  async saveSection<K extends keyof AppPersistedSnapshot>(
    key: K,
    value: AppPersistedSnapshot[K],
  ): Promise<void> {
    await this.init();
    if (!this.db) {
      return this.fallback.saveSection(key, value);
    }
    const now = new Date().toISOString();
    await this.db.runAsync(
      `INSERT INTO kiran_state (section_key, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(section_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      key,
      JSON.stringify(value),
      now,
    );
  }

  async clear(): Promise<void> {
    await this.init();
    if (!this.db) {
      return this.fallback.clear();
    }
    await this.db.execAsync(`
      DELETE FROM kiran_state;
      DELETE FROM pending_sync_invoices;
      DELETE FROM pending_ai_queue;
    `);
  }
}

export function createDefaultStorage(): KiranStorage {
  const isReactNative =
    typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
  return isReactNative ? new SqliteKiranStorage() : new MemoryKiranStorage();
}
