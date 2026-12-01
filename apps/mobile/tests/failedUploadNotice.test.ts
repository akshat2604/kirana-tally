import { describe, expect, it, vi } from 'vitest';
import type { AppPersistedSnapshot, PendingAiInput } from '../src/types';
import { KiranApiClient } from '../src/services/api';
import {
  dismissFailedNoticeSnapshot,
  failedNoticeTitleKey,
  visibleFailedNotices,
} from '../src/store/actions/failedNotices';

const failed = (id: string, kind: PendingAiInput['kind']): PendingAiInput => ({
  id,
  shopId: 's',
  kind,
  createdAt: '2026-12-01T00:00:00Z',
  attempts: 3,
});

describe('failed upload notices', () => {
  it('names a photo a photo and a recording a recording', () => {
    expect(failedNoticeTitleKey(failed('a', 'IMAGE'))).toBe('aiInputFailedPhoto');
    expect(failedNoticeTitleKey(failed('b', 'VOICE'))).toBe('aiInputFailed');
  });

  it('hides a dismissed notice but keeps the input, so its photo card stays', () => {
    const snapshot = { failedAiInputs: [failed('a', 'IMAGE'), failed('b', 'VOICE')] } as AppPersistedSnapshot;
    const next = dismissFailedNoticeSnapshot(snapshot, 'a');
    expect(next.failedAiInputs).toHaveLength(2);
    expect(visibleFailedNotices(next.failedAiInputs!).map((f) => f.id)).toEqual(['b']);
  });
});

describe('failed notice cap', () => {
  it('shows at most 5 strips, newest first', () => {
    const list = Array.from({ length: 8 }, (_, i) => failed(`f${i}`, 'VOICE'));
    expect(visibleFailedNotices(list).map((f) => f.id)).toEqual(['f7', 'f6', 'f5', 'f4', 'f3']);
  });
});

describe('photo upload timeout', () => {
  it('waits longer than 12 seconds for a photo (a large upload on a slow network)', async () => {
    vi.useFakeTimers();
    const slowFetch = ((_url: string, init: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('Aborted')));
        setTimeout(() => resolve({ ok: true, status: 200, text: async () => '{}' }), 40_000);
      })) as unknown as typeof fetch;
    const client = new KiranApiClient({ baseUrl: 'http://x', fetchImpl: slowFetch });
    const done = client.parseImage('s', { imageBase64: 'abc' }).then(
      () => 'ok',
      (e: Error) => e.message,
    );
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await done).toBe('ok');
    vi.useRealTimers();
  });
});
