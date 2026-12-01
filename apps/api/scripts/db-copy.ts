// Usage: npm run db:copy -- --from file:./data/kiran-db --to <postgres-url | file:folder>
import { copyDatabase } from '../src/db/copy.js';

const USAGE = 'Usage: npm run db:copy -- --from file:./data/kiran-db --to <postgres-url>';

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const flag = `--${name}`;
  const i = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (i < 0) return undefined;
  const value = args[i]!.startsWith(`${flag}=`) ? args[i]!.slice(flag.length + 1) : args[i + 1];
  if (!value || value.startsWith('--')) fail(`Missing value for ${flag}`);
  return value;
}

const from = arg('from');
const to = arg('to');
if (!from || !to) {
  fail('Both --from and --to are required');
}
console.warn('Stop the API first: the source must not be written during the copy (the copy reads one snapshot).');
try {
  const counts = await copyDatabase({ from, to });
  console.log('table'.padEnd(28) + 'source'.padStart(8) + 'target'.padStart(8));
  for (const c of counts) {
    console.log(c.table.padEnd(28) + String(c.source).padStart(8) + String(c.target).padStart(8));
  }
  console.log('Copy complete: all row counts match.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
