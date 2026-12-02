import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer, type BuiltServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { startMockTallyServer, type MockTallyServer } from '../src/tally/mockTallyServer.js';

let built: BuiltServer;
let app: FastifyInstance;
let mock: MockTallyServer;
let token = '';
const base = `/api/shops/${DEMO_SHOP_ID}`;
const auth = () => ({ authorization: `Bearer ${token}` });

async function login(): Promise<string> {
  const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp: otp.json().devOtp, deviceId: 'jobs-kb', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
  });
  return verify.json().token as string;
}
const status = async (id: string) => {
  const res = await app.inject({ method: 'GET', url: `${base}/jobs/${id}`, headers: auth() });
  return res;
};

beforeAll(async () => {
  mock = await startMockTallyServer({ port: 0 });
  built = await buildServer({
    config: {
      nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, tallyUrl: mock.url,
      jobs: { ...loadConfig().jobs, mode: 'worker' },
    },
    logger: false,
  });
  app = built.app;
  await app.ready();
  token = await login();
});
afterAll(async () => {
  await app.close();
  await mock.close();
});

describe('knowledge refresh as a job (worker mode)', () => {
  it('staff can read job status', async () => {
    const otp = await app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
    const v = await app.inject({
      method: 'POST', url: '/api/auth/verify-otp',
      payload: { phone: DEMO_OWNER_PHONE, otp: otp.json().devOtp, deviceId: 'jobs-staff', role: 'READ_ONLY_STAFF', shopId: DEMO_SHOP_ID },
    });
    const job = await built.ctx.repo.enqueueJob({ kind: 'x', shopId: DEMO_SHOP_ID, payload: {} });
    const res = await app.inject({ method: 'GET', url: `${base}/jobs/${job.id}`, headers: { authorization: `Bearer ${v.json().token}` } });
    expect(res.statusCode, res.body).toBe(200);
  });

  it('a job with no shop is 404 JOB_NOT_FOUND', async () => {
    const job = await built.ctx.repo.enqueueJob({ kind: 'price.benchmarks', payload: {} });
    const res = await status(job.id);
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('JOB_NOT_FOUND');
  });

  it('returns 202 with a job id; the job is QUEUED then DONE after tick', async () => {
    const res = await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth() });
    expect(res.statusCode, res.body).toBe(202);
    const { jobId } = res.json();
    expect(typeof jobId).toBe('string');
    expect((await status(jobId)).json()).toMatchObject({ id: jobId, kind: 'knowledge.refresh', status: 'QUEUED', attempts: 0 });
    await built.ctx.jobs.tick();
    const done = (await status(jobId)).json();
    expect(done).toMatchObject({ status: 'DONE', attempts: 1 });
    expect(done.finishedAt).toBeTruthy();
  });

  it("another shop's job is 404 JOB_NOT_FOUND", async () => {
    const other = await built.ctx.repo.enqueueJob({ kind: 'knowledge.refresh', shopId: 'some-other-shop', payload: {} });
    const res = await status(other.id);
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('JOB_NOT_FOUND');
    expect((await status('missing')).statusCode).toBe(404);
  });

  it('a Tally sync enqueues one refresh; a second sync before it runs is absorbed', async () => {
    const sync = () => app.inject({ method: 'POST', url: `${base}/tally/sync`, headers: auth() });
    expect((await sync()).statusCode).toBe(200);
    expect((await sync()).statusCode).toBe(200);
    // onSynced queued exactly one refresh for the shop (the second sync was absorbed).
    const stats = await built.ctx.repo.jobStats(new Date(Date.now() - 3_600_000).toISOString());
    const queuedRefresh = stats.filter((r) => r.kind === 'knowledge.refresh' && r.status === 'QUEUED');
    expect(queuedRefresh).toEqual([{ kind: 'knowledge.refresh', status: 'QUEUED', count: 1 }]);
    // A manual refresh now is absorbed into it too.
    const a = (await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth() })).json().jobId;
    const b = (await app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers: auth() })).json().jobId;
    expect(b).toBe(a);
    expect((await status(a)).json().status).toBe('QUEUED');
    await built.ctx.jobs.tick();
    expect((await status(a)).json().status).toBe('DONE');
  });
});

describe('knowledge refresh in inline mode', () => {
  it('answers 200 with the refresh result and the job id; the job is DONE', async () => {
    const inline = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, tallyUrl: mock.url, jobs: { ...loadConfig().jobs, mode: 'inline' } },
      logger: false,
    });
    await inline.app.ready();
    try {
      const otp = await inline.app.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
      const v = await inline.app.inject({
        method: 'POST', url: '/api/auth/verify-otp',
        payload: { phone: DEMO_OWNER_PHONE, otp: otp.json().devOtp, deviceId: 'jobs-inline', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
      });
      const headers = { authorization: `Bearer ${v.json().token}` };
      const res = await inline.app.inject({ method: 'POST', url: `${base}/knowledge/refresh`, headers });
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json();
      expect(body.tally.status).toBeDefined();
      expect(typeof body.jobId).toBe('string');
      const st = await inline.app.inject({ method: 'GET', url: `${base}/jobs/${body.jobId}`, headers });
      expect(st.json().status).toBe('DONE');
    } finally {
      await inline.app.close();
    }
  });
});
