import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildServer } from '../src/server.js';
import { createRepository, DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';
import { logBackground } from '../src/platform/logging.js';

const testConfig = { nodeEnv: 'test' as const, seedDemoShop: true, databaseUrl: undefined };
let app: FastifyInstance;
let token = '';

beforeAll(async () => {
  ({ app } = await buildServer({ config: testConfig, logger: false }));
  await app.ready();
  const otp = await app.inject({
    method: 'POST',
    url: '/api/auth/request-otp',
    payload: { phone: DEMO_OWNER_PHONE },
  });
  const verify = await app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: {
      phone: DEMO_OWNER_PHONE,
      otp: otp.json().devOtp,
      deviceId: 'rid-1',
      role: 'PRIMARY_COUNTER',
      shopId: DEMO_SHOP_ID,
    },
  });
  token = verify.json().token as string;
});

afterAll(async () => {
  await app.close();
});

describe('request ids', () => {
  it('every reply carries x-request-id', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const missing = await app.inject({ method: 'GET', url: '/no/such/route' });
    expect(missing.headers['x-request-id']).toBeTruthy();
    const body = missing.json();
    expect(missing.statusCode).toBe(404);
    expect(body.code).toBe('NOT_FOUND');
    expect(body.requestId).toBe(missing.headers['x-request-id']);
  });

  it('echoes a valid incoming x-request-id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'abcdef12-3456' },
    });
    expect(res.headers['x-request-id']).toBe('abcdef12-3456');
  });

  it('replaces an invalid incoming x-request-id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'a b' },
    });
    expect(res.headers['x-request-id']).not.toBe('a b');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a 404 AppError body carries the same requestId as the header', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/shops/${DEMO_SHOP_ID}/items/no-such-item-xyz`,
      headers: { authorization: `Bearer ${token}`, 'x-request-id': 'req-404-check' },
    });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.code).toBeTruthy();
    expect(body.requestId).toBe('req-404-check');
    expect(res.headers['x-request-id']).toBe('req-404-check');
  });
});

describe('/ready', () => {
  it('is 200 with the memory repository', async () => {
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it('is 503 DB_UNAVAILABLE when the database ping throws', async () => {
    const repo = await createRepository({ ...loadConfig(), ...testConfig });
    repo.ping = async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.5:5432 for +919829012345');
    };
    const down = await buildServer({ config: testConfig, repo, logger: false });
    await down.app.ready();
    const res = await down.app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.code).toBe('DB_UNAVAILABLE');
    expect(body.requestId).toBe(res.headers['x-request-id']);
    await down.app.close();
  });
});

describe('logBackground', () => {
  it('logs error name, code and context, never the message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = Object.assign(new TypeError('secret +919829012345'), { code: 'EPIPE' });
    logBackground(err, { job: 'voice-log', invoiceId: 'inv-1' });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).toContain('TypeError');
    expect(line).toContain('EPIPE');
    expect(line).toContain('voice-log');
    expect(line).toContain('inv-1');
    expect(line).not.toContain('secret');
    spy.mockRestore();
  });
});
