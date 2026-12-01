// Thin client for the owner-only /api/admin routes. The admin token lives in sessionStorage
// (per browser tab; gone when the tab closes). A 401 clears it and notifies the app, which shows Login.

export const TOKEN_KEY = 'kiran.admin.token';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Subscribe to "token rejected or missing" events. Returns an unsubscribe function. */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function getToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token: string | null): void {
  try {
    if (token === null) sessionStorage.removeItem(TOKEN_KEY);
    else sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Storage blocked (private window): the token then lives only for this page load.
    memoryToken = token;
  }
}

let memoryToken: string | null = null;

/** Forget the admin token (sign out). */
export function clearToken(): void {
  memoryToken = null;
  setToken(null);
}

function currentToken(): string | null {
  const stored = getToken();
  return stored ?? memoryToken;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  /** The login request itself is sent without a token and does not trigger the 401 handler. */
  auth?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = auth ? currentToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }
  const errorBody = (data ?? {}) as { code?: string; message?: string };

  if (!res.ok) {
    if (res.status === 401 && auth) {
      clearToken();
      for (const listener of unauthorizedListeners) listener();
    }
    throw new ApiError(res.status, errorBody.code ?? 'HTTP_ERROR', errorBody.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

/** Signs in with the admin password and keeps the returned token for this tab. */
export async function login(password: string): Promise<void> {
  const body = await request<{ token: string }>('/api/admin/login', {
    method: 'POST',
    body: { password },
    auth: false,
  });
  setToken(body.token);
  memoryToken = body.token;
}

export function get<T>(path: string): Promise<T> {
  return request<T>(path);
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: body ?? {} });
}

export function del<T>(path: string): Promise<T> {
  return request<T>(path, { method: 'DELETE' });
}

/** Fetches a binary response (e.g. recording audio) with the bearer token, for use in an object URL. */
export async function getBlob(path: string): Promise<Blob> {
  const token = currentToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { headers });
  if (!res.ok) {
    if (res.status === 401) {
      clearToken();
      for (const listener of unauthorizedListeners) listener();
    }
    throw new ApiError(res.status, 'HTTP_ERROR', `Request failed (${res.status})`);
  }
  return res.blob();
}
