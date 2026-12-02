import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { TOKEN_KEY } from '../src/api';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Jobs page', () => {
  beforeEach(() => {
    sessionStorage.setItem(TOKEN_KEY, 't');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('shows counts and dead jobs, and retries one', async () => {
    let retried = false;
    const spy = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/admin/jobs/j1/retry' && init?.method === 'POST') {
        retried = true;
        return json({ retried: true });
      }
      if (url === '/api/admin/jobs?hours=24') {
        return json({
          stats: [{ kind: 'tally.push', status: 'DONE', count: 7 }],
          dead: retried ? [] : [{ id: 'j1', kind: 'tally.push', shopId: 's1', attempts: 5, lastError: 'boom', finishedAt: null }],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', spy);
    window.location.hash = '#/jobs';
    render(<App />);
    expect(await screen.findByText('boom')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('No dead jobs.')).toBeTruthy());
  });

  it('shows a note when the job was already retried', async () => {
    const spy = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json({ retried: false });
      return json({ stats: [], dead: [{ id: 'j2', kind: 'k', shopId: null, attempts: 5, lastError: 'e', finishedAt: null }] });
    });
    vi.stubGlobal('fetch', spy);
    window.location.hash = '#/jobs';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Already retried.')).toBeTruthy();
  });
});
