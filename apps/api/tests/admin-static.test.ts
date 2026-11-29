import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';

// The admin SPA is served from a temp dist folder (adminDistDir), so this test never needs a real build.
const ADMIN_PASSWORD = 'static-test-password';
const INDEX_MARKER = 'KIRAN_ADMIN_INDEX_MARKER';
const ASSET_MARKER = 'console.log("kiran-admin-asset")';

let distDir: string;
let secretDir: string;
let app: FastifyInstance;
let closeOff: () => Promise<void>;

beforeAll(async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'kiran-admin-static-'));
  distDir = path.join(root, 'dist');
  secretDir = path.join(root, 'secret');
  mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  mkdirSync(secretDir, { recursive: true });
  writeFileSync(path.join(distDir, 'index.html'), `<!doctype html><title>Admin</title><div>${INDEX_MARKER}</div>`);
  writeFileSync(path.join(distDir, 'assets', 'app.js'), ASSET_MARKER);
  writeFileSync(path.join(secretDir, 'env.txt'), 'TOP_SECRET_VALUE');
  closeOff = async () => rmSync(root, { recursive: true, force: true });

  const built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: false, databaseUrl: undefined, adminPassword: ADMIN_PASSWORD },
    adminDistDir: distDir,
    logger: false,
  });
  app = built.app;
});

afterAll(async () => {
  await app?.close();
  await closeOff?.();
});

describe('admin web app static serving', () => {
  it('serves index.html at /admin and /admin/ when ADMIN_PASSWORD is set', async () => {
    for (const url of ['/admin', '/admin/']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain(INDEX_MARKER);
    }
  });

  it('falls back to index.html for client-side hash routes under /admin', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin/overview' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(INDEX_MARKER);
  });

  it('serves built asset files from dist', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin/assets/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(ASSET_MARKER);
  });

  it('never serves files outside the dist folder', async () => {
    for (const url of ['/admin/..%2Fsecret%2Fenv.txt', '/admin/../secret/env.txt', '/admin/%2e%2e/secret/env.txt']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body).not.toContain('TOP_SECRET_VALUE');
    }
  });

  it('leaves the API routes untouched', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });
});

describe('admin web app when off', () => {
  it('returns 404 for /admin when ADMIN_PASSWORD is not set', async () => {
    const off = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: false, databaseUrl: undefined, adminPassword: undefined },
      adminDistDir: distDir,
      logger: false,
    });
    try {
      for (const url of ['/admin', '/admin/overview']) {
        const res = await off.app.inject({ method: 'GET', url });
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain(INDEX_MARKER);
      }
    } finally {
      await off.app.close();
    }
  });

  it('answers 404 with a build hint when the dist folder has no index.html', async () => {
    const missing = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: false, databaseUrl: undefined, adminPassword: ADMIN_PASSWORD },
      adminDistDir: path.join(secretDir, 'not-built'),
      logger: false,
    });
    try {
      const res = await missing.app.inject({ method: 'GET', url: '/admin' });
      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe('ADMIN_NOT_BUILT');
    } finally {
      await missing.app.close();
    }
  });
});
