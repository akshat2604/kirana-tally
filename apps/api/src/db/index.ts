import { resolve } from 'node:path';
import type { AppConfig } from '../config.js';
import { loadResolvedConfig } from '../platform/config/index.js';
import { MemoryRepository } from './memory-repository.js';
import { PostgresRepository } from './postgres-repository.js';
import type { KiranRepository } from './repository.js';
import { startPgliteServer } from './pgliteServer.js';
import { startDailyBackups } from './backup.js';
import { DEMO_SHOP_ID, seedDemoKiranaShop } from './seed.js';

export * from './repository.js';
export * from './schema.js';
export { MemoryRepository, normalizeIndianPhone } from './memory-repository.js';
export { PostgresRepository } from './postgres-repository.js';
export { DEMO_OWNER_PHONE, DEMO_SHOP_ID, seedDemoKiranaShop } from './seed.js';
export { MemoryAdminStore, PostgresAdminStore, type AdminStore } from './adminStore.js';
export { startPgliteServer, type PgliteServer } from './pgliteServer.js';

/**
 * Selects `PostgresRepository` when `DATABASE_URL` is configured, otherwise
 * initializes `MemoryRepository` (with demo Rajasthani kirana shop seeded in local dev).
 *
 * `DATABASE_URL=file:<dir>` keeps the data on disk: PGlite is opened at that folder and
 * served on a loopback port, so the same Postgres code path runs (see `pgliteServer.ts`).
 */
export async function createRepository(config: AppConfig): Promise<KiranRepository> {
  if (config.databaseUrl) {
    const dataDir = fileDatabaseDir(config.databaseUrl);
    const local = dataDir !== undefined ? await startPgliteServer(dataDir) : undefined;
    let stopBackups: (() => Promise<void>) | undefined;
    const repo = new PostgresRepository(
      local?.url ?? config.databaseUrl,
      local &&
        (async () => {
          await stopBackups?.();
          await local.close();
        }),
    );
    try {
      await repo.migrate();
      if (config.seedDemoShop && !(await repo.getShop(DEMO_SHOP_ID))) {
        await seedDemoKiranaShop(repo);
      }
    } catch (error) {
      await repo.close();
      throw error;
    }
    if (local && dataDir !== undefined && config.nodeEnv !== 'test') {
      const backupDir = loadResolvedConfig().settings.database.backup.dir || `${dataDir}-backups`;
      stopBackups = startDailyBackups(local.dump, resolve(backupDir), {
        keep: config.backupKeep,
        checkEverySeconds: config.backupCheckEverySeconds,
      });
    }
    return repo;
  }
  const repo = new MemoryRepository();
  if (config.seedDemoShop) {
    await seedDemoKiranaShop(repo);
  }
  return repo;
}

/** `file:./data/kiran-db` -> absolute folder (relative to the process cwd); other URLs -> undefined. */
export function fileDatabaseDir(databaseUrl: string): string | undefined {
  if (!databaseUrl.startsWith('file:')) return undefined;
  const dir = databaseUrl.slice('file:'.length);
  if (!dir) throw new Error('DATABASE_URL=file: needs a folder, e.g. file:./data/kiran-db');
  return resolve(dir);
}
