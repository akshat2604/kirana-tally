import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_SYNC_INTERVAL_MS, singleFlight, startAutoSync } from '../src/services/autoSync';

describe('startAutoSync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(initial = 'active') {
    const sync = vi.fn(async () => {});
    let state = initial;
    let listener: (s: string) => void = () => {};
    const remove = vi.fn();
    const stop = startAutoSync({
      sync,
      currentState: () => state,
      onStateChange: (l) => {
        listener = l;
        return { remove };
      },
    });
    const change = (s: string) => {
      state = s;
      listener(s);
    };
    return { sync, stop, change, remove };
  }

  it('syncs when started, then every interval while the app is in use', async () => {
    const { sync } = setup();
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS * 2);
    expect(sync).toHaveBeenCalledTimes(3);
  });

  it('does not sync while in the background, and syncs on return', async () => {
    const { sync, change } = setup();
    change('background');
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS * 3);
    expect(sync).toHaveBeenCalledTimes(1);
    change('active');
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('stops cleanly', async () => {
    const { sync, stop, remove } = setup();
    stop();
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS * 2);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalled();
  });

  it('a failing sync does not stop later ones', async () => {
    const sync = vi.fn(async () => {
      throw new Error('offline');
    });
    startAutoSync({ sync, currentState: () => 'active', onStateChange: () => ({ remove() {} }) });
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

describe('singleFlight', () => {
  it('never runs two at once; calls made meanwhile cause one more run afterwards', async () => {
    let running = 0;
    let maxRunning = 0;
    let runs = 0;
    const releases: Array<() => void> = [];
    const run = singleFlight(async () => {
      runs += 1;
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise<void>((r) => releases.push(r));
      running -= 1;
    });
    const all = [run(), run(), run()];
    expect(runs).toBe(1);
    releases.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toBe(2);
    releases.shift()!();
    await Promise.all(all);
    expect([runs, maxRunning]).toEqual([2, 1]);
  });

  it('runs again after a failure', async () => {
    let runs = 0;
    const run = singleFlight(async () => {
      runs += 1;
      if (runs === 1) throw new Error('x');
    });
    await expect(run()).rejects.toThrow('x');
    await run();
    expect(runs).toBe(2);
  });
});
