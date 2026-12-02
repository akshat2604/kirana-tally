# Deploying the Kiran API (DigitalOcean, Bangalore)

Target: one App Platform service (region `blr`, `basic-xxs`) built from the root `Dockerfile`, plus a managed Postgres 16 database. Spec: `.do/app.yaml`. Nothing here has been deployed yet. `.do/app.yaml` was written by hand and was **not validated with `doctl`** (it is not installed on the dev Mac); it does parse as YAML. CI builds the Docker image on every push (`.github/workflows/ci.yml`).

## 0. Where settings come from

The image ships `config/application.yaml` and `config/application-production.yaml` (never `application-local*.yaml`). On App Platform `NODE_ENV=production` selects the production profile (or set `KIRAN_PROFILE`). **Environment variables still override the files**, so everything below keeps working. Secrets (`JWT_SECRET`, `GEMINI_API_KEY`, `WHATSAPP_*`, `ADMIN_PASSWORD`, `SENTRY_DSN`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `TEMP_MASTER_OTP`) stay in the DigitalOcean encrypted settings, never in a file. Every setting is documented in `config/application.yaml`; `npm run config:print -- --profile production` shows the merged result with secrets masked.

## 0a. Background jobs

Jobs (price history, knowledge refresh, voice-log labels, correction log, nightly clean-up) run **inside the API process**; there is no second service to deploy. The `jobs` table is created by migration 0013, which applies on startup like the others. Nightly schedules (IST): price benchmarks 02:00, clean-up 03:00. Settings are the `jobs:` block of `config/application.yaml`. **Rollback:** set `JOBS_MODE=inline` and redeploy; each job then runs right after the commit that queued it (the old behaviour, no polling loop). Check dead jobs on the admin Jobs page. The migration stays in the database either way (an unused empty table is harmless). Rolling back to inline trades the automatic retries and backoff for the old run-once behaviour: a job that fails inline is retried only when the next job is queued.

## 1. One-time setup (owner)

1. Create a DigitalOcean account and add a payment method. Enable 2FA.
2. Install `doctl` and log in: `doctl auth init` (paste an API token created under API > Tokens; keep it private).
3. Push this repo to GitHub as `akshat2604/kirana-tally` (the value already in `.do/app.yaml`; change it if the repo lives elsewhere).
4. Create the app:
   `doctl apps create --spec .do/app.yaml`
   Note the app ID it prints.
5. Set the secrets in the control panel (Apps > kiran-api > Settings > App-Level Environment Variables), marking each as encrypted:
   - `JWT_SECRET`: a long random string (for example `openssl rand -hex 32`)
   - `GEMINI_API_KEY`: from Google AI Studio
   - `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`
   - `ADMIN_PASSWORD`: a long random password for the admin tool (see section 1b). Without it every `/api/admin/*` and `/admin` path is 404.
   - `SENTRY_DSN`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (sections 1a and 1c), and the plain variable `S3_BUCKET`.
   Saving the variables triggers a redeploy. In production the server **refuses to start without `JWT_SECRET`**, and with `BLOB_STORE=s3` it refuses to start if any of the five `S3_*` variables is empty.

The spec also sets `LOGIN_POLICY=members-only`, `BLOB_STORE=s3`, `S3_ENDPOINT=https://blr1.digitaloceanspaces.com` and `S3_REGION=blr1`. Keep `instance_count: 1`.

### 1a. Spaces bucket (recordings and photos)

Redeploys wipe the container disk, so recordings and photos live in DigitalOcean Spaces.
1. Control panel > Spaces Object Storage > Create a Space in region `blr1` (Bangalore). Name it, for example, `kiran-pilot-blobs`. Set `S3_BUCKET` to that name.
2. File listing: **Restrict File Listing** (private). Never make files public.
3. Open the Space > Settings > **Enable versioning**. Postgres backups do not cover Spaces, so versioning is how a deleted or overwritten recording is brought back.
4. API > Spaces Keys > Generate New Key. Put the key and secret in `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (encrypted). The secret is shown once.

### 1b. Admin tool password

Set `ADMIN_PASSWORD` (long and random, for example `openssl rand -base64 24`). The admin tool is at `https://<app-url>/admin`. Login is limited to 5 attempts per minute per address (stored in Postgres).

### 1c. Sentry (error reports)

1. Create a Sentry project (platform Node.js). Copy its DSN into `SENTRY_DSN`. Unset means errors are not reported.
2. Only server errors (5xx) and errors in background work are sent. An event holds the error name or code, stack frames without variables, request id, route and shop id. Exception messages, request bodies, headers and breadcrumbs are dropped, so no customer name, phone or transcript leaves the server.
3. Every error reply has `requestId` and an `x-request-id` header. The phone's "could not read" strip shows `ref <first 8 characters>`. Search the Runtime Logs or Sentry for that id.

## 2. Check it is alive

- Find the URL: `doctl apps list` (or the Overview page in the control panel).
- `curl https://<app-url>/health` returns OK when the process is up. `curl https://<app-url>/ready` runs a database check and returns 503 `DB_UNAVAILABLE` when Postgres is unreachable. App Platform's health check uses `/ready`.
- Migrations run on every start. Check the Runtime Logs for "Kiran API ready (PostgreSQL ...)".
- `SEED_DEMO_SHOP` is `false`, so the production database starts empty. Create the shop in the admin tool (section 2a).

## 2a. Members and login codes (admin tool)

With `LOGIN_POLICY=members-only` (the production default) a phone can log in only if the owner added it to a shop. A phone that is not a member gets `403 NOT_A_MEMBER`; a request for a code from such a phone gets the same reply as a member but no code is created. The role (`PRIMARY_COUNTER` or `READ_ONLY_STAFF`) comes from the membership, not from the app. A phone may request 5 codes per hour, and a code is burnt after 5 wrong guesses.

1. Open `https://<app-url>/admin`, log in with `ADMIN_PASSWORD`, go to **Logins**.
2. Create the shop (name, optional GSTIN, state, GST mode) if it does not exist. Pick it.
3. Add each member: phone and role. Remove a member with the remove button (that phone can no longer log in).
4. To let a shopkeeper in: they request a code in the app; the Logins page lists the latest unexpired, unused code per phone (refreshes every 5 seconds). Read it to them on a call. Codes are shown only there, never logged.

**Temporary PIN warning:** the fixed PIN (`TEMP_MASTER_OTP` in the environment, `auth.tempMasterOtp`; unset means no PIN) logs in any phone **that is a member** with no code, in production too, never expires and is not limited. Under members-only it cannot open a shop for a non-member. It still means anyone who knows it and a member's phone number can log in, so do not share it. It is removed when WhatsApp OTP lands (AGENTS.md section 6 item 55).

## 3. Point WhatsApp at the API

In the Meta app dashboard (WhatsApp > Configuration):
- Callback URL: `https://<app-url>/webhooks/whatsapp`
- Verify token: the same value as `WHATSAPP_VERIFY_TOKEN`
- Subscribe to the `messages` field.

Meta calls the URL once to verify it. If verification fails, check `WHATSAPP_VERIFY_TOKEN` and the logs.

## 4. Backups

**Skipped for now (owner decision 2026-12-02):** the pilot uses the free database tier and no backup routine is set up. The pilot shop's local PGlite folder is kept untouched for 2 weeks after the switch-over (section 8) as the fallback. The text below is for later.

- **Database:** DigitalOcean takes managed Postgres backups automatically (documented as daily, with 7-day retention). Confirm this in the database's Backups tab, because dev-tier databases may not get the same backups. `.do/app.yaml` sets `production: false` for pilot cost. If backups are not shown, switch to `production: true` and accept the higher price.
- **Restore:** in the control panel, open the database, go to Backups, pick a restore point and restore it to a new cluster. Then move `DATABASE_URL` to that cluster (update the app's `DATABASE_URL` binding) and redeploy. Test a restore before you need one.
- **Tally XML (weekly):** run the export script, which writes dated files to `./backups/<YYYY-MM-DD>/`:

  ```bash
  API_BASE_URL=https://<app-url> API_TOKEN=<token> SHOP_ID=<shop-id> \
    npx tsx scripts/backup-weekly-tally.ts
  ```

  `API_TOKEN` comes from `POST /api/auth/verify-otp`. The script only reads; it never sets `markExported`.
- **Scheduling:** a cron entry on any always-on machine works, for example Sundays at 02:00 IST (20:30 UTC Saturday):

  ```cron
  30 20 * * 6 cd /path/to/kirana-tally && API_BASE_URL=... API_TOKEN=... SHOP_ID=... npx tsx scripts/backup-weekly-tally.ts >> backups/cron.log 2>&1
  ```

  Keep the token in a file readable only by you, not in a shared crontab. A DigitalOcean scheduled job is an alternative; this is not set up in `.do/app.yaml`.
- **Email:** TODO. The script does not send the files anywhere yet. Until that is built, copy the `backups/` folder off the machine yourself.

## 5. Gemini cost logging

`GeminiService` accepts an `onUsage` hook and reports token counts and an INR estimate per call. Nothing is wired to routes and nothing is logged by default.

Price settings (`gemini.pricing` in `config/application.yaml`; these env vars still override, all optional):

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_PRICE_INPUT_PER_M_USD` | `0.10` | USD per 1M input tokens |
| `GEMINI_PRICE_OUTPUT_PER_M_USD` | `0.40` | USD per 1M output tokens |
| `USD_INR` | `84` | Exchange rate |

**These defaults are placeholders, not verified Google prices.** Before trusting cost numbers, check the current Gemini price list for the model in `GEMINI_MODEL` and set the three variables.

## 6. Redeploys and rollback

- Pushes to `main` deploy automatically (`deploy_on_push: true`).
- Rollback: in the control panel, open Deployments and redeploy an earlier one.
- Before a risky change, take a manual database backup from the database's page.

## 7. Known gaps

- Single instance, no autoscaling. Fine for 2-10 pilot shops.
- The dev-tier database may not meet production backup needs (see section 4).
- WhatsApp webhooks have not been tested against a live Meta app.
- Mobile app still points at the API URL set by hand (see AGENTS.md section 6).

## 8. Pilot switch-over runbook (one evening, after the shop closes)

Not done yet. Do it once, after a first deploy has been checked (sections 1 and 2) and the shop and its members exist in the admin tool.

### Two commands, and a warning

- `npm run db:copy -- --from file:./data/kiran-db --to <postgres-url>`: runs the migrations on the target, **refuses if the target already has any shop row**, copies every table in foreign-key order inside one transaction from one snapshot of the source, and prints source and target row counts per table. It fails and rolls back if any count differs. The source must exist (with `PG_VERSION`) and differ from the target.
- `npm run logs:import -- --voice-log data/voice-log --corrections data/corrections`: needs `DATABASE_URL` (and, for Spaces, the `BLOB_STORE` and `S3_*` variables) of the target in the environment. Copies voice records, labels, pinned ids, audio files and correction events into the configured stores. Safe to run twice (nothing is added a second time). It prints counts; it never changes the source folders.

**The real pilot copy is a separate later step.** Run neither command against `data/` until then. **Stop the API first, and stop the local stable copy of the app too**: PGlite is single-process, so a running server holds the folder and a copy taken during writes is not a clean snapshot.

### Members (fill in before the switch)

Check these against the admin tool's Logins page. `db:copy` carries the existing membership rows, so phones that already log in keep working.

| Phone | Role (PRIMARY_COUNTER or READ_ONLY_STAFF) |
|---|---|
| | |
| | |
| | |
| | |

### Steps

1. On every pilot phone: Sync now. The logout guard's list of unsent work must be empty.
2. Stop the local API (and the local stable copy). Copy the PGlite folder `data/kiran-db` somewhere safe as a manual backup.
3. `db:copy` to the managed database, then `logs:import` to Postgres and Spaces.
4. In the admin tool: check the shop and its members against the table above.
5. On each phone: change the server URL to the hosted one, log in with a relayed code, and check that today's bills and udhaar match.
6. Keep the local folder untouched for 2 weeks as a fallback.
