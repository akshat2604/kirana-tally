# Background jobs in a Postgres table, not Redis

Slow or cross-shop work (price benchmarks, knowledge refresh, Tally pulls, voice labelling) moves out of HTTP requests into a `jobs` table that workers claim with `SELECT … FOR UPDATE SKIP LOCKED`, running inside the API process first and as a separate worker later. Chosen because it adds no new service to run or pay for, works on PGlite for local dev and tests, and is transactional with the data it changes (a bill and its follow-up job commit together). Decided 2026-12-02 (architecture review); built 2026-12-02 on branch `background-jobs` (upgrade piece 2), design in [`docs/superpowers/specs/2026-12-02-background-jobs-design.md`](../superpowers/specs/2026-12-02-background-jobs-design.md). Rollback: `JOBS_MODE=inline`.

## Considered Options

- **Redis + BullMQ:** another managed service and a second source of truth.
- **pg-boss / graphile-worker:** may not run on PGlite, which local dev and the tests depend on.

## Later notes (final review, 2026-12-02)

- **Route shape change:** the price-benchmark refresh route answers `202 {jobId}` in worker mode (the work runs later); inline mode still finishes before it replies.
- **Rolling deploys:** an instance that does not know a job kind sends it to DEAD with `NO_HANDLER`. Before running two instances, deploy the new handlers to all of them first (or drain the old one), otherwise jobs queued by a new instance can die on an old one.
- **Poison jobs:** a job reclaimed after its lease ran out with attempts already past `maxAttempts` goes DEAD (`ATTEMPTS_EXHAUSTED`) without running. A handler is cut off at `leaseMs - 5 s` (at least half the lease), recorded as `HANDLER_TIMEOUT`, and retried with the normal backoff.
- **At 500 shops:** peak is about 2.5 jobs/s; one worker at `batchSize` 5 and `pollMs` 2 s has headroom, but raise `jobs.batchSize` or add an instance (claims use `SKIP LOCKED`, so instances do not collide) when the dead/queued counts on the admin Jobs page grow.

