import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { is } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COPY_ORDER, copyDatabase } from '../src/db/copy.js';
import * as schema from '../src/db/schema.js';
import { DEMO_SHOP_ID, PostgresRepository, seedDemoKiranaShop, startPgliteServer } from '../src/db/index.js';
import { BillingServiceImpl } from '../src/services/billing.js';

const schemaTables = Object.values(schema).filter((v) => is(v, PgTable)) as unknown as PgTable[];

describe('COPY_ORDER guard', () => {
  it('lists every table exported from schema.ts exactly once', () => {
    const names = schemaTables.map((t) => getTableConfig(t).name).sort();
    expect([...COPY_ORDER].sort()).toEqual(names);
  });

  it('lists parents before the tables that reference them', () => {
    for (const table of schemaTables) {
      const config = getTableConfig(table);
      for (const fk of config.foreignKeys) {
        const parent = getTableConfig(fk.reference().foreignTable).name;
        expect(COPY_ORDER.indexOf(parent as never), `${parent} before ${config.name}`).toBeLessThan(
          COPY_ORDER.indexOf(config.name as never),
        );
      }
    }
  });
});

describe('copyDatabase', () => {
  let root: string;
  let sourceDir: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'kiran-copy-'));
    sourceDir = join(root, 'source');
    const server = await startPgliteServer(sourceDir);
    const repo = new PostgresRepository(server.url, () => server.close());
    await repo.migrate();
    await seedDemoKiranaShop(repo);
    const sugar = (await repo.listStockItems(DEMO_SHOP_ID)).find((i) => i.baseUnit === 'Kg') ?? (await repo.listStockItems(DEMO_SHOP_ID))[0]!;
    const results = await new BillingServiceImpl(repo).syncCounterInvoices(DEMO_SHOP_ID, [
      {
        clientEventId: 'evt-copy-1',
        invoiceDate: new Date().toISOString().slice(0, 10),
        lines: [
          {
            itemId: sugar.id,
            itemName: sugar.name,
            qty: 2,
            unit: sugar.baseUnit,
            rate: 100,
            isTaxInclusive: true,
            gstSlab: 5,
            conversionFactor: 1,
            baseUnit: sugar.baseUnit,
            baseQty: 2,
          },
        ],
      },
    ]);
    expect(results.results).toHaveLength(1);
    expect(results.results[0]?.status).not.toBe('FAILED');
    const db = repo.database();
    await db.insert(schema.voiceLogRecords).values({
      id: 'vl-1',
      shopId: DEMO_SHOP_ID,
      createdAt: '2026-12-02T00:00:00.000Z',
      record: { text: 'do kilo cheeni' },
    });
    await db.insert(schema.correctionEvents).values({
      id: 'ce-1',
      shopId: DEMO_SHOP_ID,
      at: '2026-12-02T00:00:00.000Z',
      kind: 'ITEM_RENAMED',
      event: { from: 'a', to: 'b' },
    });
    await repo.close();
  }, 120_000);
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('copies every table with equal counts and the invoice reads back identical', async () => {
    const to = `file:${join(root, 'target')}`;
    const counts = await copyDatabase({ from: `file:${sourceDir}`, to, batchSize: 3 });
    expect(counts.map((c) => c.table)).toEqual([...COPY_ORDER]);
    for (const c of counts) expect(c.target, c.table).toBe(c.source);
    const byTable = Object.fromEntries(counts.map((c) => [c.table, c.source]));
    expect(byTable['shops']).toBe(1);
    expect(byTable['invoices']).toBe(1);
    expect(byTable['voice_log_records']).toBe(1);
    expect(byTable['correction_events']).toBe(1);
    expect(byTable['stock_items']).toBeGreaterThan(3); // more than one batch of 3

    const read = async (dir: string) => {
      const server = await startPgliteServer(dir);
      const repo = new PostgresRepository(server.url, () => server.close());
      try {
        return await repo.listInvoices(DEMO_SHOP_ID);
      } finally {
        await repo.close();
      }
    };
    const [a, b] = [await read(sourceDir), await read(join(root, 'target'))];
    expect(a).toHaveLength(1);
    expect(b).toEqual(a);
  }, 120_000);

  it('refuses a target that already has a shop and leaves it unchanged', async () => {
    const targetDir = join(root, 'busy');
    const server = await startPgliteServer(targetDir);
    const repo = new PostgresRepository(server.url, () => server.close());
    await repo.migrate();
    await seedDemoKiranaShop(repo);
    const before = await repo.listStockItems(DEMO_SHOP_ID);
    await repo.close();

    await expect(copyDatabase({ from: `file:${sourceDir}`, to: `file:${targetDir}` })).rejects.toThrow(
      'Target already has shops; refusing to copy',
    );

    const reopened = await startPgliteServer(targetDir);
    const again = new PostgresRepository(reopened.url, () => reopened.close());
    const after = await again.listStockItems(DEMO_SHOP_ID);
    expect(after).toHaveLength(before.length);
    expect(await again.listInvoices(DEMO_SHOP_ID)).toHaveLength(0);
    await again.close();
  }, 120_000);

  it('refuses a source folder that does not exist, and does not create it', async () => {
    const missing = join(root, 'no-such-source');
    await expect(copyDatabase({ from: `file:${missing}`, to: `file:${join(root, 't1')}` })).rejects.toThrow(
      'Source database not found',
    );
    expect(existsSync(missing)).toBe(false);
    expect(existsSync(join(root, 't1'))).toBe(false);
  });

  it('refuses an existing empty folder without PG_VERSION as source', async () => {
    const empty = join(root, 'empty-source');
    await mkdir(empty);
    await expect(copyDatabase({ from: `file:${empty}`, to: `file:${join(root, 't2')}` })).rejects.toThrow(
      'Source database not found',
    );
    expect(existsSync(join(empty, 'PG_VERSION'))).toBe(false);
  });

  it('refuses when source and target are the same location', async () => {
    await expect(copyDatabase({ from: `file:${sourceDir}`, to: `file:${sourceDir}/` })).rejects.toThrow(
      'same database',
    );
  });
});
