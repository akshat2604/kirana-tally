# Hosting basics (design, 2026-12-02)

Piece 1 of 5 of the architecture upgrade agreed on 2026-12-02 (order: hosting basics → background jobs → phone storage + sync → Tally bridge → AI requests). Read with `AGENTS.md` and `docs/PILOT_PLAN.md`.

## Why

Kiran has never been hosted. The pilot shop (Bhuta Pan) runs on the owner's Mac through a tunnel, with its data in a local PGlite folder. The goal for the next 2–3 months is **3–4 pilot shops on a hosted server, designed so 50 shops later needs no rewrite**. This piece makes the API safe and reliable to run on DigitalOcean (Bangalore, App Platform + managed Postgres, per the pilot plan), without changing how shopkeepers bill.

## Goals

1. Nothing the server records is lost on a redeploy or restart (voice log, correction log, audio, photos).
2. A shop can only be reached by phones the owner registered to it.
3. Shopkeepers can log in on the hosted server (OTP relayed by the owner for now).
4. Every push is checked automatically (typecheck, tests, Docker build).
5. Server errors are visible to the owner, each with a request id that a shopkeeper's failure can be traced to.
6. The pilot shop's existing data moves from local PGlite to hosted Postgres with nothing lost, and the switch-over is written down step by step.

## Non-goals (later pieces)

- WhatsApp OTP or SMS (owner decision 2026-12-02: relay now, WhatsApp OTP as its own piece later).
- A job system; moving inline work out of requests (piece 2).
- Phone storage, paging, incremental sync (piece 3).
- Tally bridge (piece 4); AI shortlist and prompt versions (piece 5).
- Error reporting from the phone app (needs a development build; revisit with the BLE printer build).
- More than one server instance. Everything here must be **correct** with 2 instances, but `instance_count` stays 1.
- Retention rules for recordings (still an open owner question, `docs/FUTURE_DISCUSSIONS.md`).

## Anti-goals

- Customer names, phone numbers, audio or bill contents leaving our server to Sentry or logs.
- Local dev or the test suite needing a cloud account. `npm run dev:api`, `npm run admin:local` and `npm test` keep working with no new env vars.
- Changing billing, sync or parsing behaviour. The golden harnesses (`apps/api/tests/voice-golden*`, `apps/mobile/tests/offline-golden*`) must not change.

## Findings this design responds to

| # | Finding | Where |
|---|---|---|
| F1 | In production the OTP is made but sent nowhere (`devOtp` only outside production), so nobody can log in. | `services/auth.ts:196` |
| F2 | **Any phone that passes OTP joins any shop.** `verifyOtp` takes `shopId` from the request with no membership check, otherwise falls back to the first shop in the database (`listShops()[0]`), and the requested `role` (default `PRIMARY_COUNTER`) deactivates the shop's real counter device. On a public server this is a cross-shop breach. | `services/auth.ts:248-300` |
| F3 | No limit on wrong OTP guesses (6 digits, 10-minute life) or on OTP requests. | `services/auth.ts` |
| F4 | Without `JWT_SECRET` the server signs tokens with a fixed public string, even in production. | `config.ts:151-153` |
| F5 | Voice log, audio and correction log are files under `<repo>/data/`. In the container `/app` is not writable by `node`; the error is caught, so records are lost silently, and App Platform's disk is wiped on redeploy anyway. | `services/voiceLogStore.ts`, `services/correctionLog.ts`, `config.ts` |
| F6 | The Dockerfile does not copy `services/knowledge` (the API imports `@kirana/knowledge`) or build the admin app, so the image likely does not build or does not serve `/admin`. Never built. | `Dockerfile` |
| F7 | `.do/app.yaml` has a placeholder repo; no `ADMIN_PASSWORD`, storage or Sentry env vars. | `.do/app.yaml` |
| F8 | `/health` does not touch the database; no request id in replies; background failures use `console.error`; no error reporting. | `routes/core.ts:146`, `server.ts` |
| F9 | Admin login rate limit is an in-process `Map`. | `routes/admin.ts:96` |
| F10 | No CI. | (no `.github/`) |

(The PGlite daily backup only runs for `DATABASE_URL=file:`, so it is not a multi-instance problem on managed Postgres.)

**Database tier (owner, 2026-12-02): stay on the free/dev managed Postgres tier** (`production: false`) for the pilot. Its automatic backups are not guaranteed, so Kiran keeps its own: `db:copy` also runs in reverse (hosted Postgres → a new dated PGlite folder on the owner's Mac, `npm run db:pull-backup`), run nightly by cron, keeping the last 7. Moving to the production tier is a one-line change in `.do/app.yaml` when shops grow.

## Approaches considered

**Where the logs live.**
- *Chosen:* records and corrections in Postgres tables; audio/photo bytes in DigitalOcean Spaces (S3-compatible), local disk in dev. Works with any number of instances; Postgres backups cover the records.
- *Rejected:* an attached disk volume (App Platform has none for services; ties us to one server). All bytes in Postgres (audio bloats the database and its backups).

**Login on the hosted server** (owner decision 2026-12-02): **(a) the owner relays the OTP** from the admin tool; WhatsApp OTP later. Rejected for now: WhatsApp OTP (Meta verification + template approval takes days–weeks), SMS (DLT registration).

**Error reporting.** *Chosen:* Sentry (`@sentry/node`), off unless `SENTRY_DSN` is set, with request data stripped. *Rejected:* logs only (nobody reads them until something is already broken).

**CI.** GitHub Actions (repo is `akshat2604/kirana-tally` on GitHub).

## Design

### 1. Login and shop membership (F1–F4, F9)

- **Members-only login** (`LOGIN_POLICY`): `members-only` is the default when `NODE_ENV=production`; `open` (today's behaviour, so demo mode, dev and existing tests are unchanged) otherwise. Under `members-only`:
  - `request-otp` for a phone with no shop membership returns the same reply as for a member (no way to probe which phones are registered) but creates no code.
  - `verify-otp` never creates a shop, never falls back to the first shop, and ignores a `shopId` the user is not a member of (`403 SHOP_ACCESS_DENIED`).
  - The **role comes from the membership**, not the request. A `READ_ONLY_STAFF` member cannot log in as `PRIMARY_COUNTER`. A `PRIMARY_COUNTER` member logging in on a new device still rotates the counter device (today's rule).
- **Admin tool, new "Shops & logins" actions** (all `adminOnly`):
  - `POST /api/admin/shops` create a shop (name, GSTIN, state, GST mode; same defaults as today's auto-create).
  - `POST /api/admin/shops/:shopId/members {phone, role}` / `DELETE …/members/:phone` add or remove a phone.
  - `GET /api/admin/login-codes` the latest unexpired, unused OTP per phone with shop name and expiry. The page refreshes every 5 s so the owner can read the code out on a call. Codes are shown only here, never logged.
- **Limits, stored in Postgres** (new table `auth_attempts(key, at)`, index `(key, at)`; works with several instances):
  - an OTP is burnt after 5 wrong guesses (new column `otp_codes.failed_attempts`);
  - at most 5 OTP requests per phone per hour;
  - admin login keeps its current numbers but moves from the in-process `Map` to the table.
- **Temporary fixed PIN `120620`** (owner, 2026-12-02, already built): `TEMP_MASTER_OTP` in `services/auth.ts` logs in any phone without a code, in production too, until OTP delivery exists. Members-only login (above) is what keeps it from opening every shop, so it must land before the first public deploy. **Remove the PIN when WhatsApp OTP is built** (delete `TEMP_MASTER_OTP` and `apps/api/tests/temp-master-pin.test.ts`). The 5-wrong-guesses limit does not apply to it.
- **JWT secret:** with `NODE_ENV=production` the server refuses to start without `JWT_SECRET` (and without `ADMIN_PASSWORD` it simply keeps admin off, as today).
- Token life stays 30 days (`JWT_EXPIRES_IN_SECONDS`), so a phone logged in on-site stays logged in for a month. Token refresh is out of scope.

### 2. Logs that survive redeploys (F5)

The stores already sit behind interfaces (`VoiceLogStore` in `services/knowledge/src/ports.ts`, `CorrectionLogStore` in `apps/api/src/services/correctionLog.ts`). Only implementations are added; callers do not change.

- **`BlobStore`** (new, `apps/api/src/services/blobStore.ts`): `put(key, bytes, contentType)`, `get(key)`, `delete(key)`, `list(prefix)`.
  - `FileBlobStore(rootDir)`: today's on-disk layout; default in dev.
  - `S3BlobStore`: DigitalOcean Spaces through `@aws-sdk/client-s3` (private bucket, no public ACL). Chosen when `BLOB_STORE=s3` with `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
  - `MemoryBlobStore` for tests.
  - The Spaces bucket has **versioning on** (setup step in `docs/DEPLOY.md`), so a deleted or overwritten recording can be brought back; Postgres backups do not cover Spaces.
- **Voice log on Postgres** (`PostgresVoiceLogStore`): table `voice_log_records(id, shop_id, created_at, record jsonb)` and `voice_log_labels(record_id, shop_id, at, label jsonb)` (append-only, as the files are: a label is a later row folded in on read). Index `(shop_id, created_at)`. Audio bytes go to the `BlobStore` under `voice-log/<shopId>/<id>.<ext>`. Pinned ids (today `pinned.json`) become a `pinned boolean` column. The 100-recordings-per-shop audio cap (`pruneAudio`) keeps its rule, deleting blobs instead of files.
- **Correction log on Postgres** (`PostgresCorrectionLogStore`): table `correction_events(id, shop_id, at, kind, event jsonb)`, index `(shop_id, at)`. The admin JSONL export reads from it unchanged.
- **Selection:** with a Postgres `DATABASE_URL` (including `file:`), both stores use Postgres; the in-memory repository keeps today's file/memory stores. `VOICE_LOG=off` and `CORRECTION_LOG=off` still turn them off; test defaults unchanged.
- **Moving existing files:** `npm run logs:import -- --voice-log <dir> --corrections <dir>` copies existing JSONL records, labels, pinned ids and audio files into the configured stores. Idempotent by id (run twice → nothing new), prints counts.

### 3. Seeing failures (F8)

- **Request id:** Fastify `genReqId` uses an incoming `x-request-id` if it is a safe short string, else a new id; every reply carries `x-request-id`, and every error body (`{ error, code, message }`) gains `requestId`. The phone app shows it in the failure strip text it already has (one translation key, `en` + `hi`).
- **Logs:** keep pino JSON. `redact` the `authorization` header, cookies and request bodies. Replace `console.error` in background paths (voice log, correction log, backups, side effects after a bill) with the Fastify logger, so each line is JSON with the request id when there is one.
- **Sentry** (`SENTRY_DSN`, off when unset): `@sentry/node` initialised before the server. `beforeSend` deletes `request.data`, `request.cookies`, `request.query_string`, request headers except `user-agent` and `x-request-id`, and `user` fields other than an id; tags each event with `requestId`, `shopId` (from the token, if any) and route. Only 5xx errors and errors in background work are sent; 4xx `AppError`s are not.
- **What Sentry may hold** (builder check): only the error name/code, stack frames (no local variables), request id, route and shop id. Exception **messages and breadcrumbs are dropped**, because a message can contain a customer name, transcript text or a URL with an API key.
- **`GET /ready`**: runs `SELECT 1` through a new `repo.ping()` (memory repo returns true) and returns 503 if it fails. `/health` stays as is (process alive). App Platform's health check moves to `/ready`.

### 4. A deploy that works (F6, F7, F10)

- **Dockerfile:** copy `services/` and build `@kirana/knowledge`; build `@kirana/admin` and copy its `dist` to where the API serves `/admin`; copy `services/knowledge/{package.json,dist}` to runtime. Image size is not a goal.
- **`.do/app.yaml`:** repo `akshat2604/kirana-tally`; health check `/ready`; new env keys (secrets with empty values, set in the DO panel): `ADMIN_PASSWORD`, `SENTRY_DSN`, `S3_*`, plus `BLOB_STORE=s3`, `LOGIN_POLICY=members-only` (also the production default). Keep `instance_count: 1`.
- **CI** (`.github/workflows/ci.yml`), on every push and pull request: Node 22, `npm ci`, `npm run typecheck`, `npm test`, `npm run build:admin`, `docker build .` (no push). Loopback tests (PGlite socket) run normally on GitHub runners.
- **`docs/DEPLOY.md`** updated: Spaces bucket + keys, Sentry project, `ADMIN_PASSWORD`, the login-code relay, and the switch-over runbook (section 5).

### 5. Moving the pilot shop (goal 6)

- **`npm run db:copy -- --from file:./data/kiran-db --to <postgres url>`**: runs migrations on the target, refuses if the target already has any shop row (no merging into live data), copies every table in foreign-key order in batches inside one transaction, then prints a per-table row count for source and target and fails if any differ. Tested PGlite → PGlite.
- **`npm run db:pull-backup -- --from <postgres url> [--dir data/hosted-backups] [--keep 7]`**: `db:copy` into a new folder `<dir>/kiran-<YYYY-MM-DD>` (never over an existing one), then deletes the oldest beyond `--keep`. `docs/DEPLOY.md` gives the cron line. Restore = `db:copy` from that folder into a fresh database.
- **Switch-over runbook** (in `docs/DEPLOY.md`), done once, in the evening after the shop closes:
  1. On every pilot phone: Sync now; the logout guard's list of unsent work must be empty.
  2. Stop the local API. Take a PGlite backup (`data/kiran-db-backups`).
  3. `db:copy` to the managed database; `logs:import` to Postgres + Spaces.
  4. In the admin tool: check the shop and its members. `db:copy` carries the existing `user_shops` rows, so phones that already log in keep working; the runbook has a blank table for the owner to fill in (phone, role) and check before the switch.
  5. On each phone: change the server URL to the hosted one, log in with a relayed code, check today's bills and udhaar match.
  6. Keep the local folder untouched for 2 weeks as a fallback.

## Order of work (each its own commit, tests green after each)

1. Login lock-down (section 1), because F2 is the only finding that is a breach on day one.
2. CI + Dockerfile fix (so every later commit is checked, including the image).
3. Request id, logging, `/ready`, Sentry.
4. `BlobStore` + Postgres voice/correction stores + migration + `logs:import`.
5. `db:copy` + `.do/app.yaml` + `docs/DEPLOY.md` runbook.

No refactor step is needed first: the stores are already behind interfaces and auth is one service (AGENTS.md §7 rule 9 checked).

## Tests

- Auth: members-only cases (non-member phone gets no code; wrong `shopId` → 403; role taken from membership; staff cannot become counter; 6th wrong guess fails even with the right code; 6th request in an hour refused); `open` policy cases unchanged.
- Admin: create shop, add/remove member, login-codes shows only unexpired unused codes.
- Stores: one shared contract test suite run against file, memory and Postgres (PGlite) implementations of `VoiceLogStore`, `CorrectionLogStore` and `BlobStore` (S3 store tested against a fake S3 client, not the network).
- `logs:import` and `db:copy` idempotency and count checks on PGlite.
- Request id echoed and present in error bodies; Sentry `beforeSend` strips bodies (unit test on the scrub function).
- Production config refuses to start without `JWT_SECRET`.

## Left to the builder

File layout inside `apps/api/src`, migration names, exact batch size in `db:copy`, the admin page's layout (follow the existing admin pages), the S3 key layout beyond the prefix given, and whether `auth_attempts` rows are pruned on write or by a later job (a later job is fine; piece 2 adds jobs).

## Calls made by Claude (owner to check)

- Members-only only in production; dev and tests keep open login.
- Unknown phone gets the same "code sent" reply as a member (privacy over a clearer message); the owner adds them in the admin tool.
- Limits: 5 wrong guesses per code, 5 codes per phone per hour.
- Sentry gets no request bodies, no names, no phone numbers.
- Phone-side error reporting deferred.
- Sentry gets no exception messages or breadcrumbs (builder check).
- Spaces bucket versioning on (builder check).
- Members for the switch-over are filled in by the owner at runbook time, not in this design.
