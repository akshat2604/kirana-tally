# Deploying the Kiran API (DigitalOcean, Bangalore)

Target: one App Platform service (region `blr`, `basic-xxs`) built from the root `Dockerfile`, plus a managed Postgres 16 database. Spec: `.do/app.yaml`. Nothing here has been deployed yet.

## 1. One-time setup (owner)

1. Create a DigitalOcean account and add a payment method. Enable 2FA.
2. Install `doctl` and log in: `doctl auth init` (paste an API token created under API > Tokens; keep it private).
3. Push this repo to GitHub, then set `github.repo` in `.do/app.yaml` to `OWNER/REPO` (it is a placeholder now).
4. Create the app:
   `doctl apps create --spec .do/app.yaml`
   Note the app ID it prints.
5. Set the secrets in the control panel (Apps > kiran-api > Settings > App-Level Environment Variables), marking each as encrypted:
   - `JWT_SECRET`: a long random string (for example `openssl rand -hex 32`)
   - `GEMINI_API_KEY`: from Google AI Studio
   - `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`
   Saving the variables triggers a redeploy.

## 2. Check it is alive

- Find the URL: `doctl apps list` (or the Overview page in the control panel).
- `curl https://<app-url>/health` should return OK.
- Migrations run on every start. Check the Runtime Logs for "Kiran API ready (PostgreSQL ...)".
- `SEED_DEMO_SHOP` is `false`, so the production database starts empty. Create the shop through the app.

## 3. Point WhatsApp at the API

In the Meta app dashboard (WhatsApp > Configuration):
- Callback URL: `https://<app-url>/webhooks/whatsapp`
- Verify token: the same value as `WHATSAPP_VERIFY_TOKEN`
- Subscribe to the `messages` field.

Meta calls the URL once to verify it. If verification fails, check `WHATSAPP_VERIFY_TOKEN` and the logs.

## 4. Backups

- **Database:** DigitalOcean takes managed Postgres backups automatically (documented as daily, with 7-day retention). Confirm this in the database's Backups tab, because dev-tier databases may not get the same backups. `.do/app.yaml` sets `production: false` for pilot cost. If backups are not shown, switch to `production: true` and accept the higher price.
- **Restore:** in the control panel, open the database, go to Backups, pick a restore point and restore it to a new cluster. Then move `DATABASE_URL` to that cluster (update the app's `DATABASE_URL` binding) and redeploy. Test a restore before you need one.
- **Tally XML (weekly):** run the export script, which writes dated files to `./backups/<YYYY-MM-DD>/`:

  ```bash
  API_BASE_URL=https://<app-url> API_TOKEN=<token> SHOP_ID=<shop-id> \
    node scripts/backup-weekly-tally.mjs
  ```

  `API_TOKEN` comes from `POST /api/auth/verify-otp`. The script only reads; it never sets `markExported`.
- **Scheduling:** a cron entry on any always-on machine works, for example Sundays at 02:00 IST (20:30 UTC Saturday):

  ```cron
  30 20 * * 6 cd /path/to/kirana-tally && API_BASE_URL=... API_TOKEN=... SHOP_ID=... node scripts/backup-weekly-tally.mjs >> backups/cron.log 2>&1
  ```

  Keep the token in a file readable only by you, not in a shared crontab. A DigitalOcean scheduled job is an alternative; this is not set up in `.do/app.yaml`.
- **Email:** TODO. The script does not send the files anywhere yet. Until that is built, copy the `backups/` folder off the machine yourself.

## 5. Gemini cost logging

`GeminiService` accepts an `onUsage` hook and reports token counts and an INR estimate per call. Nothing is wired to routes and nothing is logged by default.

Price env vars (all optional):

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
