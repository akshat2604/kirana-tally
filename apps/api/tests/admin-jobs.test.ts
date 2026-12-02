import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer, type BuiltServer } from '../src/server.js';

const PASSWORD = 'test-admin-password';
let built: BuiltServer;
let app: FastifyInstance;
let token = '';
const auth = () => ({ authorization: `Bearer ${token}` });

async function makeDead(kind: string): Promise<string> {
  const now = new Date().toISOString();
  const job = await built.ctx.repo.enqueueJob({ kind, payload: { secret: 'x' }, runAfter: now });
  const [claimed] = await built.ctx.repo.claimJobs({ workerId: 'w', now, limit: 1, leaseMs: 1000, ids: [job.id] });
  expect(claimed?.id).toBe(job.id);
  await built.ctx.repo.failJob(job.id, 'w', { now, error: 'boom', retryAt: null });
  return job.id;
}

beforeAll(async () => {
  built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, adminPassword: PASSWORD },
    logger: false,
  });
  app = built.app;
  const res = await app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: PASSWORD } });
  token = res.json().token;
});
afterAll(async () => {
  await app.close();
});

describe('admin jobs routes', () => {
  it('rejects requests without a token', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/admin/jobs' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/admin/jobs/x/retry' })).statusCode).toBe(401);
  });

  it('returns stats by kind and status and dead jobs without payload', async () => {
    const id = await makeDead('t7.stats');
    const res = await app.inject({ method: 'GET', url: '/api/admin/jobs?hours=24', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.stats).toContainEqual({ kind: 't7.stats', status: 'DEAD', count: 1 });
    const dead = body.dead.find((j: { id: string }) => j.id === id);
    expect(dead.lastError).toBe('boom');
    expect('payload' in dead).toBe(false);
  });

  it('retry moves a DEAD job to QUEUED', async () => {
    const id = await makeDead('t7.retry');
    const res = await app.inject({ method: 'POST', url: `/api/admin/jobs/${id}/retry`, headers: auth() });
    expect(res.json()).toEqual({ retried: true });
    expect((await built.ctx.repo.getJob(id))?.status).toBe('QUEUED');
    const again = await app.inject({ method: 'POST', url: `/api/admin/jobs/${id}/retry`, headers: auth() });
    expect(again.json()).toEqual({ retried: false });
  });
});
