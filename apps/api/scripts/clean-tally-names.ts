/**
 * Cleans the shown names of a shop's Tally-imported customers and items ("X..Anil Ji" ->
 * "Anil Ji"). Tally names are untouched, so Tally export still matches. Owner renames are kept.
 *
 *   npm run tally:clean-names -- --shop <shopId>            # preview only
 *   npm run tally:clean-names -- --shop <shopId> --apply    # save
 *
 * Uses DATABASE_URL (file:<dir> PGlite is single-process: stop the API first).
 */
import { loadConfig } from '../src/config.js';
import { createRepository } from '../src/db/index.js';
import { cleanTallyDisplayNames } from '../src/services/tallyDisplayNames.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shopFlag = args.indexOf('--shop');
  const shopId = shopFlag === -1 ? undefined : args[shopFlag + 1];
  if (!shopId) {
    console.error('Usage: npm run tally:clean-names -- --shop <shopId> [--apply]');
    process.exit(2);
  }
  const apply = args.includes('--apply');

  const repo = await createRepository(loadConfig());
  try {
    const changes = await cleanTallyDisplayNames(repo, shopId, { apply });
    for (const c of changes) console.log(`${c.kind}\t${c.from}\t->\t${c.to}`);
    const parties = changes.filter((c) => c.kind === 'PARTY').length;
    console.log(
      `${apply ? 'Cleaned' : 'Would clean'} ${parties} customers and ${changes.length - parties} items` +
        (apply ? '.' : ' (preview; add --apply to save).'),
    );
  } finally {
    await repo.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
