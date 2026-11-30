import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { TOKEN_KEY } from '../src/api';

const recording = {
  id: 'rec1',
  shopId: 's1',
  createdAt: '2026-11-30T10:00:00.000Z',
  channel: 'COUNTER_APP',
  transcript: 'Ramesh ko do tel, paanch kilo atta, aur maggi teen',
  audio: { mimeType: 'audio/m4a', bytes: 100 },
  parsedLines: [
    { itemText: 'tel', qty: 2, unit: 'Pcs', unitRate: 100, status: 'MATCHED', matchedItemName: 'Fortune Oil' },
    { itemText: 'atta', qty: 5, unit: 'Kg', unitRate: 40, status: 'MATCHED', matchedItemName: 'Atta' },
    { itemText: 'maggi', qty: 3, unit: 'Pcs', unitRate: 14, status: 'MATCHED', matchedItemName: 'Maggi' },
  ],
  rawModelOutput: { partyText: 'Ramesh', paymentMode: 'CASH', unreadText: ['bhai ji'] },
  label: {
    labeledAt: '2026-11-30T11:00:00.000Z',
    source: 'FINAL_BILL',
    invoiceId: 'inv1',
    invoiceNumber: '26-27/C-0001',
    finalLines: [
      { itemId: 'i1', itemName: 'Fortune Oil', qty: 2, unit: 'Pcs', rate: 100, lineTotal: 200 },
      { itemId: 'i2', itemName: 'Atta', qty: 10, unit: 'Kg', rate: 40, lineTotal: 400 },
      { itemId: 'i9', itemName: 'Salt', qty: 1, unit: 'Pcs', rate: 20, lineTotal: 20 },
    ],
    diffs: [
      { parsedIndex: 0, diff: 'KEPT', finalIndex: 0 },
      { parsedIndex: 1, diff: 'EDITED_QTY', finalIndex: 1 },
      { parsedIndex: 2, diff: 'REMOVED' },
    ],
    addedByOwner: [2],
  },
  lineAccuracy: 0.33,
  review: null,
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function setup(record: unknown = recording, audioStatus = 200) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/admin/recordings/rec1' && (!init || init.method === undefined || init.method === 'GET')) {
      return jsonResponse(record);
    }
    if (url === '/api/admin/recordings/rec1/audio') {
      return audioStatus === 200 ? new Response('audio', { status: 200 }) : new Response('{}', { status: audioStatus });
    }
    if (url === '/api/admin/recordings/rec1/review' && init?.method === 'POST') {
      return jsonResponse({ review: { verdict: 'CORRECT' } });
    }
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Recording detail page', () => {
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem(TOKEN_KEY, 'tok');
    window.location.hash = '#/recordings/rec1';
    createObjectURL = vi.fn(() => 'blob:rec1');
    revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('plays the audio from an authenticated blob fetch, and says so when it is missing', async () => {
    const fetchMock = setup(recording, 404);
    const { container } = render(<App />);

    await screen.findByText('Audio not available');
    expect(container.querySelector('audio')).toBeNull();
    const audioCall = fetchMock.mock.calls.find(([url]) => url === '/api/admin/recordings/rec1/audio');
    expect(new Headers(audioCall?.[1]?.headers).get('Authorization')).toBe('Bearer tok');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('revokes the object URL when the page unmounts', async () => {
    setup();
    const { container, unmount } = render(<App />);

    await waitFor(() => expect(container.querySelector('audio')?.getAttribute('src')).toBe('blob:rec1'));
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:rec1');
  });

  it('shows the audio, transcript, not-understood text and a side-by-side table with differences', async () => {
    setup();
    const { container } = render(<App />);

    await screen.findByText(recording.transcript);
    await waitFor(() => expect(container.querySelector('audio')?.getAttribute('src')).toBe('blob:rec1'));
    expect(screen.getByText(/Not understood/)).toBeTruthy();
    expect(screen.getByText('bhai ji')).toBeTruthy();

    const table = screen.getByRole('table', { name: 'Understood and approved lines' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText('Kept')).toBeTruthy();
    expect(within(rows[1]).getByText('Qty changed')).toBeTruthy();
    expect(within(rows[2]).getByText('Removed')).toBeTruthy();
    expect(within(rows[3]).getByText('Added by owner')).toBeTruthy();
  });

  it('posts a CORRECT verdict when the approved bill is correct', async () => {
    const fetchMock = setup();
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Correct as approved' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(post).toBeDefined();
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ verdict: 'CORRECT' });
    });
  });

  it('posts a DISCARDED verdict after the owner confirms', async () => {
    const fetchMock = setup();
    vi.stubGlobal('confirm', vi.fn(() => true));
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(post).toBeDefined();
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({ verdict: 'DISCARDED' });
    });
  });

  it('does not post when the owner cancels the discard', async () => {
    const fetchMock = setup();
    vi.stubGlobal('confirm', vi.fn(() => false));
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
  });

  it('Skip leaves the recording without saving a review', async () => {
    const fetchMock = setup();
    window.location.hash = '#/recordings/rec1';
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));

    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')).toBeUndefined();
    expect(window.location.hash).toBe('#/recordings');
  });

  it('posts a FIXED verdict with the edited expected lines', async () => {
    const fetchMock = setup();
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }));
    fireEvent.change(screen.getByLabelText('Qty for line 2'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Party'), { target: { value: 'Ramesh Sharma' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save fix' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(post).toBeDefined();
      const body = JSON.parse(String(post?.[1]?.body));
      expect(body.verdict).toBe('FIXED');
      expect(body.expected.party).toBe('Ramesh Sharma');
      expect(body.expected.paymentMode).toBe('CASH');
      expect(body.expected.lines[1]).toEqual({
        item: 'Atta',
        qty: 12,
        unit: 'Kg',
        rate: 40,
        total: 480,
        action: 'ADD',
      });
      expect(body.expected.lines).toHaveLength(3);
    });
  });
});
