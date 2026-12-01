import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { backupOnce, restoreBackup } from '../src/db/backup.js';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'kiran-backup-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const fakeDump = async () => new Blob(['x']);

describe('daily database backup', () => {
  it('restores to a database with the same rows', async () => {
    const db = await PGlite.create(join(tmp(), 'db'));
    await db.exec("create table bills (no text); insert into bills values ('26-27/C-0001')");
    const dir = tmp();
    const file = await backupOnce({ dump: () => db.dumpDataDir('gzip'), dir, day: '2026-12-01' });
    await db.close();

    const target = join(tmp(), 'restored');
    await restoreBackup(file!, target);
    const restored = await PGlite.create(target);
    expect((await restored.query('select no from bills')).rows).toEqual([{ no: '26-27/C-0001' }]);
    await restored.close();
  }, 60_000);

  it('makes one backup a day', async () => {
    const dir = tmp();
    expect(await backupOnce({ dump: fakeDump, dir, day: '2026-12-01' })).toBeDefined();
    expect(await backupOnce({ dump: fakeDump, dir, day: '2026-12-01' })).toBeUndefined();
  });

  it('keeps the last 7 and leaves other files alone', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'notes.txt'), 'mine');
    for (let day = 1; day <= 9; day++) await backupOnce({ dump: fakeDump, dir, day: `2026-12-0${day}` });
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(8);
    expect(files[0]).toBe('kiran-db-2026-12-03.tar.gz');
    expect(files).toContain('notes.txt');
  });

  it('refuses to restore over an existing folder', async () => {
    await expect(restoreBackup('whatever.tar.gz', tmp())).rejects.toThrow(/already exists/);
  });
});
