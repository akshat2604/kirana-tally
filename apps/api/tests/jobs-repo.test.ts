import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryRepository, PostgresRepository, startPgliteServer } from '../src/db/index.js';
import type { KiranRepository } from '../src/db/repository.js';
import type { PgliteServer } from '../src/db/pgliteServer.js';

const T0 = '2026-12-02T10:00:00.000Z';
const at = (offsetMs: number) => new Date(Date.parse(T0) + offsetMs).toISOString();

interface Harness {
  repo: KiranRepository;
  close(): Promise<void>;
}

const makers: Array<[string, () => Promise<Harness>]> = [
  ['memory', async () => ({ repo: new MemoryRepository(), close: async () => {} })],
  [
    'postgres (PGlite)',
    async () => {
      const server: PgliteServer = await startPgliteServer(mkdtempSync(join(tmpdir(), 'jobs-repo-')));
      const repo = new PostgresRepository(server.url, () => server.close());
      await repo.migrate();
      return { repo, close: () => repo.close() };
    },
  ],
];

describe.each(makers)('jobs repository: %s', (_name, make) => {
  let h: Harness;
  let repo: KiranRepository;
  let n = 0;
  const kind = () => `k${++n}`;

  beforeAll(async () => {
    h = await make();
    repo = h.repo;
  }, 60_000);
  afterAll(async () => {
    await h?.close();
  });

  it('enqueue and get round trip', async () => {
    const k = kind();
    const job = await repo.enqueueJob({ kind: k, shopId: 's1', payload: { a: 1 }, runAfter: T0 });
    expect(job).toMatchObject({
      kind: k, shopId: 's1', payload: { a: 1 }, status: 'QUEUED', attempts: 0,
      maxAttempts: 5, runAfter: T0, lockedUntil: null, lockedBy: null, lastError: null, finishedAt: null, dedupeKey: null,
    });
    expect(await repo.getJob(job.id)).toEqual(job);
    expect(await repo.getJob('nope')).toBeNull();
  });

  it('dedupes while QUEUED, queues a new row once the first is RUNNING', async () => {
    const k = kind();
    const a = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: T0 });
    const b = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: T0 });
    expect(b.id).toBe(a.id);
    const claimed = (await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 1000 })).filter((j) => j.kind === k);
    expect(claimed.map((j) => j.id)).toEqual([a.id]);
    const c = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: T0 });
    expect(c.id).not.toBe(a.id);
    const d = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: T0 });
    expect(d.id).toBe(c.id);
    await repo.completeJob(a.id, 'w', T0);
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 1000 });
  });

  it('claims only due jobs, oldest runAfter first, at most limit', async () => {
    const k = kind();
    const late = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(5000) });
    const second = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-1000) });
    const first = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-2000) });
    const got = await repo.claimJobs({ workerId: 'w', now: T0, limit: 2, leaseMs: 1000 });
    expect(got.map((j) => j.id)).toEqual([first.id, second.id]);
    expect(got[0]).toMatchObject({ status: 'RUNNING', attempts: 1, lockedBy: 'w', lockedUntil: at(1000) });
    expect((await repo.getJob(late.id))?.status).toBe('QUEUED');
    await repo.completeJob(first.id, 'w', T0);
    await repo.completeJob(second.id, 'w', T0);
  });

  it('concurrent claims never return the same job', async () => {
    const k = kind();
    for (let i = 0; i < 6; i++) await repo.enqueueJob({ kind: k, payload: { i }, runAfter: at(-100000 + i) });
    const [a, b] = await Promise.all([
      repo.claimJobs({ workerId: 'wa', now: T0, limit: 4, leaseMs: 1000 }),
      repo.claimJobs({ workerId: 'wb', now: T0, limit: 4, leaseMs: 1000 }),
    ]);
    const ids = [...a, ...b].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const j of [...a, ...b]) await repo.completeJob(j.id, j.lockedBy!, T0);
  });

  it('reclaims an expired lease with attempts 2; complete by another worker fails', async () => {
    const k = kind();
    const job = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-500000) });
    const [first] = await repo.claimJobs({ workerId: 'w1', now: T0, limit: 1, leaseMs: 1000 });
    expect(first.id).toBe(job.id);
    expect(await repo.claimJobs({ workerId: 'w2', now: at(500), limit: 1, leaseMs: 1000 })).toEqual([]);
    const [again] = await repo.claimJobs({ workerId: 'w2', now: at(2000), limit: 1, leaseMs: 1000 });
    expect(again).toMatchObject({ id: job.id, attempts: 2, lockedBy: 'w2' });
    expect(await repo.completeJob(job.id, 'w1', at(2000))).toBe(false);
    expect(await repo.completeJob(job.id, 'w2', at(2100))).toBe(true);
    expect(await repo.getJob(job.id)).toMatchObject({ status: 'DONE', finishedAt: at(2100) });
  });

  it('failJob retries with retryAt or goes DEAD; retryJob resets', async () => {
    const k = kind();
    const job = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-400000) });
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1, leaseMs: 1000 });
    expect(await repo.failJob(job.id, 'other', { now: T0, error: 'x', retryAt: null })).toBeNull();
    const retried = await repo.failJob(job.id, 'w', { now: T0, error: 'boom', retryAt: at(60000) });
    expect(retried).toMatchObject({ status: 'QUEUED', runAfter: at(60000), lastError: 'boom', lockedBy: null, lockedUntil: null });
    const again = (await repo.claimJobs({ workerId: 'w', now: at(60000), limit: 1000, leaseMs: 1000 })).find((j) => j.id === job.id)!;
    expect(again.attempts).toBe(2);
    const dead = await repo.failJob(job.id, 'w', { now: at(60001), error: 'final', retryAt: null });
    expect(dead).toMatchObject({ status: 'DEAD', lastError: 'final', finishedAt: at(60001) });
    expect((await repo.listDeadJobs(100)).map((j) => j.id)).toContain(job.id);
    expect(await repo.retryJob(job.id, at(70000))).toBe(true);
    expect(await repo.getJob(job.id)).toMatchObject({ status: 'QUEUED', attempts: 0, runAfter: at(70000), finishedAt: null });
    expect(await repo.retryJob(job.id, at(70000))).toBe(false);
  });

  it('pruneJobs deletes only DONE older than the cut-off; jobStats counts', async () => {
    const k = kind();
    const old = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-300000) });
    const keep = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-299000) });
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 1000 });
    await repo.completeJob(old.id, 'w', at(-100000));
    await repo.completeJob(keep.id, 'w', at(100000));
    const stats = await repo.jobStats(at(-200000));
    expect(stats.find((s) => s.kind === k && s.status === 'DONE')?.count).toBe(2);
    // Other statuses are never pruned, however old.
    const queued = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(10_000_000) });
    const running = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-298000) });
    const dead = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-297000) });
    await repo.claimJobs({ workerId: 'wp', now: T0, limit: 1000, leaseMs: 100000000 });
    await repo.failJob(dead.id, 'wp', { now: at(-100000), error: 'x', retryAt: null });
    expect(await repo.pruneJobs(at(0))).toBeGreaterThanOrEqual(1);
    for (const j of [queued, running, dead]) expect(await repo.getJob(j.id)).not.toBeNull();
    expect(await repo.getJob(old.id)).toBeNull();
    expect(await repo.getJob(keep.id)).not.toBeNull();
  });

  it('re-queueing next to a QUEUED twin marks the job DONE (superseded)', async () => {
    const k = kind();
    const a = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: at(-900000) });
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 100000 });
    const b = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'x', runAfter: at(50000000) });
    expect(b.id).not.toBe(a.id);
    const out = await repo.failJob(a.id, 'w', { now: T0, error: 'e', retryAt: at(60000) });
    expect(out).toMatchObject({ id: a.id, status: 'DONE', finishedAt: T0 });
    expect((await repo.getJob(b.id))?.status).toBe('QUEUED');
    // retryJob: a DEAD job next to a queued twin is superseded too.
    const c = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'y', runAfter: at(-900000) });
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 100000 });
    await repo.failJob(c.id, 'w', { now: T0, error: 'e', retryAt: null });
    await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'y', runAfter: at(50000000) });
    expect(await repo.retryJob(c.id, T0)).toBe(true);
    expect((await repo.getJob(c.id))?.status).toBe('DONE');
  });

  it('failJob stores only the first line of the error, at most 200 chars', async () => {
    const k = kind();
    const job = await repo.enqueueJob({ kind: k, payload: {}, runAfter: at(-900000) });
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 100000 });
    const out = await repo.failJob(job.id, 'w', { now: T0, error: `${'a'.repeat(300)}\nat stack line`, retryAt: null });
    expect(out?.lastError).toBe('a'.repeat(200));
    expect((await repo.getJob(job.id))?.lastError).toBe('a'.repeat(200));
  });

  it('enqueue inside a rolled-back shop transaction leaves no row', async () => {
    const k = kind();
    await expect(
      repo.withShopTransaction('s1', async (tx) => {
        await tx.enqueueJob({ kind: k, payload: {}, runAfter: T0 });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    const got = await repo.claimJobs({ workerId: 'w', now: T0, limit: 1000, leaseMs: 1000 });
    expect(got.filter((j) => j.kind === k)).toEqual([]);
    const ok = await repo.withShopTransaction('s1', (tx) => tx.enqueueJob({ kind: k, payload: {}, runAfter: T0 }));
    expect(await repo.getJob(ok.id)).not.toBeNull();
  });

  it('claims only the given ids when ids is passed', async () => {
    const k = kind();
    const a = await repo.enqueueJob({ kind: k, payload: {}, runAfter: T0 });
    const b = await repo.enqueueJob({ kind: k, payload: {}, runAfter: T0 });
    const got = await repo.claimJobs({ workerId: 'w', now: T0, limit: 10, leaseMs: 1000, ids: [a.id] });
    expect(got.map((j) => j.id)).toEqual([a.id]);
    expect((await repo.getJob(b.id))!.status).toBe('QUEUED');
    expect(await repo.claimJobs({ workerId: 'w', now: T0, limit: 10, leaseMs: 1000, ids: [] })).toEqual([]);
  });

  it('hasJobWithDedupe sees every status and is exact on kind and key', async () => {
    const k = kind();
    expect(await repo.hasJobWithDedupe(k, 'd1')).toBe(false);
    const a = await repo.enqueueJob({ kind: k, payload: {}, dedupeKey: 'd1', runAfter: T0 });
    expect(await repo.hasJobWithDedupe(k, 'd1')).toBe(true);
    await repo.claimJobs({ workerId: 'w', now: T0, limit: 10, leaseMs: 1000, ids: [a.id] });
    await repo.completeJob(a.id, 'w', T0);
    expect((await repo.getJob(a.id))!.status).toBe('DONE');
    expect(await repo.hasJobWithDedupe(k, 'd1')).toBe(true);
    expect(await repo.hasJobWithDedupe(k, 'd2')).toBe(false);
    expect(await repo.hasJobWithDedupe(kind(), 'd1')).toBe(false);
  });
});
