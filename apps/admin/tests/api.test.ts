import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOKEN_KEY, get, getBlob, login, onUnauthorized, post } from '../src/api';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('admin api client', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('login stores the token in sessionStorage and get sends it as a bearer token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { token: 'tok-1', expiresInSeconds: 43200 }))
      .mockResolvedValueOnce(jsonResponse(200, [{ id: 's1' }]));
    vi.stubGlobal('fetch', fetchMock);

    await login('secret');
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe('tok-1');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/login');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ password: 'secret' });

    const shops = await get<{ id: string }[]>('/api/admin/shops');
    expect(shops).toEqual([{ id: 's1' }]);
    const headers = new Headers(fetchMock.mock.calls[1][1].headers);
    expect(headers.get('Authorization')).toBe('Bearer tok-1');
  });

  it('post sends a JSON body with the bearer token', async () => {
    sessionStorage.setItem(TOKEN_KEY, 'tok-2');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(post('/api/admin/knowledge/changes/x/undo', { a: 1 })).resolves.toEqual({ ok: true });
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ a: 1 });
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok-2');
  });

  it('getBlob sends the bearer token and returns the body as a Blob', async () => {
    sessionStorage.setItem(TOKEN_KEY, 'tok-3');
    const fetchMock = vi.fn().mockResolvedValue(new Response('abc', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const blob = await getBlob('/api/admin/recordings/r1/audio');
    expect(blob.size).toBe(3);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer tok-3');
  });

  it('a 404 from getBlob rejects with the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(404, { error: 'NOT_FOUND', code: 'NOT_FOUND', message: 'no audio' })));
    await expect(getBlob('/api/admin/recordings/r1/audio')).rejects.toMatchObject({ status: 404 });
  });

  it('a 401 clears the token and tells the app to show Login', async () => {
    sessionStorage.setItem(TOKEN_KEY, 'stale');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, { error: 'UNAUTHORIZED', code: 'UNAUTHORIZED', message: 'expired' })));
    const listener = vi.fn();
    const unsubscribe = onUnauthorized(listener);

    await expect(get('/api/admin/overview')).rejects.toMatchObject({ status: 401 });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
