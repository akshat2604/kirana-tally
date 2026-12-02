import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { fileDatabaseDir } from './index.js';
import { PostgresRepository } from './postgres-repository.js';
import { startPgliteServer } from './pgliteServer.js';

/**
 * Every table in schema.ts, parents first (foreign keys point to earlier entries).
 * `tests/db-copy.test.ts` fails if a schema table is missing here or listed after a child.
 */
export const COPY_ORDER = [
  'shops',
  'users',
  'user_shops',
  'devices',
  'otp_codes',
  'auth_attempts',
  'stock_items',
  'parties',
  'global_price_benchmarks',
  'draft_bills',
  'invoices',
  'receipts',
  'stock_ledger_entries',
  'party_ledger_entries',
  'tally_sync_outbox',
  'merge_records',
  'invoice_counters',
  'price_observations',
  'tally_voucher_lines',
  'shop_item_knowledge',
  'global_item_knowledge',
  'ai_usage',
  'knowledge_changes',
  'parser_reviews',
  'voice_log_records',
  'voice_log_labels',
  'correction_events',
  'jobs',
] as const;

export interface CopyCount {
  table: string;
  source: number;
  target: number;
}

interface Connection {
  pool: Pool;
  repo: PostgresRepository;
  close(): Promise<void>;
}

async function open(url: string, mustExist = false): Promise<Connection> {
  const dir = fileDatabaseDir(url);
  // PGlite silently creates an empty database for a wrong path; a source must already be one.
  if (mustExist && dir !== undefined && !existsSync(join(dir, 'PG_VERSION'))) {
    throw new Error(`Source database not found: ${dir} is not an existing database folder (no PG_VERSION)`);
  }
  const local = dir !== undefined ? await startPgliteServer(dir) : undefined;
  const pool = new Pool({ connectionString: local?.url ?? url });
  const repo = new PostgresRepository(pool, local && (() => local.close()));
  return { pool, repo, close: () => repo.close() };
}

const quote = (table: string) => `"${table}"`;

async function countRows(pool: Pick<Pool, 'query'>, table: string): Promise<number> {
  const { rows } = await pool.query(`select count(*)::int as n from ${quote(table)}`);
  return rows[0].n as number;
}

/**
 * Copies a whole Kiran database into an empty one (PGlite `file:<dir>` or a Postgres URL).
 * Refuses when the target already has a shop; copies in one target transaction, in batches,
 * then checks every table's row count.
 */
export async function copyDatabase(params: {
  from: string;
  to: string;
  batchSize?: number;
}): Promise<CopyCount[]> {
  const batchSize = params.batchSize ?? 500;
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('batchSize must be a positive integer');
  const sameLocation = (url: string) => fileDatabaseDir(url) ?? url.trim();
  if (sameLocation(params.from) === sameLocation(params.to)) {
    throw new Error('Source and target are the same database; refusing to copy');
  }
  const source = await open(params.from, true);
  let target: Connection | undefined;
  try {
    target = await open(params.to);
    await target.repo.migrate();
    if ((await countRows(target.pool, 'shops')) > 0) {
      throw new Error('Target already has shops; refusing to copy');
    }
    const client = await target.pool.connect();
    // One read-only repeatable-read snapshot of the source, so paging sees a consistent database.
    const src = await source.pool.connect();
    try {
      await src.query('begin isolation level repeatable read read only');
      await client.query('begin');
      for (const table of COPY_ORDER) {
        for (let offset = 0; ; offset += batchSize) {
          const { rows } = await src.query(
            `select to_jsonb(t) as r from ${quote(table)} t order by t.ctid limit $1 offset $2`,
            [batchSize, offset],
          );
          if (rows.length === 0) break;
          await client.query(
            `insert into ${quote(table)} select * from jsonb_populate_recordset(null::${quote(table)}, $1::jsonb)`,
            [JSON.stringify(rows.map((row) => row.r))],
          );
          if (rows.length < batchSize) break;
        }
      }
      const counts: CopyCount[] = [];
      for (const table of COPY_ORDER) {
        counts.push({
          table,
          source: await countRows(src, table),
          target: await countRows(client, table),
        });
      }
      const bad = counts.filter((c) => c.source !== c.target);
      if (bad.length > 0) {
        throw new Error(
          `Row counts differ: ${bad.map((c) => `${c.table} (source ${c.source}, target ${c.target})`).join(', ')}`,
        );
      }
      await client.query('commit');
      return counts;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      await src.query('rollback').catch(() => undefined);
      src.release();
      client.release();
    }
  } finally {
    await target?.close();
    await source.close();
  }
}
