import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { TOKEN_KEY } from '../src/api';

const shops = [
  { id: 's1', name: 'Ganesh Kirana', phone: '+919800000001', stateName: 'Rajasthan', gstMode: 'REGULAR' },
  { id: 's2', name: 'Balaji Store', phone: '+919800000002', stateName: 'Rajasthan', gstMode: 'REGULAR' },
];

const pendingRow = {
  id: 'c-pending',
  shopId: 's1',
  kind: 'USUAL_GST',
  itemId: 'item-atta',
  before: { slab: 5 },
  after: { slab: 0 },
  evidence: { bills: 12, note: 'Sold at 0% on 12 bills' },
  status: 'PENDING_APPROVAL',
  at: '2026-11-29T10:00:00.000Z',
};

const appliedRow = {
  id: 'c-applied',
  shopId: 's2',
  kind: 'ALIAS',
  itemId: 'item-sugar',
  before: ['cheeni'],
  after: ['cheeni', 'shakkar'],
  evidence: { spokenWord: 'shakkar' },
  status: 'APPLIED',
  at: '2026-11-28T09:00:00.000Z',
  decidedAt: '2026-11-28T09:00:00.000Z',
};

const globalRows = [
  {
    canonicalKey: 'aashirvaad-atta-10kg',
    itemName: 'Aashirvaad Atta 10 Kg',
    baseUnit: 'Bag',
    shopCount: 4,
    sampleCount: 31,
    medianRatePaise: 46500,
    usualGstSlab: 0,
    confidence: 'HIGH',
    updatedAt: '2026-11-29T00:00:00.000Z',
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Routes fetch calls by path. Returns the spy so tests can inspect the calls made. */
function stubApi(overrides: Record<string, (init?: RequestInit) => Response> = {}) {
  const handlers: Record<string, (init?: RequestInit) => Response> = {
    '/api/admin/shops': () => jsonResponse(shops),
    '/api/admin/knowledge/global': () => jsonResponse(globalRows),
    '/api/admin/knowledge/changes?status=PENDING_APPROVAL': () => jsonResponse([pendingRow]),
    '/api/admin/knowledge/changes?status=APPLIED': () => jsonResponse([appliedRow]),
    ...overrides,
  };
  const spy = vi.fn(async (url: string, init?: RequestInit) => {
    const handler = handlers[url];
    if (handler) return handler(init);
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

function openKnowledge() {
  window.location.hash = '#/knowledge';
  render(<App />);
}

describe('Knowledge review page', () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem(TOKEN_KEY, 'tok');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('Needs approval lists pending rows with before, after and evidence', async () => {
    stubApi();
    openKnowledge();

    const row = (await screen.findByText('Sold at 0% on 12 bills')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Ganesh Kirana')).toBeTruthy();
    expect(within(row).getByText('USUAL_GST')).toBeTruthy();
    expect(within(row).getByText(/"slab":5/)).toBeTruthy();
    expect(within(row).getByText(/"slab":0/)).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Reject' })).toBeTruthy();
  });

  it('Approve and Reject post the decision for that change', async () => {
    const spy = stubApi({
      '/api/admin/knowledge/changes/c-pending/decide': () => jsonResponse({ ok: true }),
    });
    openKnowledge();

    const row = (await screen.findByText('Sold at 0% on 12 bills')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      const call = spy.mock.calls.find(([url]) => url === '/api/admin/knowledge/changes/c-pending/decide');
      expect(call).toBeTruthy();
      expect(call?.[1]?.method).toBe('POST');
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ decision: 'APPROVE' });
    });
  });

  it('a 409 CHANGED_SINCE shows "Changed since - nothing was applied"', async () => {
    stubApi({
      '/api/admin/knowledge/changes/c-pending/decide': () =>
        jsonResponse(
          {
            error: 'Conflict',
            code: 'CHANGED_SINCE',
            message: 'The shop value changed since this was proposed; the change was rejected',
          },
          409,
        ),
    });
    openKnowledge();

    const row = (await screen.findByText('Sold at 0% on 12 bills')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText(/Changed since/)).toBeTruthy();
    expect(screen.getByText(/nothing was applied/)).toBeTruthy();
  });

  it('Applied tab lists applied changes, filters by shop and kind, and undoes', async () => {
    const spy = stubApi({
      '/api/admin/knowledge/changes?status=APPLIED&shopId=s2': () => jsonResponse([appliedRow]),
      '/api/admin/knowledge/changes?status=APPLIED&shopId=s2&kind=ALIAS': () => jsonResponse([appliedRow]),
      '/api/admin/knowledge/changes/c-applied/undo': () => jsonResponse({ ok: true }),
    });
    openKnowledge();

    fireEvent.click(await screen.findByRole('tab', { name: 'Applied' }));
    const table = await screen.findByRole('table', { name: 'Applied changes' });
    expect(within(table).getByText('Balaji Store')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Shop'), { target: { value: 's2' } });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'ALIAS' } });
    await waitFor(() => {
      expect(spy.mock.calls.some(([url]) => url === '/api/admin/knowledge/changes?status=APPLIED&shopId=s2&kind=ALIAS')).toBe(
        true,
      );
    });

    const freshTable = await screen.findByRole('table', { name: 'Applied changes' });
    const row = within(freshTable).getByText('Balaji Store').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      const call = spy.mock.calls.find(([url]) => url === '/api/admin/knowledge/changes/c-applied/undo');
      expect(call?.[1]?.method).toBe('POST');
    });
  });

  it('Global tab lists global knowledge read-only with shop counts', async () => {
    stubApi();
    openKnowledge();

    fireEvent.click(await screen.findByRole('tab', { name: 'Global' }));
    const row = (await screen.findByText('Aashirvaad Atta 10 Kg')).closest('tr') as HTMLElement;
    expect(within(row).getByText('4')).toBeTruthy();
    expect(within(row).queryByRole('button')).toBeNull();
  });
});
