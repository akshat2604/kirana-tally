// Usage: npm run db:restore -- <backup.tar.gz> <new-database-folder>
import { resolve } from 'node:path';
import { restoreBackup } from '../src/db/backup.js';

const [file, target] = process.argv.slice(2);
if (!file || !target) {
  console.error('Usage: npm run db:restore -- <backup.tar.gz> <new-database-folder>');
  process.exit(1);
}
const base = process.env['INIT_CWD'] ?? process.cwd();
await restoreBackup(resolve(base, file), resolve(base, target));
console.log(`Restored into ${resolve(base, target)}. Point DATABASE_URL=file:<that folder> to use it.`);
