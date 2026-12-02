// OTP guess/request limits, admin login limit (Postgres-backed counters) and the production JWT_SECRET rule.
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

const PIN = '654321';

let app: FastifyInstance | undefined;

async function startServer(config: Record<string, unknown>): Promise<FastifyInstance> {
  const built = await buildServer({
    config: { nodeEnv: 'test', seedDemoShop: true, databaseUrl: undefined, tempMasterOtp: PIN, ...config } as never,
    logger: false,
  });
  app = built.app;
  return built.app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function wrongOf(code: string): string {
  return code === '000000' ? '000001' : '000000';
}

async function requestOtp(server: FastifyInstance, phone: string) {
  return server.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone } });
}

async function verify(server: FastifyInstance, phone: string, otp: string) {
  return server.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone, otp, deviceId: 'limits-counter', role: 'PRIMARY_COUNTER', shopId: DEMO_SHOP_ID },
  });
}

describe('OTP guess limit', () => {
  it('burns a code after 5 wrong guesses, even if the 6th is right', async () => {
    const server = await startServer({ loginPolicy: 'open' });
    const { devOtp } = (await requestOtp(server, DEMO_OWNER_PHONE)).json();
    for (let i = 0; i < 5; i++) {
      expect((await verify(server, DEMO_OWNER_PHONE, wrongOf(devOtp))).statusCode).toBe(401);
    }
    const res = await verify(server, DEMO_OWNER_PHONE, devOtp);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('OTP_LOCKED');
  });

  it('parallel wrong guesses cannot exceed the limit (atomic counter)', async () => {
    const server = await startServer({ loginPolicy: 'open' });
    const { devOtp } = (await requestOtp(server, DEMO_OWNER_PHONE)).json();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => verify(server, DEMO_OWNER_PHONE, wrongOf(devOtp))),
    );
    const codes = results.map((r) => r.json().code);
    expect(results.every((r) => r.statusCode === 401)).toBe(true);
    expect(codes.filter((c) => c === 'INVALID_OTP')).toHaveLength(5);
    expect(codes.filter((c) => c === 'OTP_LOCKED')).toHaveLength(15);
    const after = await verify(server, DEMO_OWNER_PHONE, devOtp);
    expect(after.json().code).toBe('OTP_LOCKED');
  });

  it('the fixed PIN is not counted or locked', async () => {
    const server = await startServer({ loginPolicy: 'open' });
    await requestOtp(server, DEMO_OWNER_PHONE);
    for (let i = 0; i < 5; i++) {
      expect((await verify(server, DEMO_OWNER_PHONE, '000000')).statusCode).toBe(401);
    }
    expect((await verify(server, DEMO_OWNER_PHONE, PIN)).statusCode).toBe(200);
  });
});

describe('OTP request limit (members-only)', () => {
  it('members-only: 6th OTP request in an hour is refused', async () => {
    const server = await startServer({ loginPolicy: 'members-only' });
    for (let i = 0; i < 5; i++) {
      expect((await requestOtp(server, DEMO_OWNER_PHONE)).statusCode).toBe(200);
    }
    const res = await requestOtp(server, DEMO_OWNER_PHONE);
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('TOO_MANY_OTP_REQUESTS');
  });

  it('open policy has no request limit', async () => {
    const server = await startServer({ loginPolicy: 'open' });
    for (let i = 0; i < 7; i++) {
      expect((await requestOtp(server, DEMO_OWNER_PHONE)).statusCode).toBe(200);
    }
  });
});

describe('admin login limit', () => {
  it('admin login: 6th attempt in 60 s from one IP is 429', async () => {
    const server = await startServer({ adminPassword: 'correct-horse', jwtSecret: 'test-secret' });
    for (let i = 0; i < 5; i++) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: 'wrong-password' },
      });
      expect(res.statusCode).toBe(401);
    }
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { password: 'correct-horse' },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('TOO_MANY_ATTEMPTS');
  });
});

describe('JWT_SECRET in production', () => {
  it('production refuses to start without JWT_SECRET', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
  });

  it('production accepts an explicit JWT_SECRET', () => {
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'a-real-secret' }).jwtSecret).toBe('a-real-secret');
  });
});
