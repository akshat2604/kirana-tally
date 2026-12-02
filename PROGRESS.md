# Kiran: progress

How the project grew, where it is now, and where it is going. Replaces the old `STATUS.md`.
Detail lives elsewhere: rules and known issues in [`AGENTS.md`](AGENTS.md), pilot decisions in
[`docs/PILOT_PLAN.md`](docs/PILOT_PLAN.md), session checkpoints in [`docs/HANDOVER.md`](docs/HANDOVER.md),
open questions in [`docs/FUTURE_DISCUSSIONS.md`](docs/FUTURE_DISCUSSIONS.md).

> **Keep this file current.** Every session that finishes a feature, changes the plan or the order of
> work, or removes something updates it in the same commit: add a line to *How it grew*, move items
> in *Next steps*, and fix *Where we are now*. Keep it short; link to specs instead of copying them.

Last updated: 2026-12-02.

## How it grew

| When | What changed |
|---|---|
| 29 Nov 2026 | First commit. `@kirana/shared` (GST engine, Indian units, Hindi/Mewari matching, invoice series) and `@kirana/tally-xml` (master import, voucher export) built and verified. API (Fastify, memory/Postgres repository, OTP/JWT, billing, Gemini parsing, WhatsApp bot, PDF) and the Expo app written by a Gemini swarm, then wired up by Claude Code. |
| 29 Nov | Expo SDK 52 → 58, Postgres migrations, voice recordings actually sent to the AI, unknown spoken items billed as new items, spoken corrections (ADD/SET/REMOVE). Pilot plan locked (one shop first, Tally before WhatsApp). Wave 1: Bahi-khata look, five tabs, cart survives restart, DigitalOcean files (never built). |
| 29 Nov | Knowledge service (`services/knowledge`), voice training log, price history with cross-shop medians, pakka/kacha class per item, demo Tally bridge (fake TallyPrime, push/pull). Minimal Bill tab. ~518 tests. |
| 30 Nov | Voice parser split (AI decides meaning, app decides money; "Not understood" rows block the bill), admin tool, loose vs packet rules, Bill tab "clean ledger" redesign, product picker, Hindi/English search, customers added on the phone. |
| 1 Dec | Kacha → Pakka batch (slip photos and dictation into drafts, practice mode), real October Tally history of the pilot shop (Bhuta Pan) imported, wallet-style redesign, customer required before a bill, spoken unit kept, correction log + admin export, duplicate finders (customers, stock), draft merge, auto sync, offline slips, backups + logout guard, photo replay set. **Hotspot refactor:** the five biggest files (`gemini.ts`, `billing.ts`, `whatsapp.ts`, `billingLogic.ts`, `useKiranStore.ts`, ~10k lines) split into modules behind golden tests. ~1,380 tests. |
| 2 Dec | AI change policy written down ([`docs/AI_CHANGE_POLICY.md`](docs/AI_CHANGE_POLICY.md)): checks and aliases before prompt edits, test set judges every prompt change. Whole-system architecture review (server, phone, AI/Tally/ops). Upgrade order agreed with the owner (below). Hosting-basics design written. Temporary fixed login PIN (env only). `npm run share` gives the app today's API tunnel address. 26 stale branches deleted. |
| 2 Dec | Hosting basics built: members-only login + admin Logins page (members, login codes), OTP guess/request limits in Postgres, required JWT secret in production, CI + fixed Dockerfile, request ids + `/ready` + Sentry (scrubbed), voice/correction logs in Postgres with audio in a blob store (Spaces), `db:copy` and `logs:import`, deploy config and switch-over runbook. Not deployed yet. |
| 2 Dec | Architecture guard-rails: scale target (50 shops, no rewrite before 500) and ADR-before-code rule in AGENTS.md §0; first ADRs (`docs/adr/0001`–`0004`: modular monolith, hosting, jobs in Postgres, Tally bridge); `npm run lint:arch` (dependency-cruiser) fails on new boundary breaks, 42 older ones recorded as a baseline; architecture skills installed for Claude Code, Antigravity, Gemini CLI and Codex. Hosting-basics design approved (free DB tier, backups skipped for now) and its 10-task plan written. |
| 2 Dec | Server config (ADR 0005, branch `server-config`, built, not yet released to the stable server): settings in `config/application*.yaml` with profiles (`KIRAN_PROFILE`), git-ignored `application-local.yaml` instead of `.env`, env vars still override, `config:print` / `config:from-env`, every env read and hard-coded limit moved into one loader pinned by golden tests, the image ships `config/`. |

About 400 commits in 4 days; ~56k lines of TypeScript (shared 6.5k, tally-xml 3.6k, API 20.6k, mobile 23k, admin 1.9k, knowledge 1k) plus ~27k lines of tests.

## Where we are now (2 Dec 2026)

- **Works in code, checked by tests:** counter billing with voice/photo/typed input, kacha slips, drafts, udhaar, receipts, Tally XML export, practice-mode Tally outbox, admin tool, offline phone with sync.
- **Checked on a real phone:** only voice on the Bill tab. Everything since 30 Nov is "not verified on a device" (AGENTS.md §6).
- **Not done yet:** hosting (never deployed), a real TallyPrime connection, real Postgres server (PGlite only), OTP delivery, phone error reporting, BLE printer build.
- **Pilot shop:** Bhuta Pan, data in local PGlite (`data/kiran-db`), served by the **stable copy** (`../kirana-stable`, released 2 Dec 17:45 IST at `9004cba`: hosting basics + server config + background jobs worker, AGENTS.md §7 rule 11) through a Cloudflare tunnel; Tally sending off (practice). Pre-release folder backups: `data/kiran-db.bak-2026-12-02-pre-hosting`, `data/kiran-db.bak-2026-12-02-pre-jobs`. Voice/correction logs now go to Postgres; the older file logs under `data/` are not shown in the admin tool until `npm run logs:import` is run on them (deferred with the database copy).
- **Login:** members only on the stable app (`LOGIN_POLICY=members-only`): Bhuta Pan has one member (the counter phone). The fixed PIN (`TEMP_MASTER_OTP`, env only) works only for members. **Temporary, to be removed** when WhatsApp OTP lands (AGENTS.md §6 item 55); after ADR 0005 it is read only from the env file.

## Next steps

Target (owner, 2 Dec): **pilot with 3–4 shops, designed so 50 shops needs no rewrite.**

### Architecture upgrade, in this order

1. **Hosting basics**: design [`docs/superpowers/specs/2026-12-02-hosting-basics-design.md`](docs/superpowers/specs/2026-12-02-hosting-basics-design.md). Members-only login and admin login codes, limits on OTP guesses, CI, Dockerfile fix, request ids + Sentry + `/ready`, voice/correction logs in Postgres and audio in Spaces, `db:copy` to move the pilot shop, switch-over runbook. *Status: built 2026-12-02 (branch `hosting-basics`), not deployed yet: deploy and the pilot switch-over follow `docs/DEPLOY.md`. Plan [`docs/superpowers/plans/2026-12-02-hosting-basics.md`](docs/superpowers/plans/2026-12-02-hosting-basics.md). Next: background jobs (`docs/superpowers/specs/` jobs design).*
2. **Background jobs**: a Postgres `jobs` table that workers pick jobs from. *Status: built 2026-12-02 (branch `background-jobs`, [ADR 0003](docs/adr/0003-background-jobs-in-postgres.md), spec `docs/superpowers/specs/2026-12-02-background-jobs-design.md`), runs inside the API, `JOBS_MODE=inline` is the rollback; admin Jobs page; not yet merged, released to the stable server or run on a real Postgres. Moved: price recording and benchmarks (now at most once a minute plus nightly 02:00 IST), knowledge refresh, voice-log labels, correction log, nightly prune. Not moved yet: Tally pulls, backups, kacha price recording. Next: merge and release (AGENTS.md §7 rule 11), then piece 3. Gaps: AGENTS.md §6 item 58.*
3. **Phone storage and sync**: bills, customers, items and drafts in their own SQLite tables, read a page at a time; sync fetches only what changed since the last sync; the server lists are paged.
4. **Tally bridge**: a small program on the shop's Windows PC (on during shop hours; owner confirmed) that connects out to the server, collects the bills waiting for Tally and posts them into TallyPrime; manual XML import stays as the fallback.
5. **AI requests**: send Gemini a shortlist of likely items instead of the whole catalog; record the prompt version with every reading.

### Architecture upkeep (ongoing)

- Shrink the `lint:arch` baseline (42 on 2 Dec: 37 import cycles, mostly through the phone's `types/index.ts`, plus 5 layer breaks) whenever that code is touched; do the phone cycles before piece 3, which rewrites the phone store.
- Run the `improve-codebase-architecture` audit before each upgrade piece, on the area it touches.
- Keep [`GLOSSARY.md`](GLOSSARY.md) (written 2 Dec) current: a new shop word goes in the same commit that uses it.

### Next after hosting basics

- **Server settings in `config/application*.yaml`** with profile files, environment variables still winning, secrets only as `${…}` placeholders: [ADR 0005](docs/adr/0005-server-config-in-application-yaml.md) (server and scripts only; *approved 2 Dec, build after hosting basics merges*).

### Pilot work running alongside

- Hands-on phone check of everything since 30 Nov (AGENTS.md §6, docs/USER_TESTING.md).
- Real Tally import test into a copy of the father's company (with the accountant).
- Practice weeks on the pilot shop, then `npm run kacha:score` and switch `tallySendEnabled` on.
- Android development build (EAS APK) + 58 mm BLE printer.
- Credit notes (cancel / partial return), day close, udhaar reminder via share sheet.

### Later (long term)

- WhatsApp OTP (removes the fixed PIN), then the WhatsApp voice bot.
- Shared line rules for voice, photo, typed text and WhatsApp (`resolveLine` with per-source policies; FUTURE_DISCUSSIONS pointer 6).
- Per-shop-category config (slip conventions, abbreviations) and onboarding as re-runnable jobs (pointers 2–3).
- Customer profile page with full history (pointer 1); analytics and training data from corrections (pointer 4).
- Phone error reporting, iPhone release build, recording retention and privacy rules, regional prices, Open Food Facts for barcodes.
- Apparel / untagged-stock identity (saree question) and RFID/NFC khata cards: purpose still to decide.
- More than one server instance; database row-level security once shops are many.

## Run it

```bash
npm install
npm run typecheck && npm test        # before calling anything done
npm run dev:api                      # demo API, no keys
npm run admin:local                  # API on the local pilot database + admin tool (.env)
npm run dev:mobile                   # Expo on the same Wi-Fi
npm run share                        # API + Expo through tunnels; the app gets today's API address
npm run tally:mock                   # fake TallyPrime for the demo (docs/TALLY_DEMO.md)
```

Login: any phone with the temporary PIN (`TEMP_MASTER_OTP`) (or the on-screen code in dev). Offline: "Try Offline Demo Shop".
