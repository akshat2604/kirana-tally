import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { TOKEN_KEY } from '../src/api';

const shops = [
  { id: 's1', name: 'Ganesh Kirana', phone: '+919800000001', stateName: 'Rajasthan', gstMode: 'REGULAR' },
  { id: 's2', name: 'Balaji Store', phone: '+919800000002', stateName: 'Rajasthan', gstMode: 'REGULAR' },
];

const members = [{ phone: '+919811111111', name: 'Ramesh', role: 'PRIMARY_COUNTER' }];

const codes = [
  {
    phone: '+919811111111',
    code: '482913',
    expiresAt: '2026-12-02T10:10:00.000Z',
    shops: ['Ganesh Kirana'],
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Routes fetch calls by method and path. Unknown calls fail the test. */
function stubApi(overrides: Record<string, (init?: RequestInit) => Response> = {}) {
  const handlers: Record<string, (init?: RequestInit) => Response> = {
    'GET /api/admin/shops': () => jsonResponse(shops),
    'GET /api/admin/shops/s1/members': () => jsonResponse(members),
    'GET /api/admin/login-codes': () => jsonResponse(codes),
    ...overrides,
  };
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = handlers[key];
    if (handler) return handler(init);
    throw new Error(`unexpected ${key}`);
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

function openLogins() {
  window.location.hash = '#/logins';
  render(<App />);
}

describe('Logins page', () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem(TOKEN_KEY, 'tok');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the login codes with phone, code and shops', async () => {
    stubApi();
    openLogins();

    const table = await screen.findByRole('table', { name: 'Login codes' });
    const row = within(table).getByText('482913').closest('tr') as HTMLElement;
    expect(within(row).getByText('+919811111111')).toBeTruthy();
    expect(within(row).getByText('Ganesh Kirana')).toBeTruthy();
  });

  it('members of the picked shop show phone, name and role, and Remove calls the delete route', async () => {
    const spy = stubApi({
      'DELETE /api/admin/shops/s1/members/%2B919811111111': () => jsonResponse({ removed: true }),
    });
    openLogins();

    const table = await screen.findByRole('table', { name: 'Members' });
    const row = within(table).getByText('+919811111111').closest('tr') as HTMLElement;
    expect(within(row).getByText('Ramesh')).toBeTruthy();
    expect(within(row).getByText('PRIMARY_COUNTER')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(spy.mock.calls.some(([url, init]) => url.includes('/members/') && init?.method === 'DELETE')).toBe(true);
    });
  });

  it('Add member posts the phone and role for the picked shop', async () => {
    const spy = stubApi({
      'POST /api/admin/shops/s1/members': () => jsonResponse({ userId: 'u1', shopId: 's1', role: 'READ_ONLY_STAFF' }),
    });
    openLogins();

    await screen.findByRole('table', { name: 'Members' });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9822222222' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'READ_ONLY_STAFF' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));

    await waitFor(() => {
      const post = spy.mock.calls.find(([url, init]) => url === '/api/admin/shops/s1/members' && init?.method === 'POST');
      expect(post).toBeTruthy();
      expect(JSON.parse(String(post![1]!.body))).toEqual({ phone: '9822222222', role: 'READ_ONLY_STAFF' });
    });
  });

  it('login codes refresh every 5 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spy = stubApi();
    openLogins();
    await screen.findByRole('table', { name: 'Login codes' });

    const countCodeCalls = () => spy.mock.calls.filter(([url]) => url === '/api/admin/login-codes').length;
    const before = countCodeCalls();
    await vi.advanceTimersByTimeAsync(5000);
    await waitFor(() => expect(countCodeCalls()).toBeGreaterThan(before));
  });
});
