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
  private shutdownElapsed = false;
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
      // Inline: claim and run exactly these jobs now (those not due yet stay queued).
      const p = this.runBatch(jobs.map((j) => j.id));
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
    this.shutdownElapsed = false;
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
      waitTimer = setTimeout(() => {
        this.shutdownElapsed = true;
        resolve();
      }, this.opts.shutdownWaitMs);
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
    let allHandled = true;
    for (const due of dueSchedules(now, last)) {
      try {
        // Another server (or an earlier run today) may already have made today's job, in any state.
        if (await this.opts.repo.hasJobWithDedupe(due.kind, due.dedupeKey)) continue;
        await this.opts.repo.enqueueJob({
          kind: due.kind,
          payload: {},
          dedupeKey: due.dedupeKey,
          runAfter: now.toISOString(),
          maxAttempts: this.opts.maxAttempts,
        });
      } catch (err) {
        allHandled = false;
        logBackground(err, { job: due.kind });
      }
    }
    // A failed enqueue is retried on the next tick: keep the old window.
    if (allHandled) this.lastTickAt = now;
  }

  private async runBatch(ids?: string[]): Promise<number> {
    const claimed = await this.opts.repo.claimJobs({
      workerId: this.opts.workerId,
      now: this.now().toISOString(),
      limit: ids ? ids.length : this.opts.batchSize,
      leaseMs: this.opts.leaseMs,
      ...(ids ? { ids } : {}),
    });
    for (const job of claimed) {
      if (this.stopping) break;
      await this.runOne(job);
    }
    return claimed.length;
  }

  /** A handler must finish before its lease would let another worker take the job over. */
  private withTimeout(work: Promise<void>): Promise<void> {
    const { leaseMs } = this.opts;
    const limit = Math.max(leaseMs - 5000, Math.floor(leaseMs / 2));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('HANDLER_TIMEOUT')), limit);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  private async runOne(job: JobRecord): Promise<void> {
    const { repo, workerId } = this.opts;
    const handler = this.handlers.get(job.kind);
    // A job reclaimed after its lease ran out (a crash or hang) is counted by the claim; past the cap it is dead.
    if (job.attempts > job.maxAttempts) {
      logJobEvent('job_attempts_exhausted', job, undefined);
      try {
        const updated = await repo.failJob(job.id, workerId, {
          now: this.now().toISOString(),
          error: 'ATTEMPTS_EXHAUSTED',
          retryAt: null,
        });
        if (updated?.status === 'DEAD') this.opts.onDead?.(updated, new Error('ATTEMPTS_EXHAUSTED'));
      } catch (failErr) {
        logBackground(failErr, { job: job.kind, jobId: job.id });
      }
      return;
    }
    try {
      if (!handler) throw new NoHandlerError(job.kind);
      await this.withTimeout(handler(job, { repo, log: (msg) => console.log(`[job ${job.kind}] ${msg}`) }));
      // After the shutdown wait ran out the process is going away: leave the job RUNNING.
      if (this.shutdownElapsed) return;
      const done = await repo.completeJob(job.id, workerId, this.now().toISOString());
      if (!done) logJobEvent('complete_refused', job, undefined);
    } catch (err) {
      if (this.shutdownElapsed) return;
      const now = this.now();
      const noHandler = err instanceof NoHandlerError;
      const exhausted = noHandler || job.attempts >= job.maxAttempts;
      const backoff = this.opts.backoffMs;
      const wait = backoff[Math.min(job.attempts - 1, backoff.length - 1)] ?? 0;
      // DEAD is reported to Sentry once through onDead; attempts only go to the log.
      logJobEvent('job_attempt_failed', job, err);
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

/** One structured log line for a job; error name and code only, never the message. */
function logJobEvent(event: string, job: JobRecord, error: unknown): void {
  const code =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      time: new Date().toISOString(),
      job: job.kind,
      jobId: job.id,
      attempt: job.attempts,
      ...(job.shopId ? { shopId: job.shopId } : {}),
      ...(error !== undefined ? { errorName: error instanceof Error ? error.name : typeof error } : {}),
      ...(code ? { errorCode: code } : {}),
    }),
  );
}
