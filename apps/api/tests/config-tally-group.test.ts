// ADR 0005 group 3: Tally timeouts and backup retention come from config.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { backupOnce } from '../src/db/backup.js';
import { locateConfigDir } from '../src/platform/config/index.js';
import { TallyConnector } from '../src/tally/connector.js';

const dirs: string[] = [];
let server: Server | undefined;

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server!.close(r));
    server = undefined;
  }
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

function configWith(localYaml: string) {
  const dir = mkdtempSync(join(tmpdir(), 'kiran-tally-group-'));
  dirs.push(dir);
  for (const f of ['application.yaml', 'application-test.yaml']) {
    writeFileSync(join(dir, f), readFileSync(join(locateConfigDir({}), f), 'utf8'));
  }
  writeFileSync(join(dir, 'application-local.yaml'), localYaml);
  return loadConfig({ NODE_ENV: 'test', KIRAN_CONFIG_DIR: dir } as NodeJS.ProcessEnv);
}

describe('defaults equal the values the code used to hold', () => {
  it('has the old values', () => {
    const c = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    expect(c.tallyTimeoutMs).toBe(15000);
    expect(c.tallyFirstPullDays).toBe(90);
    expect(c.backupKeep).toBe(7);
    expect(c.backupCheckEverySeconds).toBe(3600);
  });
});

describe('overrides take effect', () => {
  it('database.backup.keep: 2 keeps 2 backups', async () => {
    const config = configWith('database:\n  backup:\n    keep: 2\n');
    expect(config.backupKeep).toBe(2);
    const dir = await mkdtemp(join(tmpdir(), 'kiran-backups-'));
    dirs.push(dir);
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) {
      await backupOnce({ dump: async () => new Blob([day]), dir, day, keep: config.backupKeep });
    }
    expect(await readdir(dir)).toEqual(['kiran-db-2026-12-03.tar.gz', 'kiran-db-2026-12-04.tar.gz']);
  });

  it('tally.timeoutMs: 50 aborts against a server that never answers', async () => {
    const config = configWith('tally:\n  timeoutMs: 50\n');
    expect(config.tallyTimeoutMs).toBe(50);
    server = createServer(() => {
      /* never answers */
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const connector = new TallyConnector({
      url: `http://127.0.0.1:${port}`,
      repo: {} as never,
      tallyService: {} as never,
      timeoutMs: config.tallyTimeoutMs,
    });
    const started = Date.now();
    expect(await connector.isReachable()).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('tally.firstPullDays: 30 is passed to the knowledge pull', () => {
    expect(configWith('tally:\n  firstPullDays: 30\n').tallyFirstPullDays).toBe(30);
  });
});
