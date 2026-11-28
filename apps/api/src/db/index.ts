import type { AppConfig } from '../config.js';
import { MemoryRepository } from './memory-repository.js';
import { PostgresRepository } from './postgres-repository.js';
import type { KiranRepository } from './repository.js';
import { DEMO_SHOP_ID, seedDemoKiranaShop } from './seed.js';

export * from './repository.js';
export * from './schema.js';
export { MemoryRepository, normalizeIndianPhone } from './memory-repository.js';
export { PostgresRepository } from './postgres-repository.js';
export { DEMO_OWNER_PHONE, DEMO_SHOP_ID, seedDemoKiranaShop } from './seed.js';

/**
 * Selects `PostgresRepository` when `DATABASE_URL` is configured, otherwise
 * initializes `MemoryRepository` (with demo Rajasthani kirana shop seeded in local dev).
 */
export async function createRepository(config: AppConfig): Promise<KiranRepository> {
  if (config.databaseUrl) {
    const repo = new PostgresRepository(config.databaseUrl);
    await repo.migrate();
    if (config.seedDemoShop && !(await repo.getShop(DEMO_SHOP_ID))) {
      await seedDemoKiranaShop(repo);
    }
    return repo;
  }
  const repo = new MemoryRepository();
  if (config.seedDemoShop) {
    await seedDemoKiranaShop(repo);
  }
  return repo;
}
