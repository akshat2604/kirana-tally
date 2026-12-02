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
    expect(await repo.hasJobWithDedupe('price.benchmarks', 'price.benchmarks:2099-01-05')).toBe(true);
    const rows = (await repo.jobStats('2000-01-01T00:00:00.000Z')).filter((r) => r.kind === 'price.benchmarks');
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(1);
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

  it('inline afterCommit leaves unrelated queued jobs alone', async () => {
    const { repo, clock, make } = setup('inline');
    const rt = make();
    const ran: string[] = [];
    rt.register('mine', async () => { ran.push('mine'); });
    rt.register('other', async () => { ran.push('other'); });
    const other = await repo.enqueueJob({ kind: 'other', shopId: 's2', payload: {}, runAfter: clock.t.toISOString() });
    const unknown = await enqueue(repo, clock, 'unregistered');
    const mine = await enqueue(repo, clock, 'mine');
    await rt.afterCommit([mine]);
    expect(ran).toEqual(['mine']);
    expect((await repo.getJob(other.id))!.status).toBe('QUEUED');
    expect((await repo.getJob(unknown.id))!.status).toBe('QUEUED');
  });

  it('a DONE schedule job blocks re-enqueue; a per-bill job with dedupe "global" does not', async () => {
    const { repo, make } = setup('worker', '2099-01-04T20:31:00.000Z');
    const rt = make();
    let runs = 0;
    rt.register('price.benchmarks', async () => { runs++; });
    await repo.enqueueJob({ kind: 'price.benchmarks', payload: {}, dedupeKey: 'global', runAfter: '2099-01-04T20:31:00.000Z' });
    await rt.tick();
    expect(runs).toBe(2); // the per-bill one plus the schedule
    const rt2 = make('w2');
    rt2.register('price.benchmarks', async () => { runs++; });
    await rt2.tick();
    expect(runs).toBe(2); // today's schedule is DONE: not enqueued again
  });

  it('a failed schedule enqueue is retried on the next tick', async () => {
    const { repo, make, advance } = setup('worker', '2099-01-04T20:31:00.000Z');
    const rt = make();
    let runs = 0;
    rt.register('price.benchmarks', async () => { runs++; });
    const real = repo.enqueueJob.bind(repo);
    let fail = true;
    repo.enqueueJob = async (input) => { if (fail && input.kind === 'price.benchmarks') throw new Error('db down'); return real(input); };
    await rt.tick();
    expect(runs).toBe(0);
    fail = false;
    advance(1000);
    await rt.tick();
    expect(runs).toBe(1);
  });

  it('first tick at 14:00 IST enqueues today\'s 02:00 and 03:00 jobs once', async () => {
    const { repo, make, advance } = setup('worker', '2099-01-05T08:30:00.000Z');
    const rt = make();
    const ran: string[] = [];
    rt.register('price.benchmarks', async () => { ran.push('p'); });
    rt.register('prune.daily', async () => { ran.push('d'); });
    await rt.tick();
    advance(2000);
    await rt.tick();
    await make('w2').tick();
    expect(ran.sort()).toEqual(['d', 'p']);
  });

  it('a tick across IST midnight enqueues the next day\'s schedules', async () => {
    const { repo, make, advance } = setup('worker', '2099-01-04T18:00:00.000Z'); // 23:30 IST on the 4th
    const rt = make();
    const ran: string[] = [];
    rt.register('price.benchmarks', async () => { ran.push('p'); });
    rt.register('prune.daily', async () => { ran.push('d'); });
    await rt.tick(); // 2099-01-04 02:00/03:00 already passed: caught up
    expect(ran.sort()).toEqual(['d', 'p']);
    advance(3 * 3_600_000 + 1_800_000); // 03:00 IST on the 5th
    await rt.tick();
    expect(ran.sort()).toEqual(['d', 'd', 'p', 'p']);
    expect(await repo.hasJobWithDedupe('prune.daily', 'prune.daily:2099-01-05')).toBe(true);
  });

  it('after the shutdown wait a late handler does not complete the job', async () => {
    const { repo, clock, make } = setup();
    const rt = make();
    let release!: () => void;
    rt.register('k', () => new Promise<void>((r) => { release = r; }));
    const job = await enqueue(repo, clock);
    rt.start();
    await vi.waitFor(async () => expect((await repo.getJob(job.id))!.status).toBe('RUNNING'));
    await rt.stop();
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect((await repo.getJob(job.id))!.status).toBe('RUNNING');
  });

  it('a reclaimed job past maxAttempts goes DEAD with ATTEMPTS_EXHAUSTED and is not run', async () => {
    const { repo, clock, dead, make, advance } = setup();
    const rt = make();
    let ran = 0;
    rt.register('k', async () => { ran++; });
    const job = await repo.enqueueJob({ kind: 'k', payload: {}, runAfter: clock.t.toISOString(), maxAttempts: 2 });
    // two crashed workers: claimed twice, lease expired each time
    await repo.claimJobs({ workerId: 'x', now: clock.t.toISOString(), limit: 1, leaseMs: 1000, ids: [job.id] });
    advance(2000);
    await repo.claimJobs({ workerId: 'x', now: clock.t.toISOString(), limit: 1, leaseMs: 1000, ids: [job.id] });
    advance(2000);
    await rt.tick();
    const j = (await repo.getJob(job.id))!;
    expect(j.status).toBe('DEAD');
    expect(j.lastError).toBe('ATTEMPTS_EXHAUSTED');
    expect(ran).toBe(0);
    expect(dead.filter((d) => d.kind === 'k')).toHaveLength(1);
  });

  it('a handler that outlives the lease is failed with HANDLER_TIMEOUT and backs off', async () => {
    const { repo, clock, make } = setup('worker', '2099-01-04T19:00:00.000Z', { leaseMs: 100 });
    const rt = make();
    rt.register('k', () => new Promise<void>(() => {}));
    const job = await enqueue(repo, clock);
    await rt.tick();
    const j = (await repo.getJob(job.id))!;
    expect(j.status).toBe('QUEUED');
    expect(j.lastError).toBe('HANDLER_TIMEOUT');
    expect(j.runAfter).toBe(new Date(clock.t.getTime() + 30_000).toISOString());
  });
});
