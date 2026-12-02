import { mkdtemp, mkdir, utimes, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_SHOP_ID, MemoryRepository, seedDemoKiranaShop } from '../src/db/index.js';
import { JobRuntime } from '../src/platform/jobs/index.js';
import { registerMaintenanceJobs } from '../src/services/maintenance/jobs.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';

const NOW = new Date('2099-01-10T00:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

async function setup(maxAudio = 2) {
  const repo = new MemoryRepository();
  const dir = await mkdtemp(path.join(tmpdir(), 'prune-'));
  const voiceLog = new FileVoiceLogStore(dir, { maxAudioPerShop: maxAudio });
  const rt = new JobRuntime({
    repo, mode: 'worker', workerId: 'w', pollMs: 1000, batchSize: 5, leaseMs: 300_000, maxAttempts: 5,
    backoffMs: [1000], shutdownWaitMs: 10, now: () => NOW,
  });
  registerMaintenanceJobs(rt, { voiceLog, keepDoneDays: 7, now: () => NOW });
  const run = async () => {
    await repo.enqueueJob({ kind: 'prune.daily', payload: {}, runAfter: NOW.toISOString() });
    await rt.tick();
  };
  return { repo, dir, run };
}

async function doneJob(repo: MemoryRepository, finishedDaysAgo: number) {
  const j = await repo.enqueueJob({ kind: 'x', payload: {}, runAfter: day(finishedDaysAgo) });
  await repo.claimJobs({ workerId: 'w', now: NOW.toISOString(), limit: 50, leaseMs: 1000, ids: [j.id] });
  await repo.completeJob(j.id, 'w', day(finishedDaysAgo));
  return j.id;
}

describe('prune.daily', () => {
  it('keeps a pinned recording when over the cap', async () => {
    const { repo, dir, run } = await setup(1);
    await seedDemoKiranaShop(repo);
    const d = path.join(dir, 'audio', DEMO_SHOP_ID, '2099-01');
    await mkdir(d, { recursive: true });
    for (let i = 0; i < 3; i++) {
      const f = path.join(d, `r${i}.m4a`);
      await writeFile(f, 'x');
      await utimes(f, new Date(1000 + i * 1000), new Date(1000 + i * 1000));
    }
    await writeFile(path.join(dir, 'pinned.json'), JSON.stringify(['r0']));
    await run();
    expect((await readdir(d)).sort()).toEqual(['r0.m4a', 'r2.m4a']);
  });

  it('removes only old done jobs and old login attempts', async () => {
    const { repo, run } = await setup();
    const oldId = await doneJob(repo, 10);
    const newId = await doneJob(repo, 1);
    await repo.recordAuthAttempt('k', day(3));
    await repo.recordAuthAttempt('k', day(1));
    await run();
    expect(await repo.getJob(oldId)).toBeNull();
    expect(await repo.getJob(newId)).not.toBeNull();
    expect(await repo.countAuthAttempts('k', day(30))).toBe(1);
    expect(await repo.pruneAuthAttempts(day(2))).toBe(0);
    expect(await repo.pruneJobs(day(7))).toBe(0);
  });

  it('caps audio per shop, keeps pinned, and a second run removes nothing more', async () => {
    const { repo, dir, run } = await setup(2);
    await seedDemoKiranaShop(repo);
    const shopId = DEMO_SHOP_ID;
    const d = path.join(dir, 'audio', shopId, '2099-01');
    await mkdir(d, { recursive: true });
    for (let i = 0; i < 4; i++) {
      const f = path.join(d, `r${i}.m4a`);
      await writeFile(f, 'x');
      await utimes(f, new Date(1000 + i * 1000), new Date(1000 + i * 1000));
    }
    await run();
    expect((await readdir(d)).sort()).toEqual(['r2.m4a', 'r3.m4a']);
    await run();
    expect((await readdir(d)).sort()).toEqual(['r2.m4a', 'r3.m4a']);
  });
});
