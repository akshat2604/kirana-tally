// TEMPORARY (owner, 2026-12-02): the fixed login PIN (set through TEMP_MASTER_OTP / auth.tempMasterOtp) lets the pilot log in on a hosted
// server before OTP delivery exists. Delete this file together with auth.tempMasterOtp in
// config/application.yaml once WhatsApp OTP is built.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE, DEMO_SHOP_ID } from '../src/db/index.js';

// A fixture PIN; the real one lives only in the environment.
const PIN = '654321';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await buildServer({
    config: { nodeEnv: 'production', seedDemoShop: true, databaseUrl: undefined, tempMasterOtp: PIN },
    logger: false,
  }));
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

const verify = (otp: string) =>
  app.inject({
    method: 'POST',
    url: '/api/auth/verify-otp',
    payload: { phone: DEMO_OWNER_PHONE, otp, deviceId: 'pin-device', shopId: DEMO_SHOP_ID },
  });

describe('temporary fixed login PIN', () => {
  it('logs in without requesting a code, even in production', async () => {
    const res = await verify(PIN);
    expect(res.statusCode).toBe(200);
    expect(res.json().shopId).toBe(DEMO_SHOP_ID);
  });

  it('still works after a code was requested, and again (never used up)', async () => {
    const otpRes = await app.inject({
      method: 'POST',
      url: '/api/auth/request-otp',
      payload: { phone: DEMO_OWNER_PHONE },
    });
    expect(otpRes.statusCode).toBe(200);
    expect(otpRes.json().devOtp).toBeUndefined();
    expect((await verify(PIN)).statusCode).toBe(200);
    expect((await verify(PIN)).statusCode).toBe(200);
  });

  it('does not make other wrong codes pass', async () => {
    const res = await verify('654322');
    expect(res.statusCode).toBe(401);
  });

  it('is no PIN at all when none is configured', async () => {
    const built = await buildServer({
      config: { nodeEnv: 'production', seedDemoShop: true, databaseUrl: undefined },
      logger: false,
    });
    await built.app.ready();
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/auth/verify-otp',
      payload: { phone: DEMO_OWNER_PHONE, otp: PIN, deviceId: 'pin-device', shopId: DEMO_SHOP_ID },
    });
    expect(res.statusCode).toBe(401);
    await built.app.close();
  });
});
