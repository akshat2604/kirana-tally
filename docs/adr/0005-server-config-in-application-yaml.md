# Server and script settings in `config/application*.yaml`, secrets only from the environment

**Status: proposed (2026-12-02), waiting for owner approval. Build after the `hosting-basics` branch is merged** (it edits `apps/api/src/config.ts` too).

The API and its scripts read ~28 environment variables in several places and keep ~88 named constants spread through the code, so a setting is hard to find, change per environment, or clean up. Decision (owner, 2026-12-02: server and scripts only; phone and admin later): every **operational setting** lives in one committed file set, loaded once and checked at startup, the way Spring Boot's `application.yaml` works.

- **Files** in `config/` at the repo root:
  - `application.yaml`: every setting with its default, grouped (`server`, `database`, `auth`, `gemini`, `voiceLog`, `correctionLog`, `blobStore`, `tally`, `whatsapp`, `admin`, `sentry`, `scripts`).
  - `application-development.yaml`, `application-test.yaml`, `application-production.yaml`: only what differs for that profile.
  - `application-local.yaml`: **git-ignored**, the developer's own values (including secrets on their own Mac). It replaces `.env` and `--env-file`. `config/application-local.example.yaml` is committed with placeholders.
- **Profile** = `KIRAN_PROFILE`, else `NODE_ENV` (`development` | `test` | `production`).
- **Precedence**, lowest to highest: `application.yaml` → `application-<profile>.yaml` → `application-local.yaml` (not read when the profile is `production`) → environment variables. Environment variables keep their **current names** (`DATABASE_URL`, `GEMINI_API_KEY`, …) through an explicit map in the loader, so DigitalOcean settings, CI and docs keep working unchanged.
- **Secrets are never written in a committed file.** In committed YAML a secret is only a placeholder: `apiKey: ${GEMINI_API_KEY}` (`${NAME:default}` allowed for non-secrets). A committed file that holds a literal value under a key marked secret (`jwtSecret`, `adminPassword`, `*ApiKey`, `*Token`, `*Secret`, `s3.secretAccessKey`, `sentry.dsn`) fails a test. Production secrets stay in DigitalOcean's encrypted settings.
- **One loader** in `apps/api/src/platform/config/` (YAML via the `yaml` package): merge in the order above, substitute `${…}`, validate with one zod schema that also produces the `AppConfig` type, and stop at startup with a message naming every bad or missing key. It replaces today's `loadConfig(env)`; callers keep receiving `AppConfig`. Scripts under `apps/api/scripts/` and `scripts/` call the same loader instead of reading `process.env`. A `npm run config:print` script prints the merged settings for a profile with secrets masked.
- **What moves:** operational values: ports, hosts, URLs, timeouts, retries, TTLs, rate limits, caps (recordings per shop, photo wait), file locations, model name and prices, feature switches (`voiceLog.enabled`), login policy, the temporary PIN. **What stays in code:** business rules that decide money, GST, matching or what a bill contains (GST slabs, the 0.8 match threshold, price-flag rules, pakka/kacha thresholds, invoice series): they are product rules pinned by tests, and making them change per environment could silently change bills. Moving one of those later needs its own ADR.

## Bottlenecks, idempotency, rollback

- Read once at startup; nothing per request, so no cost at 50 or 500 shops. Per-shop settings are a different thing (shop records in the database, future per-category config) and are not part of this.
- Loading is pure and repeatable: same files + same environment → same config; a test pins the merged result for each profile.
- Rollout in three commits: (1) pin today's behaviour: a test that `loadConfig` and the new loader give the same `AppConfig` for each profile and a set of environment variables; (2) switch callers to the new loader with no behaviour change; (3) move constants into the files, one group per commit. Rollback = revert; environment variables keep working at every step because they still win.

## Considered Options

- **Keep `.env` + `process.env` reads:** no single list of settings, no profiles, no validation, and secrets and non-secrets mixed in one file.
- **Secrets in the committed YAML:** rejected: anyone with the repo (and its history, forever) would hold the production keys.
- **`node-config` / `convict`:** extra dependency and its own conventions; a 100-line loader with zod matches what the code already uses.
- **Phone and admin settings too:** deferred; the phone cannot read files at run time, so its settings would be baked in at build time, a separate change.
