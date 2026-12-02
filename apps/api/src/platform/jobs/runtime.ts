import type { KiranRepository } from '../../db/repository.js';
import type { JobRecord } from '../../types.js';
import { logBackground } from '../logging.js';
import { dueSchedules, istDate, istDayStart } from './schedules.js';

export type JobHandler = (
  job: JobRecord,
  ctx: { repo: KiranRepository; log: (msg: string) => void },
) => Promise<void>;

export interface JobRuntimeOptions {
  repo: KiranRepository;
  mode: 'worker' | 'inline';
  workerId: string;
  pollMs: number;
  batchSize: number;
  leaseMs: number;
  maxAttempts: number;
  backoffMs: number[];
  shutdownWaitMs: number;
  now?: () => Date;
  onDead?: (job: JobRecord, error: unknown) => void;
}

/** Runs background jobs (ADR 0003): a polling worker, or inline right after the commit. */
export class JobRuntime {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly now: () => Date;
  private lastTickAt: Date | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private stopped = true;
  private stopping = false;
  private inFlight: Promise<unknown> | null = null;

  constructor(private readonly opts: JobRuntimeOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  get maxAttempts(): number {
    return this.opts.maxAttempts;
  }

  register(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler);
  }

  /** Called by code that enqueued jobs inside a transaction, after it committed. Never throws. */
  async afterCommit(jobs: JobRecord[]): Promise<void> {
    if (jobs.length === 0) return;
    try {
      if (this.opts.mode === 'worker') {
        this.nudge();
        return;
      }
      // Inline: claim and run due jobs now (ours, and any other due one).
      const p = this.drain();
      this.inFlight = p;
      await p;
    } catch (err) {
      logBackground(err, { job: 'afterCommit' });
    }
  }

  /** Runs due schedules, then claims and runs one batch. Returns the number of jobs run. */
  async tick(): Promise<number> {
    await this.enqueueDueSchedules();
    return this.runBatch();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.stopping = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const pending = this.inFlight;
    if (!pending) return;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((resolve) => {
      waitTimer = setTimeout(resolve, this.opts.shutdownWaitMs);
    });
    await Promise.race([pending.then(() => undefined, () => undefined), wait]);
    if (waitTimer) clearTimeout(waitTimer);
  }

  private nudge(): void {
    if (!this.stopped && !this.running) this.schedule(0);
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), delayMs);
  }

  private async loop(): Promise<void> {
    this.timer = null;
    if (this.stopped || this.running) return;
    this.running = true;
    let ran = 0;
    try {
      const p = this.tick();
      this.inFlight = p;
      ran = await p;
    } catch (err) {
      logBackground(err, { job: 'tick' });
    } finally {
      this.running = false;
    }
    this.schedule(ran >= this.opts.batchSize ? 0 : this.opts.pollMs);
  }

  private async enqueueDueSchedules(): Promise<void> {
    const now = this.now();
    // First tick after start: look back to the start of today (IST) to catch a missed time.
    const last = this.lastTickAt ?? istDayStart(istDate(now));
    this.lastTickAt = now;
    for (const due of dueSchedules(now, last)) {
      try {
        // Another server (or an earlier run today) may already have made today's job.
        const since = istDayStart(due.dedupeKey.slice(due.kind.length + 1)).toISOString();
        const stats = await this.opts.repo.jobStats(since);
        if (stats.some((s) => s.kind === due.kind && s.count > 0)) continue;
        await this.opts.repo.enqueueJob({
          kind: due.kind,
          payload: {},
          dedupeKey: due.dedupeKey,
          runAfter: now.toISOString(),
          maxAttempts: this.opts.maxAttempts,
        });
      } catch (err) {
        logBackground(err, { job: due.kind });
      }
    }
  }

  private async drain(): Promise<void> {
    for (let i = 0; i < 100; i++) if ((await this.runBatch()) === 0) break;
  }

  private async runBatch(): Promise<number> {
    const claimed = await this.opts.repo.claimJobs({
      workerId: this.opts.workerId,
      now: this.now().toISOString(),
      limit: this.opts.batchSize,
      leaseMs: this.opts.leaseMs,
    });
    for (const job of claimed) {
      if (this.stopping) break;
      await this.runOne(job);
    }
    return claimed.length;
  }

  private async runOne(job: JobRecord): Promise<void> {
    const { repo, workerId } = this.opts;
    const handler = this.handlers.get(job.kind);
    try {
      if (!handler) throw new NoHandlerError(job.kind);
      await handler(job, { repo, log: (msg) => console.log(`[job ${job.kind}] ${msg}`) });
      await repo.completeJob(job.id, workerId, this.now().toISOString());
    } catch (err) {
      const now = this.now();
      const noHandler = err instanceof NoHandlerError;
      const exhausted = noHandler || job.attempts >= job.maxAttempts;
      const backoff = this.opts.backoffMs;
      const wait = backoff[Math.min(job.attempts - 1, backoff.length - 1)] ?? 0;
      logBackground(err, { job: job.kind, jobId: job.id, ...(job.shopId ? { shopId: job.shopId } : {}) });
      try {
        const updated = await repo.failJob(job.id, workerId, {
          now: now.toISOString(),
          error: noHandler ? 'NO_HANDLER' : err instanceof Error ? err.message : String(err),
          retryAt: exhausted ? null : new Date(now.getTime() + wait).toISOString(),
        });
        if (updated?.status === 'DEAD') this.opts.onDead?.(updated, err);
      } catch (failErr) {
        logBackground(failErr, { job: job.kind, jobId: job.id });
      }
    }
  }
}

class NoHandlerError extends Error {
  readonly code = 'NO_HANDLER';
  constructor(kind: string) {
    super(`NO_HANDLER ${kind}`);
    this.name = 'NoHandlerError';
  }
}
