# Background jobs in a Postgres table, not Redis

Slow or cross-shop work (price benchmarks, knowledge refresh, Tally pulls, voice labelling) moves out of HTTP requests into a `jobs` table that workers claim with `SELECT … FOR UPDATE SKIP LOCKED`, running inside the API process first and as a separate worker later. Chosen because it adds no new service to run or pay for, works on PGlite for local dev and tests, and is transactional with the data it changes (a bill and its follow-up job commit together). Decided 2026-12-02 (architecture review); built 2026-12-02 on branch `background-jobs` (upgrade piece 2), design in [`docs/superpowers/specs/2026-12-02-background-jobs-design.md`](../superpowers/specs/2026-12-02-background-jobs-design.md). Rollback: `JOBS_MODE=inline`.

## Considered Options

- **Redis + BullMQ:** another managed service and a second source of truth.
- **pg-boss / graphile-worker:** may not run on PGlite, which local dev and the tests depend on.
