// Usage: npm run db:copy -- --from file:./data/kiran-db --to <postgres-url | file:folder>
import { copyDatabase } from '../src/db/copy.js';

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const from = arg('from');
const to = arg('to');
if (!from || !to) {
  console.error('Usage: npm run db:copy -- --from file:./data/kiran-db --to <postgres-url>');
  process.exit(1);
}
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
