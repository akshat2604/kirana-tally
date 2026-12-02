// Daily backup of the on-disk database (DATABASE_URL=file:), keeping the last few days.
// The dump is taken from the running database, so it is consistent; copying the folder is not.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { todayIsoDate } from '@kirana/shared';
import { logBackground } from '../platform/logging.js';

export const BACKUPS_TO_KEEP = 7;
const BACKUP_NAME_RE = /^kiran-db-\d{4}-\d{2}-\d{2}\.tar\.gz$/;
const DEFAULT_CHECK_EVERY_SECONDS = 60 * 60;

type Dump = () => Promise<Blob>;

/** Writes the day's backup unless it exists, then drops the oldest. Returns the file written. */
export async function backupOnce(params: {
  dump: Dump;
  dir: string;
  day?: string;
  keep?: number;
}): Promise<string | undefined> {
  const { dump, dir, day = todayIsoDate(), keep = BACKUPS_TO_KEEP } = params;
  await mkdir(dir, { recursive: true });
  const file = join(dir, `kiran-db-${day}.tar.gz`);
  if (existsSync(file)) return undefined;
  const bytes = Buffer.from(await (await dump()).arrayBuffer());
  // Written under another name first: a half-written file must not count as today's backup.
  await writeFile(`${file}.tmp`, bytes);
  await rename(`${file}.tmp`, file);
  const old = (await readdir(dir)).filter((n) => BACKUP_NAME_RE.test(n)).sort().slice(0, -keep);
  for (const name of old) await rm(join(dir, name), { force: true });
  return file;
}

/** Backs up now, then checks hourly for a new day. Returns a stop function that waits for a running backup. */
export function startDailyBackups(
  dump: Dump,
  dir: string,
  options: { keep?: number; checkEverySeconds?: number } = {},
): () => Promise<void> {
  const { keep = BACKUPS_TO_KEEP, checkEverySeconds = DEFAULT_CHECK_EVERY_SECONDS } = options;
  let running: Promise<unknown> = Promise.resolve();
  const run = () => {
    running = backupOnce({ dump, dir, keep })
      .then((file) => {
        if (file) console.log(`[backup] database saved to ${file}`);
      })
      .catch((error: unknown) => logBackground(error, { job: 'db-backup' }));
  };
  run();
  const timer = setInterval(run, checkEverySeconds * 1000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

/** Unpacks a backup into a new database folder. Never writes over an existing one. */
export async function restoreBackup(file: string, targetDir: string): Promise<void> {
  if (existsSync(targetDir)) throw new Error(`${targetDir} already exists; choose a new folder`);
  const db = await PGlite.create({ dataDir: targetDir, loadDataDir: new Blob([await readFile(file)]) });
  await db.close();
}
