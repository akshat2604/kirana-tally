# Hosting Basics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Kiran API safe and reliable to host on DigitalOcean for 3–4 pilot shops: members-only login, CI, visible errors, logs that survive redeploys, and a tested way to move the pilot shop's data.

**Architecture:** Login is locked to admin-registered members, with limits stored in Postgres. The voice and correction logs get Postgres implementations behind their existing interfaces, with audio/photo bytes in a `BlobStore` (disk in dev, Spaces in production). Request ids, Sentry (scrubbed), `/ready`, a fixed Dockerfile, CI and a `db:copy` script complete the deploy.

**Tech Stack:** TypeScript (ESM), Fastify 5, drizzle-orm + Postgres/PGlite, vitest, `@aws-sdk/client-s3`, `@sentry/node`, GitHub Actions, Docker, DigitalOcean App Platform.

**Spec:** [`docs/superpowers/specs/2026-12-02-hosting-basics-design.md`](../specs/2026-12-02-hosting-basics-design.md)

## Global Constraints

- Local dev and tests need **no new env vars**: `npm run dev:api`, `npm run admin:local` and `npm test` keep working as today.
- No change to billing, sync or parsing behaviour. Golden harnesses `apps/api/tests/voice-golden*` and `apps/mobile/tests/offline-golden*` must not change. Never edit an existing test's expectation to make it pass.
- `LOGIN_POLICY`: `members-only` is the default when `NODE_ENV=production`; `open` (today's behaviour) otherwise.
- Limits: an OTP is burnt after **5** wrong guesses; at most **5** OTP requests per phone per hour (members-only only); admin login stays **5 per 60 s per IP**, moved to Postgres.
- The temporary PIN `TEMP_MASTER_OTP = '120620'` (`apps/api/src/services/auth.ts`) stays and is not limited, but under `members-only` it still needs a membership.
- Sentry and logs never get request bodies, cookies, authorization headers, exception messages, breadcrumbs, names or phone numbers.
- Every new user-facing phone string goes in both `en` and `hi` (`apps/mobile/src/i18n/translations.ts`).
- After changing `apps/api/src/db/schema.ts`: `npm run db:generate --workspace=@kirana/api` and commit the migration (next number is `0011`).
- Database backups are **skipped for now** (owner, 2026-12-02). DB tier stays free/dev (`production: false`).
- Before saying a task is done: that workspace's tests and `npm run lint:arch` (no new boundary breaks, ADR 0001); before the last commit, `npm run typecheck && npm test && npm run lint:arch` in the main checkout.
- Architecture decision: [ADR 0002](../../adr/0002-hosting-digitalocean-postgres-spaces.md) (approved with the design). Cross-cutting infrastructure (logging, Sentry, blob storage) goes in `apps/api/src/platform/`, not in `services/` (domain code) or `routes/`.
- Scale target (AGENTS.md §0): every new table has an index for its only query path and every new list is bounded or filtered by shop + time. `auth_attempts` and `voice_log_*` grow without limit until background jobs (piece 2, ADR 0003) prune them; at 50 shops that is a few MB a month, fine until then.

## Review Focus

1. **The fixed PIN with a non-member phone under `members-only`:** must be refused (403), never create a shop. Test in Task 1.
2. **A phone that belongs to two shops logging in with no `shopId`:** gets its first membership (today's rule), never another shop. Test in Task 1.
3. **Existing PGlite data after migration `0011`:** old `otp_codes` rows have no `failed_attempts`; a new column must default to `0` so older rows still verify. Test in Task 2.
4. **An audio file that exists on disk but not in the store (or the reverse) after `logs:import`:** the admin audio route returns 404 `AUDIO_NOT_FOUND`, not a 500. Test in Task 7.
5. **`db:copy` into a database that already has a shop:** refused before writing anything. Test in Task 9.

---

### Task 1: Members-only login

**Files:**
- Modify: `apps/api/src/config.ts` (add `loginPolicy`), `apps/api/src/services/auth.ts` (`requestOtp`, `verifyOtp`)
- Test: `apps/api/tests/login-policy.test.ts` (new)

**Interfaces:**
- Produces: `AppConfig.loginPolicy: 'open' | 'members-only'` (env `LOGIN_POLICY`; invalid or missing → `members-only` in production, `open` otherwise). New `AppError` codes: `403 NOT_A_MEMBER`, `403 SHOP_ACCESS_DENIED` (same code the auth middleware already uses).

Under `members-only`, `verifyOtp` after the code (or PIN) check: look up the user by phone and their memberships (`repo.getUserByPhone`, `repo.getUserShops`). If there are none → `NOT_A_MEMBER`, and no user/shop/device is created. With `shopId` → it must be one of the memberships, else `SHOP_ACCESS_DENIED`. Without → the first membership. The token's role is **the membership's role**; `input.role` is ignored. Today's `PRIMARY_COUNTER` device rotation stays. `requestOtp` for a phone with no membership returns the normal success shape but stores no code. Under `open`, everything is exactly as today.

- [ ] **Step 1: Write the failing tests** (build the server with `config: { nodeEnv: 'test', loginPolicy: 'members-only', seedDemoShop: true, databaseUrl: undefined }`; the seed makes `DEMO_OWNER_PHONE` a member of `DEMO_SHOP_ID`)

```ts
it('refuses a non-member, even with the fixed PIN, and creates no shop', async () => {
  const before = (await ctx.repo.listShops()).length;
  const res = await verify({ phone: '+919999900001', otp: '120620' });
  expect(res.statusCode).toBe(403);
  expect(res.json().code).toBe('NOT_A_MEMBER');
  expect((await ctx.repo.listShops()).length).toBe(before);
});
it('request-otp for a non-member looks the same but stores no code', async () => {
  const res = await requestOtp('+919999900001');
  expect(res.statusCode).toBe(200);
  expect(await ctx.repo.getLatestActiveOtp('+919999900001')).toBeNull();
});
it('refuses a shopId the member does not belong to', async () => {
  const other = await createShopDirectly(ctx.repo, 'shop-other');
  const res = await verify({ phone: DEMO_OWNER_PHONE, otp: '120620', shopId: other.id });
  expect(res.json().code).toBe('SHOP_ACCESS_DENIED');
});
it('takes the role from the membership, not the request', async () => {
  await addMember(ctx.repo, DEMO_SHOP_ID, '+919999900002', 'READ_ONLY_STAFF');
  const res = await verify({ phone: '+919999900002', otp: '120620', role: 'PRIMARY_COUNTER' });
  expect(res.json().role).toBe('READ_ONLY_STAFF');
});
it('a phone in two shops gets its first membership when no shopId is given', async () => { /* add DEMO_OWNER_PHONE to shop-other as second membership; expect shopId === DEMO_SHOP_ID */ });
it('open policy keeps today\'s behaviour (new phone gets a shop)', async () => { /* server with loginPolicy 'open': new phone + PIN → 200 */ });
it('defaults: production → members-only, development → open', () => {
  expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x' }).loginPolicy).toBe('members-only');
  expect(loadConfig({ NODE_ENV: 'development' }).loginPolicy).toBe('open');
});
```

(`createShopDirectly`/`addMember` are small helpers in the test file using `repo.createShop`, `repo.upsertUser`, `repo.upsertUserShop`.)

- [ ] **Step 2: Run, expect failures:** `npx vitest run tests/login-policy.test.ts` (in `apps/api`). Expect FAIL (`loginPolicy` unknown / 200 instead of 403).
- [ ] **Step 3: Implement** `loginPolicy` in `loadConfig` and the two branches in `AuthService`, as described above.
- [ ] **Step 4: Run** `npx vitest run tests/login-policy.test.ts tests/temp-master-pin.test.ts tests/core.test.ts`. Expect PASS. (`temp-master-pin.test.ts` runs in production mode, where the demo phone is a member, so it still passes.)
- [ ] **Step 5: Commit** `feat(api): members-only login (LOGIN_POLICY), role from membership`

### Task 2: Login limits in Postgres + required JWT secret

**Files:**
- Modify: `apps/api/src/db/schema.ts` (new table `auth_attempts`; column `otp_codes.failed_attempts integer not null default 0`), `apps/api/src/db/repository.ts`, `apps/api/src/db/postgres-repository.ts`, `apps/api/src/db/memory-repository.ts`, `apps/api/src/types.ts` (`OtpCodeRecord.failedAttempts?: number`), `apps/api/src/services/auth.ts`, `apps/api/src/routes/admin.ts` (replace `createLoginLimiter`), `apps/api/src/config.ts`
- Create: migration `apps/api/drizzle/0011_*.sql` (generated)
- Test: `apps/api/tests/login-limits.test.ts` (new), extend `apps/api/tests/postgres.test.ts`

**Interfaces:**
- Produces (on `KiranStoreOperations`):
  - `recordAuthAttempt(key: string, atIso: string): Promise<void>`
  - `countAuthAttempts(key: string, sinceIso: string): Promise<number>`
  - `incrementOtpFailedAttempts(otpId: string): Promise<number>`: returns the new count.
- Keys: `otp-request:<normalized digits>`, `admin-login:<ip>`. Table `auth_attempts(id text pk, key text not null, at text not null)`, index `(key, at)`.
- New `AppError`s: `429 TOO_MANY_OTP_REQUESTS`; a burnt code answers `401 OTP_LOCKED`.

- [ ] **Step 1: Write the failing tests**

```ts
it('burns a code after 5 wrong guesses, even if the 6th is right', async () => {
  const { devOtp } = (await requestOtp(DEMO_OWNER_PHONE)).json();
  for (let i = 0; i < 5; i++) expect((await verify(DEMO_OWNER_PHONE, wrongOf(devOtp))).statusCode).toBe(401);
  const res = await verify(DEMO_OWNER_PHONE, devOtp);
  expect(res.json().code).toBe('OTP_LOCKED');
});
it('the fixed PIN is not counted or locked', async () => { /* 5 wrong guesses then '120620' → 200 */ });
it('members-only: 6th OTP request in an hour is refused', async () => {
  for (let i = 0; i < 5; i++) expect((await requestOtp(DEMO_OWNER_PHONE)).statusCode).toBe(200);
  expect((await requestOtp(DEMO_OWNER_PHONE)).json().code).toBe('TOO_MANY_OTP_REQUESTS');
});
it('open policy has no request limit', async () => { /* 7 requests → all 200 */ });
it('admin login: 6th attempt in 60 s from one IP is 429', async () => { /* ADMIN_PASSWORD set, 5 wrong then right → 429 TOO_MANY_ATTEMPTS */ });
it('production refuses to start without JWT_SECRET', () => {
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
});
```

In `postgres.test.ts`: `recordAuthAttempt`/`countAuthAttempts` round trip on PGlite, and an `otp_codes` row inserted with raw SQL **without** `failed_attempts` reads back with `failedAttempts === 0` and still verifies (Review Focus 3).

- [ ] **Step 2: Run, expect failures:** `npx vitest run tests/login-limits.test.ts tests/postgres.test.ts`
- [ ] **Step 3: Implement** the schema change, `npm run db:generate --workspace=@kirana/api`, the three repo methods (memory: arrays), the checks in `AuthService.requestOtp`/`verifyOtp` (wrong guess → `incrementOtpFailedAttempts`; count ≥ 5 → `OTP_LOCKED` before comparing), and the admin limiter using `recordAuthAttempt`/`countAuthAttempts` (delete `createLoginLimiter`). `loadConfig` throws `Error('JWT_SECRET must be set in production')` when `nodeEnv === 'production'` and no secret is set.
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): OTP guess/request limits and admin login limit in Postgres; JWT_SECRET required in production`

### Task 3: Admin tool: shops, members, login codes

**Files:**
- Modify: `apps/api/src/routes/admin.ts`, `apps/api/src/db/repository.ts` (+ both implementations), `apps/admin/src/api.ts`, `apps/admin/src/App.tsx` (nav item "Logins", route `#/logins`)
- Create: `apps/admin/src/pages/Logins.tsx`
- Test: extend `apps/api/tests/admin.test.ts` (or the existing admin routes test file); `apps/admin/tests/logins.test.ts` if the admin workspace tests pages the same way as others

**Interfaces:**
- Consumes: Task 1 membership rules.
- Produces:
  - `POST /api/admin/shops` `{name, gstin?, stateCode?, stateName?, gstMode?}` → shop (same defaults as today's auto-create in `verifyOtp`: state `08` Rajasthan, `REGULAR`, `INDIVIDUAL`).
  - `POST /api/admin/shops/:shopId/members` `{phone, role}` → `{userId, shopId, role}`; creates the user if missing; changing the role of an existing member updates it.
  - `DELETE /api/admin/shops/:shopId/members/:phone` → `{removed: boolean}`.
  - `GET /api/admin/shops/:shopId/members` → `[{phone, name?, role}]`.
  - `GET /api/admin/login-codes` → `[{phone, code, expiresAt, shops: string[]}]`: latest unexpired, unconsumed, not-locked code per phone, newest first.
  - Repo: `removeUserShop(userId: string, shopId: string): Promise<boolean>`, `listShopMembers(shopId: string): Promise<Array<UserShopRecord & { phone: string; name?: string }>>`, `listActiveOtps(nowIso: string): Promise<OtpCodeRecord[]>`.

- [ ] **Step 1: Write the failing route tests:** create shop → add member → that phone logs in under `members-only` with a requested code; remove member → login `NOT_A_MEMBER`; `login-codes` shows the code just requested and omits an expired one and a consumed one; every route is 401 without the admin token.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the routes, the repo methods, and `Logins.tsx`: a shop picker with members (add phone + role, remove) and a "Login codes" table that refreshes every 5 s (follow `Shops.tsx` for layout and `api.ts` for calls).
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api && npm test --workspace=@kirana/admin && npm run build:admin`. Expect PASS.
- [ ] **Step 5: Commit** `feat(admin): create shops, manage members, relay login codes`

### Task 4: CI and a Dockerfile that builds

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `Dockerfile`, `apps/api/src/server.ts` (only if the admin dist path must be configurable: `ADMIN_DIST_DIR` env, default unchanged)

**Interfaces:** none for other tasks.

- [ ] **Step 1:** Write `ci.yml`: on `push` and `pull_request`; `ubuntu-latest`; `actions/setup-node` Node 22 with npm cache; `npm ci`; `npm run typecheck`; `npm test`; `npm run lint:arch`; `npm run build:admin`; `docker build -t kiran-api:ci .` (no push).
- [ ] **Step 2:** Fix the `Dockerfile`: build stage also copies `services/`; `npm run build` already builds knowledge; also run `npm run build:admin`. The runtime stage copies `services/knowledge/{package.json,dist}` and `apps/admin/dist` so `DEFAULT_ADMIN_DIST` (`apps/api/dist/../../admin/dist` → `/app/apps/admin/dist`) resolves.
- [ ] **Step 3: Verify:** `docker build -t kiran-api:local .` if Docker is available locally; otherwise push the branch and check the Actions run is green (`gh run watch`). Then run the image with `-e NODE_ENV=production -e JWT_SECRET=x` and `curl localhost:4000/health` → `ok: true`.
- [ ] **Step 4: Commit** `ci: typecheck, tests, architecture boundaries, admin build and Docker build on every push; fix Dockerfile (knowledge, admin)`

### Task 5: Request ids, quieter logs, `/ready`

**Files:**
- Modify: `apps/api/src/server.ts` (Fastify options, error handler), `apps/api/src/routes/core.ts` (`/ready`), `apps/api/src/db/repository.ts` + both implementations (`ping`), background `console.error` sites in `apps/api/src/services/{voiceLogStore,correctionLog}.ts`, `apps/api/src/services/billing/sideEffects.ts`, `apps/api/src/db/backup.ts`; `apps/mobile/src/services/api.ts`, `apps/mobile/src/store/actions/failedNotices.ts`, `apps/mobile/src/i18n/translations.ts`
- Test: `apps/api/tests/request-id.test.ts` (new); extend `apps/mobile/tests/` failed-notice test

**Interfaces:**
- Produces: `KiranRepository.ping(): Promise<void>` (throws when the DB is unreachable); error bodies `{ error, code, message, details?, requestId }`; reply header `x-request-id`; `KiranApiError.requestId?: string` on the phone; a background logger `logBackground(error: unknown, context: Record<string, string>)` in `apps/api/src/platform/logging.ts`, used by later tasks.
- Fastify: `genReqId` takes an incoming `x-request-id` matching `/^[A-Za-z0-9_-]{8,64}$/`, else `randomUUID()`; `requestIdHeader: false` with the manual check above; pino `redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body']`.

- [ ] **Step 1: Write the failing tests:** every reply has `x-request-id`; a valid incoming id is echoed; an invalid one (`'a b'`) is replaced; a 404 `AppError` body has `requestId` equal to the header; `/ready` is 200 with the memory repo and 503 `{code:'DB_UNAVAILABLE'}` when `ping` throws (stub repo); phone: a `KiranApiError` built from a body with `requestId` keeps it, and the failure strip text ends with the `failedRef` string containing its first 8 characters.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Postgres `ping` = `SELECT 1`. Translation key `failedRef`: en `"ref {id}"`, hi `"संदर्भ {id}"`.
- [ ] **Step 4: Run** API and mobile workspace tests. Expect PASS.
- [ ] **Step 5: Commit** `feat: request ids in replies and errors, /ready checks the database, structured background logs`

### Task 6: Sentry, scrubbed

**Files:**
- Create: `apps/api/src/platform/sentry.ts`
- Modify: `apps/api/src/index.ts` (init before `buildServer`), `apps/api/src/server.ts` (capture 5xx in the error handler), `apps/api/src/platform/logging.ts` (capture in `logBackground`), `apps/api/src/config.ts` (`sentryDsn?: string` from `SENTRY_DSN`), `apps/api/package.json` (`@sentry/node`)
- Test: `apps/api/tests/sentry-scrub.test.ts` (new)

**Interfaces:**
- Produces: `initSentry(dsn: string | undefined, release?: string): boolean`, `captureServerError(error: unknown, tags: { requestId?: string; shopId?: string; route?: string }): void` (no-op when not initialised), `scrubEvent(event: Event): Event` (exported for tests, used as `beforeSend`). `beforeBreadcrumb` returns `null`.

`scrubEvent` keeps only: exception type, stack frames without `vars`, tags `requestId`/`shopId`/`route`, `user.id`. It removes `request.data`, `request.cookies`, `request.query_string`, `request.url` query part, every request header except `user-agent` and `x-request-id`, every exception `value` (message), `extra`, `contexts` other than `runtime`/`os`, and `breadcrumbs`.

- [ ] **Step 1: Write the failing test:** feed `scrubEvent` an event with a body containing `"Ramesh Sharma"`, an exception value `"party Ramesh Sharma not found"`, a URL `https://x/v1?key=SECRET`, an `authorization` header, frame `vars`, breadcrumbs; assert `JSON.stringify(result)` contains none of `Ramesh`, `SECRET`, `Bearer`, and still has the exception type and `requestId` tag. Also: `captureServerError` without init does not throw; 4xx `AppError` is never captured (spy on the capture function in the error handler).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Only 5xx and `logBackground` errors are captured.
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): Sentry error reporting (off without SENTRY_DSN), scrubbed of bodies, messages and names`

### Task 7: Blob store + Postgres voice log and correction log

**Files:**
- Create: `apps/api/src/platform/blobStore.ts`, `apps/api/src/services/voiceLogPostgres.ts`, `apps/api/src/services/correctionLogPostgres.ts`
- Modify: `apps/api/src/db/schema.ts` (tables below; migration `0012_*`), `apps/api/src/server.ts` (`createAppContext` store selection), `apps/api/src/config.ts` (`blobStore` settings), `apps/api/src/routes/admin.ts` (audio route reads through the store), `apps/api/src/services/voiceLogStore.ts` (`FileVoiceLogStore` gains `readAudio`), `services/knowledge/src/ports.ts` only if `readAudio` belongs on the port (prefer an API-side `VoiceLogStoreWithAudio` interface so the knowledge package is untouched), `apps/api/package.json` (`@aws-sdk/client-s3`)
- Test: `apps/api/tests/stores-contract.test.ts` (new): one suite run against every implementation

**Interfaces:**
- Produces:
  - `interface BlobStore { put(key: string, bytes: Uint8Array, contentType: string): Promise<void>; get(key: string): Promise<Uint8Array | null>; delete(key: string): Promise<void>; list(prefix: string): Promise<string[]>; }` with `FileBlobStore(rootDir)`, `MemoryBlobStore()`, `S3BlobStore({ endpoint, region, bucket, accessKeyId, secretAccessKey, client? })` (`client` is injectable for tests).
  - `interface VoiceLogStoreWithAudio extends VoiceLogStore { readAudio(shopId: string, id: string): Promise<Uint8Array | null>; pruneAudio(shopId: string, keep?: number): Promise<number>; }`, implemented by `FileVoiceLogStore` and `PostgresVoiceLogStore(db, blobs)`.
  - `PostgresCorrectionLogStore(db)` implements `CorrectionLogStore`.
  - Config: `BLOB_STORE` = `file` (default; root = `voiceLogDir`) | `s3` (needs `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; missing any → startup error naming it).
  - Tables: `voice_log_records(id text pk, shop_id text, created_at text, pinned boolean default false, record jsonb)`, index `(shop_id, created_at)`; `voice_log_labels(id text pk, record_id text, shop_id text, at text, label jsonb)`, index `(shop_id, record_id)`; `correction_events(id text pk, shop_id text, at text, kind text, event jsonb)`, index `(shop_id, at)`.
  - Blob keys: `voice-log/<shopId>/<recordId>.<ext>` (`extensionForMimeType`).
- Selection in `createAppContext`: repo is `PostgresRepository` → Postgres stores (with the configured blob store); otherwise today's `FileVoiceLogStore`/`FileCorrectionLogStore`. `voiceLogEnabled`/`correctionLogEnabled` still switch them off.

- [ ] **Step 1: Write the failing contract suite** (`describe.each` over file, memory-backed Postgres-on-PGlite, and for blobs also `S3BlobStore` with a fake client that keeps objects in a `Map`): append + get + list order; a label folds in on read and `attachLabel` on a missing id returns false; `list` filters by shop and `since`; correction `list` honours `from`/`to` days; blob put/get/delete/list; `pruneAudio(shop, 2)` with 3 recordings deletes the oldest unpinned blob and keeps pinned ones; admin audio route: record with audio → bytes and content type; record whose blob is missing → 404 `AUDIO_NOT_FOUND` (Review Focus 4).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the stores, schema + `npm run db:generate`, selection, and the audio route via `readAudio`. Postgres `pruneAudio` reads pinned ids from the `pinned` column (the admin pin action, if any, writes it).
- [ ] **Step 4: Run** `npm test --workspace=@kirana/api` and `npm test --workspace=@kirana/knowledge`. Expect PASS; voice-golden unchanged.
- [ ] **Step 5: Commit** `feat(api): voice and correction logs in Postgres, audio in a blob store (disk or Spaces)`

### Task 8: `logs:import` for the existing files

**Files:**
- Create: `apps/api/scripts/import-logs.ts`
- Modify: root `package.json` (`"logs:import": "npm run build --workspace=@kirana/shared --workspace=@kirana/knowledge && npx tsx apps/api/scripts/import-logs.ts"`)
- Test: `apps/api/tests/import-logs.test.ts`

**Interfaces:**
- Consumes: `FileVoiceLogStore`, `PostgresVoiceLogStore`, `FileCorrectionLogStore`, `PostgresCorrectionLogStore`, `BlobStore` from Task 7.
- Produces: `importLogs(params: { voiceLogDir?: string; correctionsDir?: string; target: { voice: VoiceLogStoreWithAudio; corrections: CorrectionLogStore }; source?: ... }): Promise<{ records: number; labels: number; audio: number; pinned: number; corrections: number; skipped: number }>`. CLI: `npm run logs:import -- --voice-log data/voice-log --corrections data/corrections` (target from `DATABASE_URL` + blob env), prints the counts.

- [ ] **Step 1: Write the failing test:** a temp dir with 2 shops' JSONL records, a label, `pinned.json`, one audio file, one correction file → import into PGlite + `MemoryBlobStore`: counts match, audio bytes equal, pinned flag set; a **second run** imports 0 and reports the rest as skipped; a record whose audio file is missing is imported without audio (and counted).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** (idempotent by record/label/correction id: skip ids already present).
- [ ] **Step 4: Run** the test. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): logs:import moves file voice/correction logs into Postgres and the blob store`

### Task 9: `db:copy` (PGlite → Postgres)

**Files:**
- Create: `apps/api/scripts/db-copy.ts`, `apps/api/src/db/copy.ts`
- Modify: root `package.json` (`"db:copy": "npm run build --workspace=@kirana/shared --workspace=@kirana/tally-xml --workspace=@kirana/knowledge && npx tsx apps/api/scripts/db-copy.ts"`)
- Test: `apps/api/tests/db-copy.test.ts`

**Interfaces:**
- Produces: `copyDatabase(params: { from: string; to: string; batchSize?: number }): Promise<Array<{ table: string; source: number; target: number }>>`. Both URLs accept `file:<dir>` (PGlite) or a Postgres URL. It runs migrations on the target, throws `Error('Target already has shops; refusing to copy')` if `shops` has any row, copies every table in `schema.ts` in foreign-key order (parents first) in batches inside one target transaction, then compares per-table counts and throws listing any table whose counts differ. CLI: `npm run db:copy -- --from file:./data/kiran-db --to <url>`, prints the table.

- [ ] **Step 1: Write the failing tests:** seed a PGlite source with the demo shop + one billed invoice + one voice record + one correction → copy to a fresh PGlite target → every count equal and an invoice reads back identical through `PostgresRepository`; copying into a target that already has a shop throws **before** inserting anything (target counts unchanged) (Review Focus 5); a table added to `schema.ts` but missing from the copy order fails a guard test that compares the order list with the schema's exported tables.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): db:copy moves a PGlite database to Postgres with row-count checks`

### Task 10: Deploy config, runbook, docs

**Files:**
- Modify: `.do/app.yaml`, `docs/DEPLOY.md`, `.env.example`, `AGENTS.md` (§3 variables and commands, §4 new routes, §6 items 10 and 55 updated), `PROGRESS.md`, `docs/superpowers/specs/2026-12-02-hosting-basics-design.md` (Status line: built)

**Interfaces:** documents everything above; no code.

- [ ] **Step 1:** `.do/app.yaml`: `github.repo: akshat2604/kirana-tally`; `health_check.http_path: /ready`; env keys `LOGIN_POLICY=members-only`, `BLOB_STORE=s3`, `S3_ENDPOINT=https://blr1.digitaloceanspaces.com`, `S3_REGION=blr1`, `S3_BUCKET` (value empty), secrets with empty values: `ADMIN_PASSWORD`, `SENTRY_DSN`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Keep `instance_count: 1`, `production: false`.
- [ ] **Step 2:** `docs/DEPLOY.md`: Spaces bucket (private, **versioning on**) and keys; Sentry project + DSN; `ADMIN_PASSWORD`; adding members and relaying login codes in the admin tool; the temporary PIN warning; the switch-over runbook from the spec §5 with a blank member table (phone, role); a note that backups are skipped for now.
- [ ] **Step 3:** `.env.example` gains the new variables, commented, with dev defaults. AGENTS.md and PROGRESS.md updated (hosting basics built; next: background jobs).
- [ ] **Step 4: Verify:** `npm run typecheck && npm test` in the main checkout. Expect all workspaces PASS; report the new test count. Validate the spec with `doctl apps spec validate .do/app.yaml` if `doctl` is installed (else say it was not validated).
- [ ] **Step 5: Commit** `docs: hosting deploy config, Spaces/Sentry setup and pilot switch-over runbook`
