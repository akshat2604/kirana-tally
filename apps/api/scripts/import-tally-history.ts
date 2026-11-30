/**
 * Imports a shop's Tally history from TallyPrime exports.
 *
 *   npm run tally:import-history -- --shop <shopId> <Master.xml> <Transactions.xml>
 *
 * Uses DATABASE_URL from the environment (same repository as the API, incl. file:<dir> PGlite).
 */
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createRepository } from '../src/db/index.js';
import { importTallyHistory } from '../src/services/tallyHistoryImport.js';

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npm run tally:import-history -- --shop <shopId> <Master.xml> <Transactions.xml>');
  process.exit(2);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shopFlag = args.indexOf('--shop');
  if (shopFlag === -1 || !args[shopFlag + 1]) usage('Missing --shop <shopId>');
  const shopId = args[shopFlag + 1]!;
  const files = args.filter((_, i) => i !== shopFlag && i !== shopFlag + 1);
  if (files.length !== 2) usage('Expected two files: <Master.xml> <Transactions.xml>');
  const [mastersPath, transactionsPath] = files as [string, string];

  const [mastersXml, transactionsXml] = await Promise.all([
    readFile(mastersPath),
    readFile(transactionsPath),
  ]);

  const repo = await createRepository(loadConfig());
  try {
    const result = await importTallyHistory(repo, shopId, { mastersXml, transactionsXml });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await repo.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
