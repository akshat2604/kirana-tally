import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { App } from '../src/App';
import { TOKEN_KEY } from '../src/api';
import { formatInr } from '../src/format';

const overview = {
  days: 7,
  shops: [
    {
      shopId: 's1',
      name: 'Ganesh Kirana',
      billsToday: 3,
      bills7d: 12,
      recordings7d: 9,
      lineAccuracy: 0.8,
      aiCostInr: 123.456,
      costPerApprovedBillInr: null,
      spendWithoutBillInr: 0,
      pendingApprovals: 2,
    },
    {
      shopId: 's2',
      name: 'Balaji Store',
      billsToday: 0,
      bills7d: 4,
      recordings7d: 1,
      lineAccuracy: null,
      aiCostInr: 1234.5,
      costPerApprovedBillInr: 17.25,
      spendWithoutBillInr: 5,
      pendingApprovals: 0,
    },
  ],
  totals: {
    billsToday: 3,
    bills7d: 16,
    recordings7d: 10,
    lineAccuracy: 0.8,
    aiCostInr: 1357.956,
    costPerApprovedBillInr: 17.25,
    spendWithoutBillInr: 5,
    pendingApprovals: 2,
  },
  daily: [
    { date: '2026-11-29', lineAccuracy: null, aiCostInr: 0 },
    { date: '2026-11-30', lineAccuracy: 0.8, aiCostInr: 1357.96 },
  ],
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('Overview page', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.location.hash = '#/overview';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders one row per shop with rupee values to two decimals', async () => {
    sessionStorage.setItem(TOKEN_KEY, 'tok');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/admin/overview')) return jsonResponse(overview);
        throw new Error(`unexpected ${url}`);
      }),
    );

    render(<App />);

    const table = await screen.findByRole('table', { name: 'Shops' });
    const body = within(table).getAllByRole('row').slice(1);
    // One row per shop (the totals row is the last row of the table body).
    const shopRows = body.filter((row) => within(row).queryByText(/Kirana|Store/));
    expect(shopRows).toHaveLength(2);
    expect(within(shopRows[0]).getByText('Ganesh Kirana')).toBeTruthy();
    expect(within(shopRows[0]).getByText('₹123.46')).toBeTruthy();
    expect(within(shopRows[1]).getByText('₹1,234.50')).toBeTruthy();
    expect(within(shopRows[1]).getByText('₹17.25')).toBeTruthy();
    expect(screen.getByText('Estimated: Gemini prices not yet confirmed')).toBeTruthy();
  });

  it('shows the Login form when there is no token', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(<App />);
    expect(screen.getByLabelText('Admin password')).toBeTruthy();
  });
});

describe('formatInr', () => {
  it('formats to two decimals with Indian digit grouping', () => {
    expect(formatInr(0)).toBe('₹0.00');
    expect(formatInr(1234.5)).toBe('₹1,234.50');
    expect(formatInr(123.456)).toBe('₹123.46');
    expect(formatInr(null)).toBe('—');
  });
});
