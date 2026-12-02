// ADR 0005 group 1: OTP and admin limits come from config, with today's numbers as defaults.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { locateConfigDir } from '../src/platform/config/index.js';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

const ADMIN_PW = 'admin-fixture-pw';
let app: FastifyInstance | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await app?.close();
  app = undefined;
});

/** A temp config dir: the real application.yaml plus a local file with the given overrides. */
function configWith(localYaml: string, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kiran-auth-group-'));
  writeFileSync(join(dir, 'application.yaml'), readFileSync(join(locateConfigDir({}), 'application.yaml'), 'utf8'));
  writeFileSync(join(dir, 'application-test.yaml'), readFileSync(join(locateConfigDir({}), 'application-test.yaml'), 'utf8'));
  writeFileSync(join(dir, 'application-local.yaml'), localYaml);
  return loadConfig({ NODE_ENV: 'test', KIRAN_CONFIG_DIR: dir, ...env } as NodeJS.ProcessEnv);
}

async function start(config: ReturnType<typeof loadConfig>): Promise<FastifyInstance> {
  const built = await buildServer({
    config: { ...config, seedDemoShop: true, databaseUrl: undefined },
    logger: false,
  });
  app = built.app;
  await app.ready();
  return app;
}

describe('defaults equal the numbers the code used to hold', () => {
  it('has the old values', () => {
    const c = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    expect(c.otpTtlSeconds).toBe(600);
    expect(c.otpMaxWrongGuesses).toBe(5);
    expect(c.otpMaxRequestsPerHour).toBe(5);
    expect(c.adminTokenTtlSeconds).toBe(43200);
    expect(c.adminLoginWindowSeconds).toBe(60);
    expect(c.adminLoginMaxAttempts).toBe(5);
    expect(c.tempMasterOtp).toBeUndefined();
  });

  it('TEMP_MASTER_OTP in the environment sets the fixed PIN', () => {
    expect(loadConfig({ NODE_ENV: 'test', TEMP_MASTER_OTP: '246810' } as NodeJS.ProcessEnv).tempMasterOtp).toBe('246810');
    expect(loadConfig({ NODE_ENV: 'test', TEMP_MASTER_OTP: '  ' } as NodeJS.ProcessEnv).tempMasterOtp).toBeUndefined();
  });
});

describe('overrides take effect', () => {
  it('auth.otp.ttlSeconds: 1 expires a code after one second', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await start(configWith('auth:\n  otp:\n    ttlSeconds: 1\n'));
    const req = await server.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } });
    const { devOtp } = req.json();
    vi.setSystemTime(Date.now() + 2000);
    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone: DEMO_OWNER_PHONE, otp: devOtp, deviceId: 'd', shopId: DEMO_SHOP_ID },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('OTP_EXPIRED');
  });

  it('auth.otp.maxWrongGuesses: 1 locks the code on the second guess', async () => {
    const server = await start(configWith('auth:\n  otp:\n    maxWrongGuesses: 1\n'));
    const { devOtp } = (await server.inject({ method: 'POST', url: '/api/auth/request-otp', payload: { phone: DEMO_OWNER_PHONE } })).json();
    const wrong = devOtp === '000000' ? '000001' : '000000';
    const guess = async (otp: string) =>
      (await server.inject({ method: 'POST', url: '/api/auth/verify-otp', payload: { phone: DEMO_OWNER_PHONE, otp, deviceId: 'd', shopId: DEMO_SHOP_ID } })).json().code;
    expect(await guess(wrong)).toBe('INVALID_OTP');
    expect(await guess(wrong)).toBe('OTP_LOCKED');
  });

  it('admin.login.maxAttempts: 2 gives 429 on the third login', async () => {
    const server = await start(
      configWith('admin:\n  login:\n    maxAttempts: 2\n', { ADMIN_PASSWORD: ADMIN_PW }),
    );
    const login = (password: string) =>
      server.inject({ method: 'POST', url: '/api/admin/login', payload: { password } });
    expect((await login('wrong-1')).statusCode).toBe(401);
    expect((await login('wrong-2')).statusCode).toBe(401);
    const third = await login(ADMIN_PW);
    expect(third.statusCode).toBe(429);
    expect(third.json().code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('admin.tokenTtlSeconds is reported at login', async () => {
    const server = await start(configWith('admin:\n  tokenTtlSeconds: 90\n', { ADMIN_PASSWORD: ADMIN_PW }));
    const res = await server.inject({ method: 'POST', url: '/api/admin/login', payload: { password: ADMIN_PW } });
    expect(res.json().expiresInSeconds).toBe(90);
  });
});
