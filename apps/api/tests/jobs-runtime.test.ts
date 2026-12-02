import { describe, expect, it, vi } from 'vitest';
import { MemoryRepository } from '../src/db/index.js';
import { JobRuntime } from '../src/platform/jobs/index.js';
import { dueSchedules } from '../src/platform/jobs/schedules.js';
import type { JobRecord } from '../src/types.js';

const BACKOFF = [30_000, 120_000, 600_000, 3_600_000];

function setup(mode: 'worker' | 'inline' = 'worker', start = '2099-01-04T19:00:00.000Z', extra: object = {}) {
  const repo = new MemoryRepository();
  const clock = { t: new Date(start) };
  const dead: JobRecord[] = [];
  const make = (workerId = 'w1') =>
    new JobRuntime({
      repo, mode, workerId, pollMs: 2000, batchSize: 5, leaseMs: 300_000, maxAttempts: 5,
      backoffMs: BACKOFF, shutdownWaitMs: 20, now: () => clock.t, onDead: (j) => dead.push(j), ...extra,
    });
  const advance = (ms: number) => { clock.t = new Date(clock.t.getTime() + ms); };
  return { repo, clock, dead, make, advance };
}
const enqueue = (repo: MemoryRepository, clock: { t: Date }, kind = 'k') =>
  repo.enqueueJob({ kind, payload: {}, runAfter: clock.t.toISOString() });

describe('JobRuntime', () => {
  it('retries with backoff then finishes DONE', async () => {
    const { repo, clock, make, advance } = setup();
    const rt = make();
    let calls = 0;
    rt.register('k', async () => { if (++calls <= 2) throw new Error('boom'); });
    const job = await enqueue(repo, clock);
    expect(await rt.tick()).toBe(1);
    let j = (await repo.getJob(job.id))!;
    expect(j.status).toBe('QUEUED');
    expect(j.runAfter).toBe(new Date(clock.t.getTime() + 30_000).toISOString());
    expect(await rt.tick()).toBe(0);
    advance(30_000);
    await rt.tick();
    j = (await repo.getJob(job.id))!;
    expect(j.runAfter).toBe(new Date(clock.t.getTime() + 120_000).toISOString());
    advance(120_000);
    await rt.tick();
    expect((await repo.getJob(job.id))!.status).toBe('DONE');
    expect(calls).toBe(3);
  });

  it('goes DEAD after 5 attempts and calls onDead', async () => {
    const { repo, clock, dead, make, advance } = setup();
    const rt = make();
    rt.register('k', async () => { throw new Error('always'); });
    const job = await enqueue(repo, clock);
    for (let i = 0; i < 5; i++) { await rt.tick(); advance(3_600_000); }
    const j = (await repo.getJob(job.id))!;
    expect(j.status).toBe('DEAD');
    expect(j.attempts).toBe(5);
    expect(dead.filter((d) => d.kind === 'k')).toHaveLength(1);
  });

  it('unknown kind is DEAD with NO_HANDLER', async () => {
    const { repo, clock, dead, make } = setup();
    const job = await enqueue(repo, clock, 'nope');
    await make().tick();
    const j = (await repo.getJob(job.id))!;
    expect(j.status).toBe('DEAD');
    expect(j.lastError).toBe('NO_HANDLER');
    expect(dead).toHaveLength(1);
  });

  it('inline afterCommit runs now and swallows errors', async () => {
    const { repo, clock, make } = setup('inline');
    const rt = make();
    const ran: string[] = [];
    rt.register('ok', async () => { ran.push('ok'); });
    rt.register('bad', async () => { throw new Error('x'); });
    const a = await enqueue(repo, clock, 'ok');
    const b = await enqueue(repo, clock, 'bad');
    await expect(rt.afterCommit([a, b])).resolves.toBeUndefined();
    expect(ran).toEqual(['ok']);
    expect((await repo.getJob(a.id))!.status).toBe('DONE');
    const jb = (await repo.getJob(b.id))!;
    expect(jb.status).toBe('QUEUED');
    expect(jb.runAfter).toBe(new Date(clock.t.getTime() + 30_000).toISOString());
  });

  it('dueSchedules finds 02:00 IST between 01:59 and 02:01', () => {
    const due = dueSchedules(new Date('2026-12-01T20:31:00.000Z'), new Date('2026-12-01T20:29:00.000Z'));
    expect(due).toEqual([{ kind: 'price.benchmarks', dedupeKey: 'price.benchmarks:2026-12-02' }]);
    expect(dueSchedules(new Date('2026-12-01T20:32:00.000Z'), new Date('2026-12-01T20:31:00.000Z'))).toEqual([]);
  });

  it('two runtimes ticking together enqueue a schedule once', async () => {
    // 2099-01-04T20:31Z = 02:01 IST on 2099-01-05
    const { repo, make } = setup('worker', '2099-01-04T20:31:00.000Z');
    const a = make('a'), b = make('b');
    let runs = 0;
    for (const rt of [a, b]) rt.register('price.benchmarks', async () => { runs++; });
    await Promise.all([a.tick(), b.tick()]);
    await a.tick(); await b.tick();
    expect(runs).toBe(1);
  });

  it('stop() gives up after shutdownWaitMs and leaves the job RUNNING', async () => {
    const { repo, clock, make } = setup();
    const rt = make();
    rt.register('k', () => new Promise<void>(() => {}));
    const job = await enqueue(repo, clock);
    rt.start();
    await vi.waitFor(async () => expect((await repo.getJob(job.id))!.status).toBe('RUNNING'));
    const t0 = Date.now();
    await rt.stop();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect((await repo.getJob(job.id))!.status).toBe('RUNNING');
  });
});
