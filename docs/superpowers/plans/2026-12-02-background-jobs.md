# Background Jobs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move follow-up work out of HTTP requests into a Postgres-backed job table, so a bill returns as soon as it commits and no follow-up work is ever lost.

**Architecture:** A `jobs` table, written in the same transaction as the bill (outbox pattern), drained by an in-process worker that claims rows with `FOR UPDATE SKIP LOCKED`, retries with backoff and marks stuck jobs `DEAD`. Handlers are idempotent. A `jobs.mode` setting of `inline` runs handlers right after commit, which is today's behaviour; tests default to it, so existing tests do not change.

**Tech Stack:** TypeScript (ESM), Fastify 5, drizzle-orm + Postgres/PGlite, vitest, React admin app.

**Spec:** [`docs/superpowers/specs/2026-12-02-background-jobs-design.md`](../specs/2026-12-02-background-jobs-design.md) · [ADR 0003](../../adr/0003-background-jobs-in-postgres.md)

**Execute after** the `server-config` branch (ADR 0005) is merged: settings below are YAML keys in `config/application*.yaml`, read through the ADR 0005 loader. Task 1 starts by re-reading `apps/api/src/config.ts`/`platform/config/` and the newest migration number on the merged main.

## Global Constraints

- Settings (ADR 0005 YAML, env override in brackets): `jobs.mode` = `worker` | `inline` [`JOBS_MODE`]; default `worker` in `application.yaml`, **`inline` in `application-test.yaml`**. `jobs.pollMs` = `2000`, `jobs.batchSize` = `5`, `jobs.leaseMs` = `300000`, `jobs.maxAttempts` = `5`, `jobs.backoffMs` = `[30000, 120000, 600000, 3600000]`, `jobs.keepDoneDays` = `7`, `jobs.shutdownWaitMs` = `10000`.
- Schedules (IST): `price.benchmarks` 02:00, `prune.daily` 03:00. Dedupe key `<kind>:<IST day>`.
- Unique dedupe index applies only to `status = 'QUEUED'`.
- `last_error` holds the error code/name and the first line of the message cut to 200 characters; never payload contents, names or phone numbers.
- No change to bill numbers, totals, stock, udhaar or Tally outbox. Golden harnesses (`apps/api/tests/voice-golden*`, `apps/mobile/tests/offline-golden*`) unchanged; never edit an existing test's expectation.
- The worker never runs in tests unless a test starts it explicitly.
- Boundaries (ADR 0001): job runtime in `apps/api/src/platform/jobs/` (no domain imports); job handlers live with their domain (`services/billing/jobs.ts`, `services/knowledge…`), registered in `server.ts`. `npm run lint:arch` passes after every task.
- Stable app rule (AGENTS.md §7 rule 11): never touch `../kirana-stable`, port 4000 or `data/`.
- Checks per task: affected workspace tests + `npm run lint:arch`; at the end `npm run typecheck && npm test && npm run lint:arch` and CI.

## Review Focus

1. **Server dies after a handler's work but before `DONE`:** the lease expires, the job runs again, and the result is the same (no double prices, labels or corrections). Tested in Tasks 3 and 4 by running each handler twice.
2. **Two workers (two instances) claim at once:** each job runs once. Tested in Task 2 with two concurrent claim calls on PGlite.
3. **A bill transaction that rolls back** (e.g. a refused draft confirm): leaves no job. Tested in Task 3.
4. **A `price.benchmarks` request while one is running:** one more is queued (not absorbed into the running one), and a third is absorbed. Tested in Task 2.
5. **Shutdown during a running handler:** the worker stops claiming, waits up to `shutdownWaitMs`, and a job still running is left `RUNNING` for lease expiry, never marked `DONE`. Tested in Task 2.

---

### Task 1: `jobs` table and repository methods

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/repository.ts`, `apps/api/src/db/postgres-repository.ts`, `apps/api/src/db/memory-repository.ts`, `apps/api/src/types.ts`
- Create: next migration (generated, `npm run db:generate --workspace=@kirana/api`)
- Test: `apps/api/tests/jobs-repo.test.ts` (memory and PGlite, `describe.each`)

**Interfaces:**
- Produces in `types.ts`: `type JobStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'DEAD'`; `interface JobRecord { id; kind; shopId: string | null; dedupeKey: string | null; payload: Record<string, unknown>; status: JobStatus; attempts: number; maxAttempts: number; runAfter: string; lockedUntil: string | null; lockedBy: string | null; lastError: string | null; createdAt: string; finishedAt: string | null }`; `interface EnqueueJobInput { kind: string; shopId?: string | null; payload: Record<string, unknown>; dedupeKey?: string; runAfter?: string; maxAttempts?: number }`.
- On `KiranStoreOperations` (so it works inside `withShopTransaction` and on the repo): `enqueueJob(input: EnqueueJobInput): Promise<JobRecord>` (a dedupe hit returns the existing `QUEUED` row).
- On `KiranRepository` only: `claimJobs(params: { workerId: string; now: string; limit: number; leaseMs: number }): Promise<JobRecord[]>` (claims `QUEUED` due jobs **and** `RUNNING` jobs whose `lockedUntil < now`, increments `attempts`); `completeJob(id: string, workerId: string, now: string): Promise<boolean>` (only if still locked by that worker); `failJob(id: string, workerId: string, params: { now: string; error: string; retryAt: string | null }): Promise<JobRecord | null>` (`retryAt` null → `DEAD`); `getJob(id: string): Promise<JobRecord | null>`; `jobStats(sinceIso: string): Promise<Array<{ kind: string; status: JobStatus; count: number }>>`; `listDeadJobs(limit: number): Promise<JobRecord[]>`; `retryJob(id: string, now: string): Promise<boolean>` (`DEAD`/`FAILED` → `QUEUED`, attempts 0); `pruneJobs(doneBeforeIso: string): Promise<number>`.
- Indexes: `(status, run_after)`; unique partial `(kind, dedupe_key) WHERE status = 'QUEUED' AND dedupe_key IS NOT NULL`.

- [ ] **Step 1: Write the failing tests:** enqueue/get round trip; dedupe returns the same id while `QUEUED`; after claim (now `RUNNING`) the same dedupe key queues a second row; a third enqueue returns that second row; claim returns only due jobs, oldest `runAfter` first, at most `limit`; two `claimJobs` calls run concurrently with `Promise.all` on PGlite never return the same id; an expired lease is reclaimed with `attempts` 2; `completeJob` by another workerId returns false; `failJob` with `retryAt` → `QUEUED` with that `runAfter`, with null → `DEAD`; `retryJob` resets; `pruneJobs` deletes only `DONE` older than the cut-off; enqueue inside a `withShopTransaction` that throws leaves no row.
- [ ] **Step 2: Run, expect FAIL:** `npx vitest run tests/jobs-repo.test.ts` (in `apps/api`).
- [ ] **Step 3: Implement.** Postgres claim: one `UPDATE … WHERE id IN (SELECT id … FOR UPDATE SKIP LOCKED) RETURNING *`. Memory: same semantics on an array.
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api` and `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): jobs table with claim/lease/retry (ADR 0003)`

### Task 2: Job runtime: registry, worker, schedules, modes

**Files:**
- Create: `apps/api/src/platform/jobs/{runtime.ts,schedules.ts,index.ts}`
- Modify: `apps/api/src/server.ts` (create the runtime, start the worker when `jobs.mode = worker` and not test, stop it in `onClose`), config schema/YAML (keys from Global Constraints)
- Test: `apps/api/tests/jobs-runtime.test.ts`

**Interfaces:**
- Consumes: Task 1 repository methods.
- Produces: `type JobHandler = (job: JobRecord, ctx: { repo: KiranRepository; log: (msg: string) => void }) => Promise<void>`; `class JobRuntime { constructor(opts: { repo: KiranRepository; mode: 'worker' | 'inline'; workerId: string; pollMs; batchSize; leaseMs; maxAttempts; backoffMs: number[]; shutdownWaitMs; now?: () => Date; onDead?: (job: JobRecord, error: unknown) => void }); register(kind: string, handler: JobHandler): void; afterCommit(jobs: JobRecord[]): Promise<void>; tick(): Promise<number>; start(): void; stop(): Promise<void>; }`. `afterCommit` is what billing code calls with the jobs it enqueued: in `inline` mode it runs them now and marks them done/failed (errors logged via `logBackground`, never thrown); in `worker` mode it nudges the loop. `tick()` = run due schedules, then claim and run one batch; returns jobs run. `onDead` → Sentry `captureServerError`.
- `schedules.ts`: `const SCHEDULES = [{ kind: 'price.benchmarks', atIst: '02:00' }, { kind: 'prune.daily', atIst: '03:00' }]`; `dueSchedules(now: Date, lastTickAt: Date): Array<{ kind: string; dedupeKey: string }>` (a schedule is due when its IST time falls in `(lastTickAt, now]`; on first tick after start, any schedule whose time today has passed and has no job for today is enqueued).
- An unregistered kind → job goes `DEAD` with `lastError` `NO_HANDLER`.

- [ ] **Step 1: Write the failing tests** with fake clock and memory repo: a handler that throws twice then succeeds ends `DONE` after the 30 s and 2 min backoffs; one that always throws goes `DEAD` after 5 attempts and calls `onDead`; inline `afterCommit` runs the handler immediately and swallows its error; `dueSchedules` across 01:59→02:01 IST returns `price.benchmarks:2026-12-02`, and two runtimes ticking together enqueue it once; `stop()` while a handler awaits a never-resolving promise returns after `shutdownWaitMs` and the job stays `RUNNING` (Review Focus 5); unknown kind → `DEAD`/`NO_HANDLER`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** api tests + `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): job runtime with worker, schedules and inline mode`

### Task 3: Prices and benchmarks as jobs

**Files:**
- Create: `apps/api/src/services/billing/jobs.ts` (handlers + `enqueueBillFollowUps`)
- Modify: `apps/api/src/services/billing/{counterSync,draftConfirm,sideEffects}.ts`, `apps/api/src/services/priceStats.ts` (idempotent record), `apps/api/src/server.ts` (register handlers), `apps/api/src/services/billing/common.ts` (`BillingDeps.jobs: Pick<JobRuntime, 'afterCommit'>`)
- Test: `apps/api/tests/jobs-billing.test.ts`

**Interfaces:**
- Consumes: Task 1 `enqueueJob` on `tx`; Task 2 `JobRuntime.afterCommit`, `register`.
- Produces: kinds `price.record` (payload `{ invoiceId }`, dedupe `invoiceId`, shopId set) and `price.benchmarks` (payload `{}`, shopId null, dedupe `global`, `runAfter` now + 60 s when enqueued by `price.record`); `recordInvoicePrices` skips when observations for that invoice already exist (idempotent).
- Call sites: inside the bill transaction enqueue `price.record`; after the transaction call `deps.jobs.afterCommit(enqueued)`. `recordPricesSafely` is removed from those paths (kept only if another caller still needs it).

- [ ] **Step 1: Write the failing tests:** in `worker` mode a counter-sync bill returns with no price observations yet and one `price.record` job queued; running `tick()` records them and queues one `price.benchmarks` with `runAfter` +60 s; running `price.record` twice for one invoice gives the same observation count (Review Focus 1); a draft confirm refused with `409 DRAFT_NEEDS_VERIFICATION` leaves no job (Review Focus 3); in `inline` mode the existing price-history tests pass unchanged.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api` (all, including goldens) + `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): bill prices and cross-shop benchmarks run as jobs`

### Task 4: Voice-log labels and correction logging as jobs

**Files:**
- Modify: `apps/api/src/services/billing/{jobs,sideEffects,counterSync,draftConfirm}.ts`, `apps/api/src/services/correctionLog.ts` (`recordCorrection` accepts an optional `id`; Postgres and file stores ignore a repeated id), `apps/api/src/services/correctionLogPostgres.ts`
- Test: extend `apps/api/tests/jobs-billing.test.ts`

**Interfaces:**
- Produces: `voicelog.label` (payload `{ invoiceId, invoiceNumber, voiceLogIds: string[], finalLines }`, dedupe `invoiceId`); `corrections.log` (payload `{ draftId, invoiceId, invoiceNumber, confirmed }`, dedupe `draftId`). Correction ids are deterministic: `` `${draftId}:${lineIndex}:${kind}` ``.

- [ ] **Step 1: Write the failing tests:** worker mode: bill with voice-log ids → `voicelog.label` queued, record labelled after `tick()`, running it twice leaves one label; draft confirm with an AI-line correction → after running `corrections.log` twice, exactly one `LINE_CORRECTED` event; inline mode: existing voice-log and correction-log tests pass unchanged.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** api tests + `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): voice-log labels and correction logging run as jobs`

### Task 5: Knowledge refresh as a job + job status route

**Files:**
- Modify: `apps/api/src/routes/knowledge.ts`, `apps/api/src/routes/tallyLive.ts` (`onSynced` enqueues), `apps/api/src/services/knowledge.ts` (handler registration helper), `apps/api/src/server.ts`; new route file `apps/api/src/routes/jobs.ts`
- Test: `apps/api/tests/jobs-knowledge.test.ts`; keep `apps/api/tests/knowledge*.test.ts` passing

**Interfaces:**
- Produces: kind `knowledge.refresh` (payload `{}`, shopId set, dedupe `shopId`). `POST /api/shops/:shopId/knowledge/refresh` → `202 { jobId }` in `worker` mode; in `inline` mode it runs the job first and returns `202 { jobId }` with the job already `DONE`. `GET /api/shops/:shopId/jobs/:jobId` (read role) → `{ id, kind, status, attempts, finishedAt }`; 404 `JOB_NOT_FOUND` for another shop's job. `tally:import-history` keeps calling `refreshShopKnowledge` directly (scripts have no worker).

- [ ] **Step 1: Write the failing tests:** refresh returns 202 with a job id; the status route shows `QUEUED` then `DONE` after `tick()`; another shop's token gets 404; Tally sync success enqueues one refresh (second sync before it runs is absorbed).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** api tests + `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): knowledge refresh runs as a job; job status route`

### Task 6: Nightly pruning

**Files:**
- Modify: `apps/api/src/server.ts` (register), `apps/api/src/db/*` (`pruneAuthAttempts(beforeIso): Promise<number>` on the repository), `apps/api/src/services/voiceLog*` (expose per-shop prune for all shops)
- Create: `apps/api/src/services/maintenance/jobs.ts`
- Test: `apps/api/tests/jobs-prune.test.ts`

**Interfaces:**
- Produces: kind `prune.daily` (payload `{}`, dedupe `prune.daily:<IST day>`): deletes `DONE` jobs older than `jobs.keepDoneDays`, `auth_attempts` older than 2 days, and runs the voice-audio cap (100 per shop, pinned kept) for every shop.

- [ ] **Step 1: Write the failing tests:** seeded old/new rows → only old ones removed; audio cap applied per shop; running twice removes nothing more.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** api tests + `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): nightly pruning of finished jobs, login attempts and old audio`

### Task 7: Admin Jobs page

**Files:**
- Modify: `apps/api/src/routes/admin.ts`, `apps/admin/src/{api.ts,App.tsx}`
- Create: `apps/admin/src/pages/Jobs.tsx`
- Test: extend the admin route tests; `apps/admin` page test if the workspace has the pattern

**Interfaces:**
- Produces: `GET /api/admin/jobs?hours=24` → `{ stats: Array<{kind, status, count}>, dead: JobRecord[] (max 50, payload omitted) }`; `POST /api/admin/jobs/:id/retry` → `{ retried: boolean }`. Page: counts table by kind × status, dead list with last error and a Retry button; nav item "Jobs", route `#/jobs`.

- [ ] **Step 1: Write the failing route tests** (401 without token; stats counts; retry moves a `DEAD` job to `QUEUED`; dead list has no `payload` field).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the routes and page (follow `Logins.tsx`).
- [ ] **Step 4: Run** api + admin tests, `npm run build:admin`, `npm run lint:arch`. Expect PASS.
- [ ] **Step 5: Commit** `feat(admin): Jobs page with dead-job retry`

### Task 8: Docs and release notes

**Files:**
- Modify: `AGENTS.md` (§3 settings + test baseline, §4 new routes, §6 item 16 benchmark scan fixed, new item for jobs gaps), `PROGRESS.md`, `docs/adr/0003-background-jobs-in-postgres.md` (status: built), `docs/DEPLOY.md` (jobs run inside the API; `JOBS_MODE=inline` as rollback)

- [ ] **Step 1:** Update the docs above; record the parked findings from the ledger as AGENTS §6 gaps.
- [ ] **Step 2: Verify:** `npm run typecheck && npm test && npm run lint:arch` in the worktree; push the branch; CI green.
- [ ] **Step 3: Commit** `docs: background jobs built (ADR 0003), settings, routes and rollback`

## Scale check

50 shops ≈ 15k bills/day → ~45k jobs/day; benchmarks at most one per minute (was one per bill); `DONE` rows kept 7 days ≈ 300k rows. 500 shops ≈ 450k jobs/day, ~3M rows kept: fine with the `(status, run_after)` index and batch claims of 5 every 2 s (≈ 2.5 jobs/s per instance; at 500 shops' peak raise `jobs.batchSize` or add a worker instance, no code change). `price.benchmarks` still scans 90 days of observations; making it incremental needs its own ADR before ~500 shops.
