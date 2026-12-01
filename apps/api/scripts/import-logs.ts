// Usage: npm run logs:import -- --voice-log data/voice-log --corrections data/corrections
// Target: DATABASE_URL (+ blob env, see config). Reads the source folders, never changes them.
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../src/config.js';
import { createRepository, PostgresRepository } from '../src/db/index.js';
import { createBlobStore } from '../src/platform/blobStoreFactory.js';
import { PostgresCorrectionLogStore } from '../src/services/correctionLogPostgres.js';
import { importLogs } from '../src/services/logImport.js';
import { PostgresVoiceLogStore } from '../src/services/voiceLogPostgres.js';

const USAGE = 'Usage: npm run logs:import -- --voice-log <dir> --corrections <dir>   (needs DATABASE_URL)';

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

function parseArgs(args: string[]): { voiceLog?: string; corrections?: string } {
  const out: { voiceLog?: string; corrections?: string } = {};
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i]!;
    const value = args[i + 1];
    if (flag !== '--voice-log' && flag !== '--corrections') fail(`Unknown argument: ${flag}`);
    if (!value || value.startsWith('--')) fail(`Missing value for ${flag}`);
    if (flag === '--voice-log') out.voiceLog = value;
    else out.corrections = value;
    i += 1;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.voiceLog && !args.corrections) fail('Give --voice-log and/or --corrections');
const base = process.env['INIT_CWD'] ?? process.cwd();
const dirs = {
  voiceLogDir: args.voiceLog ? resolve(base, args.voiceLog) : undefined,
  correctionsDir: args.corrections ? resolve(base, args.corrections) : undefined,
};
for (const dir of [dirs.voiceLogDir, dirs.correctionsDir]) {
  if (dir && !(existsSync(dir) && statSync(dir).isDirectory())) fail(`Source folder not found: ${dir}`);
}

const config = { ...loadConfig(process.env), seedDemoShop: false };
if (!config.databaseUrl) fail('DATABASE_URL is required: the import writes to Postgres.');

const repo = await createRepository(config);
try {
  if (!(repo instanceof PostgresRepository)) fail('DATABASE_URL did not give a Postgres repository.');
  const counts = await importLogs({
    ...dirs,
    target: {
      voice: new PostgresVoiceLogStore(repo.database(), createBlobStore(config)),
      corrections: new PostgresCorrectionLogStore(repo.database()),
    },
  });
  for (const [name, n] of Object.entries(counts)) console.log(name.padEnd(14) + String(n).padStart(8));
} finally {
  await repo.close();
}
