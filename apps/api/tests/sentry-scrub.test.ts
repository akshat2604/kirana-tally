import { describe, expect, it, vi } from 'vitest';
import type { Event } from '@sentry/node';

vi.mock('../src/platform/sentry.js', async (orig) => {
  const real = await orig<typeof import('../src/platform/sentry.js')>();
  return { ...real, captureServerError: vi.fn() };
});

import { buildServer } from '../src/server.js';
import { AppError } from '../src/types.js';
import { captureServerError, scrubEvent } from '../src/platform/sentry.js';
import { logBackground } from '../src/platform/logging.js';

describe('scrubEvent', () => {
  it('removes bodies, messages, names, query strings, headers, vars, breadcrumbs', () => {
    const event = {
      exception: {
        values: [
          {
            type: 'Error',
            value: 'party Ramesh Sharma not found',
            stacktrace: { frames: [{ filename: 'a.ts', function: 'f', vars: { name: 'Ramesh' } }] },
          },
        ],
      },
      request: {
        url: 'https://x/v1?key=SECRET',
        query_string: 'key=SECRET',
        data: '{"name":"Ramesh Sharma"}',
        cookies: { s: 'Bearer abc' },
        headers: { authorization: 'Bearer abc', 'user-agent': 'ua', 'x-request-id': 'r1' },
      },
      tags: { requestId: 'r1', shopId: 's1', route: '/x', other: 'Ramesh' },
      user: { id: 'u1', email: 'ramesh@x.com', ip_address: '1.1.1.1' },
      extra: { body: 'Ramesh' },
      contexts: { runtime: { name: 'node' }, state: { name: 'Ramesh' } },
      breadcrumbs: [{ message: 'Ramesh' }],
    } as unknown as Event;
    const out = scrubEvent(event);
    const json = JSON.stringify(out);
    for (const bad of ['Ramesh', 'SECRET', 'Bearer', 'ramesh@']) expect(json).not.toContain(bad);
    expect(out.exception?.values?.[0]?.type).toBe('Error');
    expect(out.tags?.['requestId']).toBe('r1');
    expect(out.user?.id).toBe('u1');
    expect(out.request?.headers?.['user-agent']).toBe('ua');
    expect(out.request?.url).toBe('https://x/v1');
  });
});

describe('capture rules', () => {
  it('captureServerError without init does not throw', async () => {
    const real = await vi.importActual<typeof import('../src/platform/sentry.js')>(
      '../src/platform/sentry.js',
    );
    expect(() => real.captureServerError(new Error('x'), {})).not.toThrow();
  });

  it('captures 5xx but never 4xx AppErrors', async () => {
    const { app } = await buildServer({
      config: { nodeEnv: 'test', seedDemoShop: false, databaseUrl: undefined },
      logger: false,
    });
    app.get('/boom', async () => {
      throw new Error('kaboom');
    });
    app.get('/nope', async () => {
      throw new AppError(404, 'NOPE', 'nope');
    });
    await app.ready();
    vi.mocked(captureServerError).mockClear();
    expect((await app.inject({ url: '/nope' })).statusCode).toBe(404);
    expect(captureServerError).not.toHaveBeenCalled();
    expect((await app.inject({ url: '/boom' })).statusCode).toBe(500);
    expect(captureServerError).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('logBackground captures', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(captureServerError).mockClear();
    logBackground(new Error('x'), { job: 'j' });
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });
});
