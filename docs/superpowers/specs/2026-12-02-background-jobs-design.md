# Background jobs (design, 2026-12-02)

Piece 2 of the architecture upgrade. Approach decided in [ADR 0003](../../adr/0003-background-jobs-in-postgres.md) (a Postgres `jobs` table, no Redis). **Status: approved by the owner (2026-12-02). Build after hosting basics merges** (it reuses `platform/logging.ts` and Sentry).

## Why

Today slow and cross-shop work runs inside the request that triggered it, so the shopkeeper waits for it and a failure is only a `console.error`:

| Work | Where today | Problem at the scale target (AGENTS.md §0) |
|---|---|---|
| Cross-shop price benchmarks | after **every** bill (`services/billing/sideEffects.ts` → `refreshGlobalBenchmarks`) | reads every price observation of every shop for 90 days, per bill: ~15k full scans a day at 50 shops |
| Voice-log labelling, correction logging | after bill / draft confirm, sequential awaits | adds latency to Make bill; failures lost |
| Knowledge refresh (Tally pull + rebuild) | `POST /knowledge/refresh`, after Tally sync, after history import | a network pull to Tally inside an HTTP request |
| Pruning (old audio, login attempts, finished jobs) | audio on every save; nothing else | tables grow without limit |

## Goals

1. A bill returns as soon as its own transaction commits; follow-up work never slows or fails it.
2. Follow-up work is never lost: it is written **in the same transaction as the bill**, retried on failure, and a job that keeps failing is visible to the owner.
3. Correct with any number of API instances (pilot runs one).
4. No new service. Works on PGlite (dev, tests) and managed Postgres.

## Non-goals

- Gemini parsing stays inline: the shopkeeper is waiting for its answer.
- Tally push/pull: the Kiran Bridge (piece 4) will claim from `tally_sync_outbox` itself.
- A separate worker process: same process for now; the design must allow moving it out later.
- Cron precision: schedules run within a minute or two of their time.

## Design

### Table `jobs`

`id text pk`, `kind text`, `shop_id text null` (null = cross-shop), `dedupe_key text null`, `payload jsonb`, `status text` (`QUEUED` | `RUNNING` | `DONE` | `FAILED` | `DEAD`), `attempts int`, `max_attempts int` (default 5), `run_after text`, `locked_until text null`, `locked_by text null`, `last_error text null` (error code and first line only, no customer data), `created_at`, `finished_at`.
Indexes: `(status, run_after)` for claiming; **unique `(kind, dedupe_key)` where status = `QUEUED`**, so a second request for work that has not started yet is absorbed instead of queued twice; while one copy is running, one more may wait (so changes that arrive mid-run are not missed).

### Enqueue

`enqueueJob(tx, { kind, shopId?, payload, dedupeKey?, runAfter? })` on the repository's transaction object, so a bill and its jobs commit or roll back together (the outbox pattern; nothing lost if the server dies after the bill). A dedupe conflict is not an error: it returns the pending job.

### Worker

In-process loop started by `buildServer` (not in tests unless asked): every 2 s, and immediately after an enqueue in the same process, claim up to 5 due jobs with `UPDATE … WHERE id IN (SELECT id FROM jobs WHERE status='QUEUED' AND run_after <= now ORDER BY run_after LIMIT 5 FOR UPDATE SKIP LOCKED) RETURNING *`, set `RUNNING` with a 5-minute lease. Run each handler; success → `DONE`; error → `FAILED` back to `QUEUED` with backoff 30 s, 2 min, 10 min, 1 h; after `max_attempts` → `DEAD` (and Sentry). A `RUNNING` job whose lease expired (server died) is reclaimed. On shutdown the worker stops claiming and waits up to 10 s for running handlers.

Handlers must be **idempotent** (they can run twice after a crash between work and marking `DONE`).

### Job kinds (first set)

| Kind | Enqueued by | Dedupe key | Handler |
|---|---|---|---|
| `price.record` | bill commit (counter sync, draft confirm) | invoice id | `recordInvoicePrices` (skip lines already recorded for that invoice) |
| `price.benchmarks` | `price.record` done; nightly 02:00 IST | `global` (one pending at a time), run 60 s later | `refreshGlobalBenchmarks` |
| `voicelog.label` | bill commit with voice-log ids | invoice id | today's `labelVoiceRecordsSafely` logic (already skips labelled records) |
| `corrections.log` | draft confirm | draft id | today's correction diff + `recordCorrection`; events get deterministic ids so a rerun does not duplicate them |
| `knowledge.refresh` | `POST /knowledge/refresh` (now returns `202 { jobId }`), Tally sync, history import | shop id | `refreshShopKnowledge` |
| `prune.daily` | nightly 03:00 IST | day | delete `DONE` jobs > 7 days, `auth_attempts` > 2 days, audio beyond the 100-per-shop cap |

`GET /api/shops/:shopId/jobs/:jobId` returns `{status, attempts, finishedAt}` for the phone/admin to poll a refresh.

### Schedules

A small table of schedules in code (`price.benchmarks` 02:00 IST, `prune.daily` 03:00 IST). The worker loop enqueues each due schedule with dedupe key `<kind>:<IST day>`; with two instances the unique index keeps it to one.

### Admin tool

A "Jobs" page: counts by kind and status for the last 24 h, the `DEAD` list with last error, and a Retry button (`POST /api/admin/jobs/:id/retry` → `QUEUED`, attempts 0).

### Switch-off and rollback

`jobs.mode`: `worker` (default) or `inline` (enqueue runs the handler right after the transaction commits, as today). With ADR 0005 this is a YAML setting; before it, `JOBS_MODE`. Rollback = set `inline`; the table stays.

## Scale check

50 shops ≈ 15k bills a day → ~45k jobs a day (3 per bill), benchmarks coalesced to at most one a minute instead of 15k full scans. `DONE` rows pruned after 7 days ≈ 300k rows: small. At 500 shops ≈ 450k jobs a day, 3M rows retained: fine with the `(status, run_after)` index. Beyond that, move the worker to its own process and partition `jobs` by day (ADR needed then). `price.benchmarks` itself still scans 90 days of observations; at 500 shops make it incremental per item key (later ADR).

## Tests

- Enqueue inside a rolled-back transaction leaves no job; inside a committed one, exactly one.
- Dedupe: two `price.benchmarks` enqueues → one pending job.
- Claim with two concurrent workers on PGlite → each job runs once.
- Failure → backoff times → `DEAD` after 5; lease expiry reclaims a `RUNNING` job.
- Each handler run twice gives the same result as once (prices, labels, corrections, knowledge).
- A bill whose follow-up job fails still returns 200 and is stored; the job is retried.
- `inline` mode reproduces today's behaviour (existing billing/voice-log/correction tests pass unchanged in `inline` mode).
- Schedules: due schedule enqueued once per IST day even if two loops tick.

## Calls made by Claude (owner to check)

- Price recording moves to a job too (today it runs after the bill but on the request); a bill now returns before its prices are stored, so the price check on the **next** bill can miss the last few seconds of prices. Harmless at counter speed.
- `POST /knowledge/refresh` becomes asynchronous (`202` + job id). The phone does not call it today; the admin and scripts poll the job.
- Nightly times in IST: benchmarks 02:00, pruning 03:00.
- Finished jobs kept 7 days.
