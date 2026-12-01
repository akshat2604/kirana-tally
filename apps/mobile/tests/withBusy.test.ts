import { describe, expect, it } from 'vitest';
import { withBusy } from '../src/components/bill/withBusy';

function recorder() {
  const calls: boolean[] = [];
  return { calls, setBusy: (b: boolean) => calls.push(b) };
}

describe('withBusy', () => {
  it('sets busy true, then clears it after the task succeeds', async () => {
    const r = recorder();
    const value = await withBusy(r.setBusy, async () => 42);
    expect(value).toBe(42);
    expect(r.calls).toEqual([true, false]);
  });

  it('clears busy and rethrows when the task rejects', async () => {
    const r = recorder();
    await expect(
      withBusy(r.setBusy, async () => {
        throw new Error('timeout');
      }),
    ).rejects.toThrow('timeout');
    expect(r.calls).toEqual([true, false]);
  });

  it('keeps busy true until the task has finished', async () => {
    const r = recorder();
    let resolve!: () => void;
    const pending = withBusy(r.setBusy, () => new Promise<void>((res) => (resolve = res)));
    expect(r.calls).toEqual([true]);
    resolve();
    await pending;
    expect(r.calls).toEqual([true, false]);
  });
});
