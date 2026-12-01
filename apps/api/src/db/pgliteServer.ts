import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createServer } from 'node:net';

export interface PgliteServer {
  /** Postgres wire URL for `PostgresRepository` (node-postgres). */
  url: string;
  close(): Promise<void>;
  /** A consistent copy of the whole database, for backups. */
  dump(): Promise<Blob>;
}

/** Asks the OS for an unused loopback port, then releases it. */
async function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('Could not find a free loopback port'));
      });
    });
  });
}

/**
 * Opens PGlite (Postgres in WASM) on disk at `dataDir` and serves it over the
 * Postgres wire protocol on 127.0.0.1, so the normal `PostgresRepository` runs unchanged.
 */
export async function startPgliteServer(dataDir: string): Promise<PgliteServer> {
  const db = await PGlite.create(dataDir);
  const port = await freeLoopbackPort();
  const socket = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 10 });
  try {
    await socket.start();
  } catch (error) {
    await db.close();
    throw error;
  }
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    dump: () => db.dumpDataDir('gzip'),
    close: async () => {
      await socket.stop();
      await db.close();
    },
  };
}
