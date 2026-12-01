# Server Config (application.yaml) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Run this only after the `hosting-basics` branch is merged into main.** Task 1 starts by re-reading `apps/api/src/config.ts` **on the merged main**: hosting basics adds `loginPolicy` (`LOGIN_POLICY`), `sentryDsn` (`SENTRY_DSN`), blob-store settings (`BLOB_STORE`, `S3_*`), Postgres-backed OTP/admin login limits and the production `JWT_SECRET` check. If what you find differs from the inventory below, the code on main wins; update the inventory in your report, not the rollout.

**Goal:** Every operational setting of the API and its scripts lives in `config/application*.yaml`, loaded once, checked at startup, with environment variables still winning and secrets only ever as `${…}` placeholders.

**Architecture:** A pure loader in `apps/api/src/platform/config/` merges `application.yaml` → `application-<profile>.yaml` → `application-local.yaml` (never in production) → mapped environment variables, substitutes `${NAME}` / `${NAME:default}`, and validates with one zod schema that yields `AppConfig`. `loadConfig(env)` keeps its signature and delegates to it, so callers do not change until they are deliberately switched.

**Tech Stack:** TypeScript (ESM), `yaml` (eemeli) for parsing, zod, vitest, tsx for scripts.

**Spec:** [`docs/adr/0005-server-config-in-application-yaml.md`](../../adr/0005-server-config-in-application-yaml.md) (approved 2026-12-02; server and scripts only).

## Global Constraints

- Rollout exactly as ADR 0005: **(1)** pin today's behaviour with an equivalence test per profile, **(2)** switch callers with **no behaviour change**, **(3)** move operational constants **one group per commit**. Steps 1–2 never change an existing test's expectation (AGENTS.md §7 rule 9).
- Profile = `KIRAN_PROFILE`, else `NODE_ENV`; values `development` | `test` | `production` (anything else → `development`, as `parseNodeEnv` does today).
- Precedence lowest → highest: `config/application.yaml` → `config/application-<profile>.yaml` → `config/application-local.yaml` (**skipped when the profile is `production`**) → environment variables (current names, via one explicit map).
- An empty or whitespace-only environment variable counts as unset (today's `cleanOptionalEnv`).
- Secrets never appear as literal values in a committed file. Secret keys: `auth.jwtSecret`, `admin.password`, `gemini.apiKey`, `whatsapp.accessToken`, `whatsapp.appSecret`, `whatsapp.verifyToken`, `blobStore.s3.accessKeyId`, `blobStore.s3.secretAccessKey`, `sentry.dsn`, `database.url`. Committed files may only hold `${NAME}` for them (dev-only fallbacks that exist today, e.g. the dev JWT secret, stay as `${JWT_SECRET:kiran-local-dev-jwt-secret-change-in-production}` in `application-development.yaml`/`application-test.yaml` only, never in the base or production file).
- Business-rule constants stay in code (list under "Stays in code" below). Moving one later needs its own ADR.
- `services/knowledge` has no environment reads and only business-rule constants: it is not touched.
- Local dev and tests need no new files: with no `application-local.yaml` and no env vars, the API behaves exactly as today (demo mode).
- Before each commit: that workspace's tests and `npm run lint:arch`; at the end `npm run typecheck && npm test && npm run lint:arch`. New code lives in `apps/api/src/platform/config/` (ADR 0001 / hosting-basics platform folder).

## Inventory

### Environment variables → YAML keys (all keep working as overrides)

| Env var | YAML key | Default (today) | Secret |
|---|---|---|---|
| `PORT` | `server.port` | `4000` | |
| `HOST` | `server.host` | `0.0.0.0` | |
| `NODE_ENV` / `KIRAN_PROFILE` | profile | `development` | |
| `DATABASE_URL` | `database.url` | unset (memory repo) | yes |
| `SEED_DEMO_SHOP` | `database.seedDemoShop` | `!database.url && profile != production` | |
| `BACKUP_DIR` | `database.backup.dir` | `<db folder>-backups` | |
| `JWT_SECRET` | `auth.jwtSecret` | dev fallback (dev/test only); required in production | yes |
| `JWT_EXPIRES_IN_SECONDS` | `auth.jwtExpiresInSeconds` | `2592000` | |
| `LOGIN_POLICY` | `auth.loginPolicy` | `members-only` in production, else `open` | |
| `GEMINI_API_KEY` | `gemini.apiKey` | unset | yes |
| `GEMINI_MODEL` | `gemini.model` | `gemini-3.5-flash-lite` | |
| `GEMINI_PRICE_INPUT_PER_M_USD` | `gemini.pricing.inputPerMillionUsd` | `0.1` | |
| `GEMINI_PRICE_OUTPUT_PER_M_USD` | `gemini.pricing.outputPerMillionUsd` | `0.4` | |
| `USD_INR` | `gemini.pricing.usdInr` | `84` | |
| `WHATSAPP_PHONE_NUMBER_ID` | `whatsapp.phoneNumberId` | unset | |
| `WHATSAPP_ACCESS_TOKEN` | `whatsapp.accessToken` | unset | yes |
| `WHATSAPP_VERIFY_TOKEN` | `whatsapp.verifyToken` | `kiran-whatsapp-verify-token` (dev/test only) | yes |
| `WHATSAPP_APP_SECRET` | `whatsapp.appSecret` | unset | yes |
| `TALLY_URL` | `tally.url` | `http://localhost:9000` | |
| `TALLY_MOCK_PORT` | `tally.mock.port` | `9000` | |
| `VOICE_LOG` | `voiceLog.enabled` | on, except profile `test` without a dir | |
| `VOICE_LOG_DIR` | `voiceLog.dir` | `<repo>/data/voice-log` | |
| `CORRECTION_LOG` | `correctionLog.enabled` | same rule as voice log | |
| `CORRECTION_LOG_DIR` | `correctionLog.dir` | `<repo>/data/corrections` | |
| `ADMIN_PASSWORD` | `admin.password` | unset (admin off) | yes |
| `SENTRY_DSN` | `sentry.dsn` | unset (off) | yes |
| `BLOB_STORE` | `blobStore.kind` | `file` | |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | `blobStore.s3.endpoint/region/bucket` | unset | |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `blobStore.s3.accessKeyId/secretAccessKey` | unset | yes |
| `PHOTO_CATALOG` (script) | `scripts.photoReplay.catalogPath` | `<voiceLog.dir>/photo-replay-catalog.json` | |
| `API_BASE_URL`, `API_TOKEN`, `SHOP_ID` (`scripts/backup-weekly-tally.mjs`) | `scripts.weeklyTallyBackup.apiBaseUrl/apiToken/shopId` | unset | `apiToken` yes |
| `INIT_CWD` (`restore-db.ts`) | not moved: set by npm, not a setting | | |
| `EXPO_PUBLIC_API_URL` (`share.mjs` → phone) | not moved: phone build-time, out of scope | | |

Hosting-basics vars not listed above (if its final code added more, e.g. `ADMIN_DIST_DIR`) are mapped the same way under the matching group.

### Operational constants that move (group → task)

| Constant (file) | YAML key | Value | Task |
|---|---|---|---|
| `OTP_TTL_MS` (`services/auth.ts`) | `auth.otp.ttlSeconds` | `600` | 6 |
| OTP wrong-guess limit, OTP requests/phone/hour (hosting-basics) | `auth.otp.maxWrongGuesses`, `auth.otp.maxRequestsPerHour` | `5`, `5` | 6 |
| `ADMIN_TOKEN_TTL_SECONDS` (`services/auth.ts`) | `admin.tokenTtlSeconds` | `43200` | 6 |
| `LOGIN_WINDOW_MS`, `LOGIN_MAX_ATTEMPTS` (`routes/admin.ts` or their hosting-basics replacement) | `admin.login.windowSeconds`, `admin.login.maxAttempts` | `60`, `5` | 6 |
| `TEMP_MASTER_OTP` (`services/auth.ts`) | `auth.tempMasterOtp` | **secret placeholder** `${TEMP_MASTER_OTP:}` (owner, 2026-12-02: the PIN lives only in the git-ignored env/local file and DO secrets, never in a committed file or in code). Unset or empty → no fixed PIN at all. Add `tempMasterOtp` to the committed-secret guard. `tests/temp-master-pin.test.ts` sets it through config overrides. Comment "TEMPORARY, remove with WhatsApp OTP" | 6 |
| `DEFAULT_GEMINI_MODEL`, `DEFAULT_GEMINI_BASE_URL` (`services/voice/client.ts`) | `gemini.model`, `gemini.baseUrl` | as today | 7 |
| `MAX_AUDIO_PER_SHOP` (`services/voiceLogStore.ts`) | `voiceLog.maxAudioPerShop` | `100` | 7 |
| `bodyLimit` (`server.ts`) | `server.bodyLimitBytes` | `26214400` | 7 |
| `MAX_BOT_MESSAGE_IDS_PER_DRAFT` (`services/whatsapp/send.ts`) | `whatsapp.maxBotMessageIdsPerDraft` | `20` | 7 |
| connector `timeoutMs ?? 15_000` (`tally/connector.ts`) | `tally.timeoutMs` | `15000` | 8 |
| `TALLY_FIRST_PULL_DAYS` (`services/knowledge.ts`) | `tally.firstPullDays` | `90` | 8 |
| `BACKUPS_TO_KEEP`, `CHECK_EVERY_MS` (`db/backup.ts`) | `database.backup.keep`, `database.backup.checkEverySeconds` | `7`, `3600` | 8 |
| `DEFAULT_ADMIN_DIST` (`server.ts`), `MIGRATIONS_FOLDER` (`db/postgres-repository.ts`) | not moved: build-layout paths, not settings | | |

### Stays in code (business rules, ADR 0005)

GST/invoice: `DRAFT_REF_COUNTER_*`, `RAW_*` enums. Matching and AI rules: `MIN_GUESS_SCORE` 0.8, `LOOSE_WINS_OVER_PACKET_SCORE`. Price rules: `priceStats.ts` `DEFAULT_DAYS`/`DEFAULT_MIN_SHOPS`/`SHOP_MIN_SAMPLES`, knowledge `DEFAULT_MIN_SHOPS`. Pakka/kacha: `KB_WINDOW_DAYS` (180), `PAKKA_MIN_TALLY_BILLS`, `KACHA_*`, `MIN_SALES_FOR_PAKKA_SHARE`, `SHOP_TRUST_TALLY_BILLS`. Draft merge 2–10. Tolerances/epsilons (`kachaScore`, `lineCorrections`, `label.ts`). Slip defaults sample counts. PDF layout sizes. Demo/mock data (`DEMO_*`, `MOCK_TALLY_COMPANY_NAME`). Redaction placeholders. IST offset.

## Review Focus

1. **`application-local.yaml` present on a production run:** must be ignored entirely, even if it sets `database.url`. Test in Task 2.
2. **A `${NAME}` placeholder whose env var is unset:** an optional key ends up absent (not `""`, not the literal `${NAME}`); a required one (production `auth.jwtSecret`) stops startup with a message naming both the key and `JWT_SECRET`. Test in Task 2.
3. **Number-looking strings:** `PORT=4000` from env and `usdInr: 84` from YAML both become numbers; `PORT=abc` or `PORT=0` fall back to the default as `parsePositiveInt` does today (no crash). Test in Task 2.
4. **Config folder from compiled code:** the loader finds `config/` from `apps/api/dist/...` as well as from `src/` and from scripts run with tsx; `KIRAN_CONFIG_DIR` overrides. The Docker image must contain `/app/config`. Test (src + dist path resolution) in Task 2; Dockerfile in Task 9.
5. **A literal secret pasted into a committed YAML file** (`jwtSecret: abc123`): fails the guard test with the file and key named. Test in Task 2.

---

### Task 1: Pin today's config (equivalence golden)

**Files:**
- Create: `apps/api/tests/config-golden.test.ts`, `apps/api/tests/config-golden/cases.ts`, `apps/api/tests/config-golden/*.json` (generated)

**Interfaces:**
- Produces: `CONFIG_CASES: Array<{ name: string; env: Record<string, string> }>` covering, for each profile (`development`, `test`, `production` + `JWT_SECRET`): no env; every variable in the inventory set; empty-string values; invalid numbers (`PORT=abc`, `PORT=0`, `USD_INR=-1`); `DATABASE_URL` set with and without `SEED_DEMO_SHOP`; `VOICE_LOG=off`; `VOICE_LOG_DIR` set under `test`; each `LOGIN_POLICY` value; production without `JWT_SECRET` (records the thrown message).

- [ ] **Step 0:** Re-read `apps/api/src/config.ts` on the merged main and reconcile the inventory (see header).
- [ ] **Step 1:** Write the test: for each case, `loadConfig(case.env)` (or the thrown error's message) serialised with sorted keys equals `config-golden/<name>.json`; a `--update` mode (env `UPDATE_GOLDEN=1`) writes the files. Path-valued defaults are normalised to repo-relative before comparing.
- [ ] **Step 2:** Generate the goldens with `UPDATE_GOLDEN=1 npx vitest run tests/config-golden.test.ts`, then run without it: PASS.
- [ ] **Step 3: Commit** `test(api): pin today's config for every profile (golden, ADR 0005 step 1)`

### Task 2: Loader and YAML files that reproduce today exactly

**Files:**
- Create: `config/application.yaml`, `config/application-development.yaml`, `config/application-test.yaml`, `config/application-production.yaml`, `config/application-local.example.yaml`; `apps/api/src/platform/config/{index,loader,schema,envMap,substitute,locate}.ts`
- Modify: `apps/api/package.json` (`yaml` dependency), `.gitignore` (`config/application-local.yaml`)
- Test: `apps/api/tests/config-loader.test.ts`, `apps/api/tests/config-secrets-guard.test.ts`

**Interfaces:**
- Consumes: `CONFIG_CASES`, goldens (Task 1).
- Produces:
  - `loadAppConfig(opts?: { env?: NodeJS.ProcessEnv; configDir?: string }): AppConfig`: pure; reads files synchronously.
  - `resolveProfile(env: NodeJS.ProcessEnv): 'development' | 'test' | 'production'`
  - `locateConfigDir(env?: NodeJS.ProcessEnv): string`: `KIRAN_CONFIG_DIR`, else walk up from `import.meta.url` to the first folder containing `config/application.yaml`.
  - `ENV_MAP: ReadonlyArray<{ env: string; path: string; secret?: boolean }>` (the inventory table, exported for `config:print` and the guard).
  - `SECRET_PATHS: ReadonlySet<string>` (from `ENV_MAP` + the Global Constraints list).
  - `substitutePlaceholders(tree: unknown, env: NodeJS.ProcessEnv): unknown`: `${NAME}` → value or removes the key when unset; `${NAME:default}` → value or `default`.
  - `AppConfigSchema` (zod) whose output type is `AppConfig` (keep `AppConfig` exported from `apps/api/src/config.ts` as `z.output<typeof AppConfigSchema>` or an identical interface).
  - Derived values (`seedDemoShop` default, `voiceLogEnabled` test rule, `loginPolicy` production default, production `JWT_SECRET` check) are computed after merging, in the loader, the same way `loadConfig` computes them today.

- [ ] **Step 1: Write the failing tests:**
  - every `CONFIG_CASES` case: `loadAppConfig({ env })` equals its golden (same normalisation as Task 1);
  - Review Focus 1: a temp config dir with `application-local.yaml` setting `database.url` → used under `development`, ignored under `production`;
  - Review Focus 2: optional placeholder unset → key absent; production without `JWT_SECRET` → throws `/auth\.jwtSecret.*JWT_SECRET/`;
  - Review Focus 3: number coercion and invalid-number fallback as listed;
  - Review Focus 4: `locateConfigDir` finds the repo `config/` when started from `apps/api/src/platform/config` and from a fake `apps/api/dist/platform/config` path; `KIRAN_CONFIG_DIR` wins;
  - precedence: base < profile < local < env, one key each;
  - guard (Review Focus 5): parse every committed `config/application*.yaml` (excluding `application-local.yaml`; the `.example` file included); every key in `SECRET_PATHS` that is present must be a string matching `^\$\{[A-Z0-9_]+(:[^}]*)?\}$`, and a `:default` part is allowed only in `application-development.yaml` / `application-test.yaml`; a fixture file with `jwtSecret: abc123` fails with the file and key in the message.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the loader and write the YAML files with exactly today's defaults (inventory table). Comments in `application.yaml` say what each group is for; secret keys appear as placeholders.
- [ ] **Step 4: Run** `npx vitest run tests/config-loader.test.ts tests/config-secrets-guard.test.ts tests/config-golden.test.ts`. Expect PASS.
- [ ] **Step 5: Commit** `feat(api): application.yaml loader with profiles, env overrides and a committed-secret guard (ADR 0005)`

### Task 3: Switch every caller to the loader (no behaviour change)

**Files:**
- Modify: `apps/api/src/config.ts` (`loadConfig(env = process.env)` becomes `return loadAppConfig({ env })`; old helpers removed or kept only if exported and used elsewhere), `apps/api/src/services/voice/client.ts` (drop `process.env` fallbacks; callers pass `apiKey`/`model` from config), `apps/api/src/db/index.ts` (`BACKUP_DIR` → `config.database.backup.dir`), `apps/api/src/tally/mockTallyServer.ts` (`TALLY_MOCK_PORT` → `loadAppConfig().tally.mock.port`), `apps/api/scripts/{replay-live,photo-replay-live}.ts` (read `gemini.apiKey`, `gemini.model`, `voiceLog.dir`, `scripts.photoReplay.catalogPath` from `loadAppConfig()`), `scripts/backup-weekly-tally.mjs` → `scripts/backup-weekly-tally.ts` run with `npx tsx` (reads `scripts.weeklyTallyBackup.*`; root `package.json` script and `docs/DEPLOY.md` cron line updated)
- Test: existing suites; add one test that `GeminiService` constructed without options no longer reads `process.env` (it uses the defaults it is given)

**Interfaces:**
- Consumes: `loadAppConfig`, `AppConfig` (Task 2).
- Produces: `AppConfig` gains nested groups only if Task 2 chose nested output; if so, `config.ts` keeps re-exporting flat accessors used today (`config.port`, `config.geminiModel`, …) until Task 6–8 move each caller. Ruling for the implementer: **keep `AppConfig` flat as today in this task**; nesting is not a goal.

- [ ] **Step 1:** Run `grep -rnE "process\.env|env\[" apps/api/src apps/api/scripts scripts` and list every hit in the report; after this task only `apps/api/src/platform/config/`, `restore-db.ts` (`INIT_CWD`) and `share.mjs` (`EXPO_PUBLIC_API_URL` passed to Expo) may remain. Add a test asserting exactly that list (grep the files in the test).
- [ ] **Step 2:** Switch the callers.
- [ ] **Step 3: Run** `npm test --workspace=@kirana/api` (goldens, voice-golden, everything): PASS with **no expectation changed**. `npm run lint:arch`: clean.
- [ ] **Step 4: Commit** `refactor(api): every server and script setting comes from the config loader (ADR 0005 step 2, no behaviour change)`

### Task 4: `npm run config:print`

**Files:**
- Create: `apps/api/scripts/config-print.ts`
- Modify: root `package.json` (`"config:print": "npx tsx apps/api/scripts/config-print.ts"`)
- Test: `apps/api/tests/config-print.test.ts`

**Interfaces:**
- Produces: `renderConfig(config: AppConfig, profile: string, sources: Record<string, 'base' | 'profile' | 'local' | 'env'>): string`: YAML text, every `SECRET_PATHS` value replaced by `'***set***'` or `'(unset)'`, each key annotated with its source as a trailing comment. CLI: `npm run config:print -- [--profile production]`.

- [ ] **Step 1: Write the failing test:** with `GEMINI_API_KEY=sk-secret` and `PORT=5000`, the output contains `port: 5000  # env`, contains `***set***` for `gemini.apiKey`, and does not contain `sk-secret` anywhere.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement** (the loader returns or exposes the per-key source map; add `loadAppConfigWithSources` if needed). **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(api): config:print shows merged settings with sources, secrets masked`

### Task 5: `application-local.yaml` replaces `.env`

**Files:**
- Modify: root `package.json` (`admin:local`: drop `--env-file=../../.env`; `photo:replay`: drop `--env-file-if-exists`; any other `--env-file` use), `scripts/share.mjs` (no `.env` reliance; still passes `EXPO_PUBLIC_API_URL` to Expo), `.gitignore` (keep `.env*` ignored for old copies), `config/application-local.example.yaml` (every secret and the usual local values as commented examples, e.g. `database.url: file:../../data/kiran-db`, `admin.password: ${ADMIN_PASSWORD}` with a note to put the real value only in the git-ignored copy)
- Delete: `.env.example` (its content moves to `config/application-local.example.yaml`)
- Create: `apps/api/scripts/env-to-local-yaml.ts` + root script `"config:from-env": "npx tsx apps/api/scripts/env-to-local-yaml.ts"`: reads an existing `.env`, writes `config/application-local.yaml` (refuses if it exists), prints which keys moved. The owner runs it once; the agent does **not** run it against the real `.env`.
- Test: `apps/api/tests/env-to-local-yaml.test.ts`

**Interfaces:**
- Produces: `envFileToLocalYaml(envText: string): { yaml: string; moved: string[]; unknown: string[] }` using `ENV_MAP`.

- [ ] **Step 1: Write the failing test:** a `.env` text with `DATABASE_URL=file:../../data/kiran-db`, `GEMINI_API_KEY="abc"`, `ADMIN_PASSWORD=x`, `FOO=1` → YAML with `database.url`, `gemini.apiKey`, `admin.password` set; `unknown` = `['FOO']`; quotes stripped; comments ignored.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement + script changes. Step 4: Run, expect PASS;** start `npm run dev:api` (no local file) and check `/health` answers, then stop it.
- [ ] **Step 5: Commit** `chore: application-local.yaml replaces .env for local runs; config:from-env helper`

### Task 6: Move auth and admin constants (ADR 0005 step 3, group 1)

**Files:**
- Modify: `config/application.yaml` (group `auth`, `admin` keys from the constants table), `apps/api/src/platform/config/schema.ts`, `apps/api/src/services/auth.ts`, `apps/api/src/routes/admin.ts` (or the hosting-basics limiter module), `apps/api/src/config.ts` (`AppConfig` gains the fields)
- Test: existing auth/admin/login tests; add `apps/api/tests/config-auth-group.test.ts`

**Interfaces:**
- Produces: `AppConfig.otpTtlSeconds`, `otpMaxWrongGuesses`, `otpMaxRequestsPerHour`, `adminTokenTtlSeconds`, `adminLoginWindowSeconds`, `adminLoginMaxAttempts`, `tempMasterOtp` (flat, matching today's style). Code reads them from the `AppConfig` it already receives (`AuthService` has `this.config`; admin routes have `ctx.config`). The constants are deleted from code. `TEMP_MASTER_OTP` stays exported from `services/auth.ts` as a deprecated alias of the default only if `tests/temp-master-pin.test.ts` imports it; that test must still pass unchanged.

- [ ] **Step 1: Write the failing test:** a config dir overriding `auth.otp.ttlSeconds: 1` makes a code expire after 1 s (fake timers); `admin.login.maxAttempts: 2` makes the 3rd admin login 429; defaults give today's numbers (goldens unchanged apart from the new keys: regenerate goldens **only** by adding the new keys, and the diff must show additions only).
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run** `npm test --workspace=@kirana/api`: PASS.
- [ ] **Step 5: Commit** `refactor(api): auth and admin limits come from config (ADR 0005 group 1)`

### Task 7: Move AI, recordings, server and WhatsApp constants (group 2)

**Files:**
- Modify: `config/application.yaml` (`gemini.model`, `gemini.baseUrl`, `voiceLog.maxAudioPerShop`, `server.bodyLimitBytes`, `whatsapp.maxBotMessageIdsPerDraft`), schema, `services/voice/client.ts`, `services/voiceLogStore.ts` (and the Postgres voice-log store from hosting basics), `server.ts`, `services/whatsapp/send.ts`
- Test: `apps/api/tests/config-ai-group.test.ts`

**Interfaces:**
- Produces: `AppConfig.geminiBaseUrl`, `voiceLogMaxAudioPerShop`, `bodyLimitBytes`, `whatsappMaxBotMessageIdsPerDraft`. Stores receive the cap through their constructor (`new FileVoiceLogStore(dir, { maxAudioPerShop })`, same for the Postgres store); `GeminiService` receives `baseUrl`.

- [ ] **Step 1: Write the failing test:** `voiceLog.maxAudioPerShop: 2` prunes to 2; `server.bodyLimitBytes: 1024` rejects a 2 KB body with 413; defaults unchanged (goldens: additions only).
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run** API tests including `voice-golden*`: PASS, goldens untouched.
- [ ] **Step 5: Commit** `refactor(api): AI, recording, body-size and WhatsApp limits come from config (ADR 0005 group 2)`

### Task 8: Move Tally and backup constants (group 3)

**Files:**
- Modify: `config/application.yaml` (`tally.timeoutMs`, `tally.firstPullDays`, `database.backup.keep`, `database.backup.checkEverySeconds`), schema, `tally/connector.ts`, `services/knowledge.ts`, `db/backup.ts`, `db/index.ts`
- Test: `apps/api/tests/config-tally-group.test.ts`

**Interfaces:**
- Produces: `AppConfig.tallyTimeoutMs`, `tallyFirstPullDays`, `backupKeep`, `backupCheckEverySeconds`. `TallyConnector` options default from config at the composition point (`createAppContext`), not by importing config inside the connector.

- [ ] **Step 1: Write the failing test:** `database.backup.keep: 2` keeps 2 backups (use `backupOnce` with a temp dir); `tally.timeoutMs: 50` aborts against a server that never answers; defaults unchanged.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run** API tests: PASS.
- [ ] **Step 5: Commit** `refactor(api): Tally timeouts and backup retention come from config (ADR 0005 group 3)`

### Task 9: Deploy and docs

**Files:**
- Modify: `Dockerfile` (copy `config/application.yaml` and `config/application-production.yaml` into `/app/config`; never `application-local*.yaml`), `.dockerignore` (create if missing: `config/application-local.yaml`, `.env*`, `data/`), `.do/app.yaml` (comment: settings come from `config/`, env vars override, secrets stay in the DO panel), `docs/DEPLOY.md`, `AGENTS.md` §3 (Configuration: files, profiles, precedence, `config:print`, `config:from-env`; the variable list points to `config/application.yaml`), `PROGRESS.md` (server config done), `docs/adr/0005-…md` (Status: built)

**Interfaces:** none.

- [ ] **Step 1:** Update the files above. In AGENTS.md replace "The API does **not** auto-load `.env`" with the new rules.
- [ ] **Step 2: Verify:** `npm run typecheck && npm test && npm run lint:arch` in the main checkout; `npm run config:print -- --profile production` with `JWT_SECRET=x` prints no secret value. Docker is not installed locally: CI's Docker build verifies the image (push the branch, `gh run watch`).
- [ ] **Step 3: Commit** `docs: config files, profiles and local settings documented; image ships config/`
