# Kiran — Agent Knowledge Base

Read this before touching the code. **Project history and long-term next steps: [`PROGRESS.md`](PROGRESS.md). Update it in the same commit whenever you finish a feature, change the plan or order of work, or remove something.** Latest session handover: [`docs/HANDOVER.md`](docs/HANDOVER.md). **Locked pilot plan and product decisions: [`docs/PILOT_PLAN.md`](docs/PILOT_PLAN.md).** It is the shared context for every agent (Gemini swarm workers, Claude Code, anyone else) working on **Kiran**. For hands-on testing from a shopkeeper's point of view, follow [`docs/USER_TESTING.md`](docs/USER_TESTING.md).

Last updated: 2026-12-01.

---

## 0. Scale target and architecture rules (owner, 2026-12-02)

**Scale target.** Pilot 3–4 shops now; **design for 50 shops**, and nothing may need a rewrite before **500 shops (10×)**. Per shop, plan for up to 300 bills a day (60 in the peak hour), 3,000 items, 3,000 customers, 100k bills a year, about 2 voice/photo AI calls per bill. Across 50 shops that is about 15k bills a day, ~1 bill/s and ~2 AI calls/s at peak, and ~5M bills (~50M lines) a year. One phone holds one shop's data and must stay fast with 100k bills. **Check every new query, list, sync payload, job and AI request against these numbers**: say in the plan how it behaves at 50 and at 500 shops. Anything that would break before 500 needs an ADR saying when and how it will be replaced. Do not add services, queues or caches the target does not need (no microservices, no Redis).

**Modular monolith** ([ADR 0001](docs/adr/0001-modular-monolith-with-enforced-boundaries.md)). One API, one phone app, modules that use each other only through interfaces: `packages/shared` → `packages/tally-xml` → `services/knowledge` → `apps/*`. API: routes → services/`ctx.repo` → `db/`; a domain folder under `services/` uses another only through its `index.ts`. Phone: screens/components → store → API client/sync/storage. **`npm run lint:arch` enforces this and is part of every check** (`npm run typecheck && npm test && npm run lint:arch`). Known older breaks are in `.dependency-cruiser-known-violations.json`; remove them as you touch that code (`npm run lint:arch:baseline` after fixing), never add to the list to get a new break through.

**ADR before code.** For any change to a database schema, an API route's shape, the sync protocol or background/async work, first write a short ADR in `docs/adr/` (format: the `domain-modeling` skill's ADR-FORMAT: context, decision, why; plus bottlenecks at the scale target, idempotency, and how to roll back) and **wait for the owner's approval before writing implementation code**. A design spec in `docs/superpowers/specs/` that covers these points counts, if an ADR links to it. Read the ADRs in `docs/adr/` before proposing architecture changes; do not re-litigate them without new facts.

**Words.** [`GLOSSARY.md`](GLOSSARY.md) holds the shop's words (Bill, Kacha slip, Parchi, Draft, Check, Udhaar…) and the words to avoid; use them in UI text, docs, ADRs and new code names.

**Architecture skills** (installed for Claude Code, Antigravity, Gemini CLI and Codex from `~/.agents/skills`): `improve-codebase-architecture` (audit for shallow modules), `codebase-design`, `domain-modeling` (glossary + ADRs), `grilling` (walk decisions before code), `clean-architecture`, `domain-driven-design`, `system-design` (capacity maths), `ddia-systems` (transactions, isolation, partitioning), `architecture`, `architecture-decision-records`. Use them when designing, not after.

---

## 1. What Kiran is

Kiran (named after the owner's mother, who ran the family shop) is a billing + inventory app for small Indian **kirana** shops that sits **between the shopkeeper and TallyPrime**. The shopkeeper bills on a phone in Hindi/Mewari/English; the accountant keeps using Tally. Kiran produces Tally-importable XML today (Phase 1) and will sync live with TallyPrime later (Phase 2).

Target users: the owner's father and 2–10 friendly pilot shops in Rajasthan. Many are not comfortable with computers. **Design every change for a shopkeeper at a busy counter, not for an accountant.**

### Core product rules (do not break these)

| Rule | Why |
|---|---|
| **One Primary Counter device per shop can write.** Any number of Read-Only Staff phones can only view. | Prevents conflicting edits. Enforced in `apps/api/src/services/auth.ts` and `apps/mobile/src/store/billingLogic.ts` (`assertCanWrite`). |
| **Counter and WhatsApp bills use separate invoice series**: `26-27/C-0001` (counter), `26-27/W-0001` (WhatsApp). | GST Rule 46 needs unique sequential numbers; separate series mean an offline counter phone and the WhatsApp bot can never collide. |
| **Stock and udhaar are append-only ledgers** (deltas like `-12 Pcs`, `+₹500`), never overwritten totals. | Concurrent counter + WhatsApp writes stay safe. |
| **WhatsApp/voice/photo input creates a Draft first.** Invoice number, stock deduction, and Tally outbox entry happen only when the draft is confirmed. | Lets the owner check AI guesses before anything is final. |
| **Kacha (handwritten) bill price-only lines are never silently GST-billed.** They must be tagged to an item first. | Wrong GST is worse than a slow bill. |
| **A voice order never drops a heard item.** A name not in the catalog is billed as a *new item* (`new_<slug>` id, `@kirana/shared` `provisional-item.ts`); it is saved to inventory with `gstPending: true` only when the bill is finalized, and the Tally preflight asks for its GST. Weak fuzzy matches (score < 0.8) become new items rather than wrong guesses. Shopkeepers are never asked to create items first. | The bill is a must; inventory can be corrected (rename/merge) later. |
| **No bill is finalized while any line is unverified**: new items, AI guesses (`needsCheck`), ₹0 lines, unanswered item/customer questions. Cart: Verify button; drafts: `draftVerificationChecks` (server `409 DRAFT_NEEDS_VERIFICATION`, mobile mirror in `billingLogic.ts`). New items in a draft are verified via Edit in Cart. | The owner asked that nothing guessed reaches a pakka bill. |
| **A bare generic word never silently picks a brand.** "tea", "tel", "atta" (list in `@kirana/shared` `generic-words.ts`) give a checked best guess with every matching item as a choice, unless the shop taught that exact word as an alias (then it auto-matches). Hindi/English duplicate lines from one recording are dropped (`dropCrossScriptDuplicates` in `gemini.ts`). | A shop can stock 10 teas in 5 packs; the shop's own habit is learned via aliases. |
| **Price history is append-only and advisory.** Every finalized sale line writes a `price_observations` row (after the bill commits; a failed write never fails a bill). Stats are robust (median/MAD); cross-shop stats use the median of each shop's median and are shown only with ≥ 3 shops. A voice line far from the usual price is billed but marked to check (`flagUnusualPrices` in `apps/api/src/services/priceStats.ts`). | Averages across and within shops catch AI/typo outliers without letting one shop skew them. |
| **Spoken corrections:** each voice line has `action` `ADD`/`SET`/`REMOVE`. Inside one recording the server keeps only the final state; the phone sends `currentCart` so a later recording can change or remove earlier items. | Shopkeepers recite bills and change their mind mid-way. |
| **The AI decides what was meant; the app decides money and stock.** A Gemini reply is read field by field (a bad field never drops a recording). Words no bill line used come back as `unreadText` (`voiceCoverage.ts`) and show on the Bill tab as "Not understood" rows that **block making the bill** until added as an item or dismissed. Rates carry `rateUnit`; the server trusts AI fields over phrase patterns. No customer list, GSTIN or price is sent to the AI. A new item's GST is asked at the counter (`gstNeedsPick`), never a silent 5%. | Nothing heard is lost, and AI arithmetic never reaches a bill. Spec: `docs/superpowers/specs/2026-11-29-voice-parser-split-design.md`. |
| **Offline first on mobile.** Bills save to local SQLite and sync later with an idempotent `clientEventId`. | Shop Wi-Fi/data is unreliable. |
| **Money is paise-exact**; grand total = taxable + CGST + SGST + IGST + round-off, exactly. | GST compliance and Tally import balance (`0.00` difference). |
| Every finalized invoice/receipt/master writes a `tally_sync_outbox` row with a deterministic `GUID`/`REMOTEID`. | Phase 2 connector drains this queue; re-imports are idempotent. |

### Domain vocabulary

- **Kirana** – neighbourhood grocery shop. **Kacha bill / parchi** – rough handwritten slip (prices, maybe item names). **Pakka bill** – proper GST invoice.
- **Udhaar / Khata** – customer credit ledger. **Lena (Dr)** – customer owes the shop. **Dena (Cr)** – shop owes a supplier.
- **Loose item** – sold by weight for a rupee amount ("₹50 ki cheeni" → qty computed from rate).
- **Alternate unit / pack** – e.g. `1 Box = 12 Pcs`, each with its own price; stock always deducts base units.
- **Dukaan Dictionary** – per-shop aliases (local/misspoken names like "forchun" → Fortune Oil) learned from clarifications.
- **GST modes** – `REGULAR`, `COMPOSITION`, `NON_GST`. **Tally cash mode** – `INDIVIDUAL` cash bills or `DAILY_SUMMARY` (one consolidated voucher per day per slab).

---

## 2. Repository map

Location: `~/.gemini/antigravity/scratch/kirana-tally` (npm workspaces, TypeScript everywhere, ESM).

```text
packages/shared      @kirana/shared     Zod schemas, GST engine, Indian units & rupee-weight parsing,
                                        Hindi/Mewari phonetic matching, pack pricing & price→qty
                                        inference, kacha bill reconciliation, invoice numbering
packages/tally-xml   @kirana/tally-xml  Tally master XML importer (UTF-16/UTF-8), master + voucher exporter
apps/api             @kirana/api        Fastify API, in-memory or Postgres repo, OTP/JWT auth, billing,
                                        Gemini AI parsing, WhatsApp Cloud API bot, PDF bills
apps/mobile          @kirana/mobile     Expo SDK 58 app (iOS + Android), offline store, all screens
```

Key files:

| Area | File |
|---|---|
| API composition / startup | `apps/api/src/server.ts` (`buildServer`), `apps/api/src/index.ts` |
| Core REST routes | `apps/api/src/routes/core.ts` |
| AI / WhatsApp / PDF routes | `apps/api/src/routes/{ai,whatsapp,pdf}.ts` |
| Voice/photo parsing | `apps/api/src/services/voice/` (`client.ts`, `parseVoice.ts`, `parseImage.ts`, `prompts.ts`, stages of `postProcessRawLines`, fallback parser, party, units; `gemini.ts` is a 6-line barrel) |
| Billing service | `apps/api/src/services/billing/` (`billing.ts` is wiring) |
| WhatsApp bot | `apps/api/src/services/whatsapp/` (handlers, messages, transport; `whatsapp.ts` is a barrel) |
| Service contracts & types | `apps/api/src/types.ts` |
| Repository interface | `apps/api/src/db/repository.ts` (memory + postgres implementations) |
| Demo seed (API) | `apps/api/src/db/seed.ts` (+ mock Tally masters: `apps/api/src/services/tallyMasterSource.ts`) |
| Mobile entry & navigation | `apps/mobile/App.tsx` (tab switch, no router library) |
| Mobile screens | `apps/mobile/src/screens/*.tsx` (+ shared primitives in `ui.tsx`) |
| Mobile state / actions | `apps/mobile/src/store/{actions,hooks}/` (`useKiranStore.ts` is 117-line KiranProvider wiring) |
| Mobile pure billing logic | `apps/mobile/src/store/billing/*.ts` (`billingLogic.ts` re-exports them; testable without React Native) |
| Mobile offline demo data | `apps/mobile/src/data/demoShop.ts` |
| Hindi/English strings | `apps/mobile/src/i18n/translations.ts` (add every new string to **both** `en` and `hi`) |

---

## 3. Environment & commands

Node 22 is installed via Homebrew (`/opt/homebrew/bin/node`). A second copy at `.tools/node` is leftover from the swarm bootstrap and is not needed.

```bash
cd ~/.gemini/antigravity/scratch/kirana-tally
npm install
npm run typecheck          # all 4 workspaces (builds shared + tally-xml first)
npm test                   # all 4 workspaces
npm run dev:api            # API on http://localhost:4000 (in-memory demo shop)
npm run dev:mobile         # Expo dev server (QR code for Expo Go / simulators)
npm run generate:sample-xml
npm run build:admin        # builds apps/admin; the API serves it at /admin when ADMIN_PASSWORD is set
npm run admin:local        # builds everything + admin, starts the API with .env (ADMIN_PASSWORD, DATABASE_URL=file:../../data/kiran-db, GEMINI_API_KEY); open http://localhost:4000/admin
npm run db:copy -- --from file:./data/kiran-db --to <postgres-url>   # one-time move of a PGlite database to Postgres (target must hold no shop; stop the API first)
npm run logs:import -- --voice-log <dir> --corrections <dir>   # copy voice/correction logs into the configured stores (needs DATABASE_URL; idempotent)
npm run replay:pull -- [--mask]   # admin reviews -> confirmed replay cases (needs DATABASE_URL=file:...)
npm run replay:live -- --live-only  # replay cases marked live against Gemini
npm run tally:import-history -- --shop <id> <Master.xml> <Transactions.xml>  # one-time import of a shop's Tally parties, items, rates and sales history (UTF-16 XML)
npm run kacha:score -- --shop <id> <Transactions.xml>  # score practice bills against real Tally bills (line accuracy, exact-bill rate)
```

**Always run `npm run typecheck && npm test && npm run lint:arch` before saying work is done.** Current baseline: 135 shared + 52 tally-xml + 35 knowledge + 28 admin + 664 api + 624 mobile = **1538 tests** (fewer in sandbox: 16 loopback tests in `admin-store`, `postgres`, `knowledge`, `tally-live` fail with `connect EPERM 127.0.0.1` unless outside sandbox).

Single workspace: `npm test --workspace=@kirana/api`, `npx tsc --noEmit` inside a workspace.

### Configuration

Without any env vars the API runs in **zero-config demo mode**: in-memory repository, seeded demo shop, deterministic text parser instead of Gemini, WhatsApp disabled.

The API does **not** auto-load `.env`. To use one:

```bash
cp .env.example .env    # then edit; never commit .env
cd apps/api && npx tsx --env-file=../../.env src/index.ts
```

**Admin tool:** set `ADMIN_PASSWORD` (without it every `/api/admin/*` and `/admin` path is 404), run `npm run build:admin`, open `http://localhost:4000/admin`. `DATABASE_URL=file:<dir>` stores everything in PGlite on disk (path is relative to the process cwd; `data/kiran-db/` is git-ignored). Admin routes: login, overview, recordings (+audio, review), knowledge changes (undo / decide), shops, members and login codes (Logins page); code in `apps/api/src/routes/admin.ts`.

**Postgres mode:** set `DATABASE_URL`. On startup the API applies the SQL migrations in `apps/api/drizzle/` (creating tables on an empty database) and, if `SEED_DEMO_SHOP=true`, seeds the demo shop once. After changing `apps/api/src/db/schema.ts`, run `npm run db:generate --workspace=@kirana/api` and commit the new migration. `apps/api/tests/postgres.test.ts` runs the Postgres repository against an in-process PGlite database.

**iOS Simulator:** Xcode 27 renamed Simulator.app to DeviceHub; Expo SDK 58's CLI handles this (SDK 52's did not). Voice recording uses `expo-audio` (`expo-av` was removed from the SDK); file access uses `expo-file-system/legacy`.

Variables: `PORT` (4000), `HOST`, `NODE_ENV`, `DATABASE_URL`, `SEED_DEMO_SHOP`, `JWT_SECRET`, `JWT_EXPIRES_IN_SECONDS`, `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `LOGIN_POLICY` (`members-only` default in production, `open` otherwise), `ADMIN_PASSWORD`, `SENTRY_DSN` (off when unset), `BLOB_STORE` (`file` default or `s3`; `s3` needs `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`). In production the server refuses to start without `JWT_SECRET`. In non-production, `POST /api/auth/request-otp` returns `devOtp` in the response so testers can log in without SMS.

---

## 4. API surface

All shop routes need `Authorization: Bearer <token>` from `verify-otp`. Read routes allow both roles; write routes need the active `PRIMARY_COUNTER` device (staff get `403 READ_ONLY_STAFF_FORBIDDEN`). Errors are `{ error, code, message, details? }`; bad input returns `400 VALIDATION_ERROR`.

| Method | Path | Role |
|---|---|---|
| GET | `/health` | none |
| GET | `/ready` (database check via `repo.ping()`; 503 `DB_UNAVAILABLE`; App Platform health check) | none |
| POST | `/api/admin/shops` | admin |
| GET / POST | `/api/admin/shops/:shopId/members` `{phone, role}` | admin |
| DELETE | `/api/admin/shops/:shopId/members/:phone` | admin |
| GET | `/api/admin/login-codes` (latest live OTP per phone, shop names) | admin |

Every reply carries `x-request-id`; error bodies also carry `requestId`. Under `LOGIN_POLICY=members-only`, `verify-otp` returns `403 NOT_A_MEMBER` / `SHOP_ACCESS_DENIED` and the role comes from the membership; `OTP_LOCKED` after 5 wrong guesses, `TOO_MANY_OTP_REQUESTS` after 5 requests/hour.

| POST | `/api/auth/request-otp` `{phone}` → `{devOtp?}` | none |
| POST | `/api/auth/verify-otp` `{phone, otp, deviceId?, role?, shopId?}` → `{token, shop, ...}` | none |
| GET | `/api/auth/me` | any |
| GET / PATCH | `/api/shops/:shopId` | read / write |
| GET / POST | `/api/shops/:shopId/items` (`?search=`) | read / write |
| GET / PATCH | `/api/shops/:shopId/items/:itemId` | read / write |
| POST | `/api/shops/:shopId/items/:itemId/aliases` `{alias}` | write |
| POST | `/api/shops/:shopId/items/merge` `{primaryId, duplicateId}` | write |
| (same five) | `/api/shops/:shopId/parties…` | |
| POST | `/api/shops/:shopId/sync/counter` `{invoices:[{clientEventId, invoiceDate, lines, …}]}` | write |
| GET | `/api/shops/:shopId/invoices`, `/invoices/:invoiceId` | read |
| GET | `/api/shops/:shopId/invoices/:invoiceId/pdf?format=thermal\|a4` | read |
| GET | `/api/shops/:shopId/items/:itemId/price-stats` (`{shop, crossShop}` in rupees) | read |
| GET / POST | `/api/shops/:shopId/receipts` | read / write |
| GET / POST | `/api/shops/:shopId/drafts`; GET/PATCH/DELETE `/drafts/:draftId` | read / write |
| POST | `/api/shops/:shopId/drafts/:draftId/confirm` | write |
| GET | `/api/shops/:shopId/drafts/:draftId/kacha-pdf` | read |
| POST | `/api/shops/:shopId/ai/parse-voice`, `/ai/parse-image` (JSON base64 or multipart) | write |
| POST | `/api/shops/:shopId/tally/import-masters` `{xml}` or raw XML body | write |
| GET | `/api/shops/:shopId/tally/preflight` (`{ready, pendingGstItems, pendingOutboxCount}`) | read |
| GET | `/api/shops/:shopId/tally/export-masters`, `/tally/export-vouchers` (`?markExported=true` needs write) | read |
| GET | `/api/shops/:shopId/tally/outbox` | read |
| POST / GET | `/api/shops/:shopId/tally/sync` (push then pull) / `/tally/status` (`TALLY_URL`, default `http://localhost:9000`) | write / read |
| GET / POST | `/webhooks/whatsapp` (Meta verify + signed inbound messages) | Meta signature |

Invoice line shape (`InvoiceLineInputSchema` in `packages/shared/src/schemas.ts`): `itemId, itemName, qty, unit, rate, isTaxInclusive, gstSlab` required; `conversionFactor, baseUnit, baseQty, overrideLineTotal, hsnCode, tallyItemName` optional.

---

## 5. Demo data

There are **two different demo shops**. Do not confuse them.

| | API seed (`apps/api/src/db/seed.ts`) | Mobile offline demo (`apps/mobile/src/data/demoShop.ts`) |
|---|---|---|
| Used when | Logging in to a running API | Tapping **Try Offline Demo Shop** (no server) |
| Shop | Shree Ganesh Kirana & General Store, Udaipur (`shop-demo-rajasthan`), GSTIN `08ABCDE1234F1Z5` | Shree Balaji Kirana Store (`shop_demo_rj_01`) |
| Login | phone `9829012345` / `+919829012345`, OTP from `devOtp` | none |
| Items | Aashirvaad Atta 10Kg, Sugar (Loose Cheeni), Fortune Oil 1L, Lux Soap, Maggi, Tata Salt, Saras Ghee, **plus 30 mock Tally items** (Parle-G, dals, rice, tea, Surf, spices, eggs…) imported through the real Tally XML importer by `MockTallyMasterSource` | Loose Cheeni, Aashirvaad Atta, Fortune Oil 1L, Lux Soap, Maggi, Loose Moong Dal, Tata Salt, Parle-G |
| Parties | Ramesh Sharma, Suresh Sharma, Maheshwari Wholesale Traders | Ramesh Sharma, Suresh Sharma, Suresh Kirana, Shree Ganesh Wholesale |

"Suresh Sharma" vs "Suresh Kirana" exists on purpose, to test the "which Suresh?" clarification.

---

## 6. Known issues & gaps (as of 2026-11-29)

1. **Postgres tested only against PGlite**, not a real Postgres server. Fixed 2026-11-29: migrations now exist and run on startup.
2. **API URL.** Fixed 2026-11-29: the login screen's default server URL is now the Expo dev server's host on port 4000 (`src/services/defaultApiUrl.ts`), so Simulator and same-Wi-Fi phones need no typing. With an Expo tunnel or a standalone build, enter the API URL by hand. Since 2026-11-29 a saved local-network URL is also moved to the current dev host on app start (`refreshSavedApiUrl`; cloud URLs and standalone builds untouched).
3. **Android not set up on the dev Mac:** no Android SDK/emulator installed. Use Expo Go (SDK 58) on a real Android phone, or install Android Studio. (Expo upgraded 52 → 58 on 2026-11-29; iOS Simulator verified.)
4. **Voice orders need the server + `GEMINI_API_KEY`.** The phone sends the recording (m4a, base64) to `/ai/parse-voice`; items come back into the counter cart for review. Without a Gemini key the server cannot transcribe audio and the app says so; the offline demo shop can only parse typed text. (Before 2026-11-29 the recording was never sent at all.)
5. **Not verified by hand:** the six mobile screens beyond the login screen (app launches in the iOS Simulator), voice recording on a device/simulator after the expo-audio port (live Gemini parsing of an m4a via the API *is* verified), real WhatsApp webhooks, camera/mic permissions on a device.
6. **Test coverage gaps:** closed for `apps/api/tests/ai-wa-pdf.test.ts` (9/9) and `apps/mobile/tests/{sync,translations}.test.ts` (7/7) on 2026-11-29; React Native UI component rendering tests remain manual/simulator-driven.
7. `.env` is not auto-loaded (see §3).
8. **Voice bills with unknown items** (fixed 2026-11-29): previously an item not in the catalog left the cart empty ("no shop item matched"). Now it is billed as a new item; the cart shows *New item* / *Check* badges and tap-to-edit price, and blocks billing while a line is ₹0. Not yet verified by hand in the Simulator. WhatsApp drafts still ask with buttons (fill mode is off there because `pick_item` appends lines).
9. **Tally masters are mocked** (`MockTallyMasterSource`). Since 2026-11-29 a demo live bridge exists: `npm run tally:mock` (fake TallyPrime on :9000, `apps/api/src/tally/mockTallyServer.ts`), `TallyConnector` (`apps/api/src/tally/connector.ts`), `POST /tally/sync`, `GET /tally/status`; see `docs/TALLY_DEMO.md`. Gaps: never run against a real TallyPrime; mock state is in memory; `DAILY_CASH_SUMMARY` events are not pushed (they stay PENDING and block the pull); a failed batch stays PENDING as a whole. Phase 2: implement a `TallyMasterSource` that fetches the All Masters export from TallyPrime `localhost:9000` and call `importTallyMasters(repo, shop, source)`.
10. **Wave 1 of the pilot plan (2026-11-29), not yet verified by hand:** Bahi-khata look + new tabs/More screen; cart surviving an app restart (SQLite path untested, only memory storage in tests); Dockerfile fixed 2026-12-02 and built by CI (`.github/workflows/ci.yml`), never built locally (no Docker on the dev Mac); `.do/app.yaml` updated 2026-12-02 for hosting basics but never applied or validated with `doctl`; nothing is deployed yet (`docs/DEPLOY.md`); Gemini prices in `config.ts` are placeholders.
11. **WhatsApp reply-linking gaps:** a swipe-reply does not re-ask clarifications left from the first message; reply lookup scans all drafts in memory (fine for pilot, needs an index later); the app's Orders screen does not show `D-<n>` refs yet; the compact draft message prints `₹` while older bot messages print `Rs.`; Postgres columns `short_ref`/`bot_message_ids` are not exercised by `postgres.test.ts`.
12. **Every cart tap re-saves the whole snapshot** to SQLite (draft-cart persistence). Fine at pilot size; save only the draft section if it gets slow.

13. **(Superseded 2026-12-01 by item 34: a spoken unit is kept, no weight-to-pack conversion.)** **Spoken weight vs pack item** (found 2026-11-29, fixed 2026-11-29, not verified by hand): "atta 5 kilo" now bills 0.5 Bag, flagged to check (only whole packs auto-match); "20 kilo" bills 2 Bag; a non-whole result ("3 kilo") or a missing pack size is flagged as a best guess (or the shop's loose item is used). A spoken carton/bori uses the item's own alternate unit (1 Carton = 48 Pkt). "ka carton" is stripped from the item name in the fallback parser.
14. **Verify teaches an alias** (fixed 2026-11-29, not verified by hand): verifying a voice best guess in the counter cart saves the spoken word (1-3 words, not a pure number) as an alias of that item, locally and on the server (fire-and-forget). Choosing a clarification candidate already did this.
15. **Demo data names were chosen to dodge test ambiguity** (e.g. sugar M-30 is "Safed Daana"); a real shop will have more look-alike names. The demo seed also teaches "atta" as an alias of Aashirvaad 10Kg, so "atta" auto-matches it.
17. **GST 2.0 (2026-11-29):** `GST_SLABS` = 0/5/12/18/28/40 (12 and 28 only for old bills); new-item pickers use `CURRENT_GST_SLABS` 0/5/18/40; HSN table and all demo items moved to GST 2.0 rates. **Every rate needs CA confirmation before a real Tally import**, especially instant coffee (2101, maybe 18%), Maaza/Frooti (5% vs 18%), chips, lighter, broom, gud.

16. **Price history gaps:** `refreshGlobalBenchmarks` now runs after each billed sale (full scan of observations per bill; fine for pilot size, index later); the cron/schedule is still absent; WhatsApp drafts and the offline phone parser do not run the price check; the app does not show the price-stats route yet; shops have no city/district field, so cross-shop stats are not regional; purchase (cost) prices are not recorded.

18. **Customer from speech** (2026-11-29): auto-set only with a cue word (khata/udhaar/naam/ji/seth…) and a strong match; otherwise the cart shows "Customer?" chips. A bare first name with no qty is a customer suggestion on the typed/fallback path; if Gemini itself returns a person's name as an item line, that line is still created (fix in `postProcessRawLines`). A suggested customer keeps a WhatsApp draft at PENDING_CLARIFICATION.
19. **Bill PDF is made on the phone** (`apps/mobile/src/print/billHtml.ts`, expo-print); the thermal page height is fixed (164×1400pt), so very long bills may cut off and short ones leave blank paper. Not verified on a device.

20. **Voice training log** (`services/knowledge/src/voice-log`, `apps/api/src/services/voiceLogStore.ts`): on by default outside tests, writes to `data/voice-log/` (git-ignored; real customer voices). Labelled for counter bills and, since 2026-12-01, for batch/slip drafts confirmed with a `mediaRef` (`labelVoiceRecordsSafely`); WhatsApp drafts are recorded but not labelled; no retention policy yet. Export: `GET /voice-log/export` (redacted JSONL).
21. **Not-on-pakka-bill (kacha) lines** (2026-11-29, not verified on a device). Items the shop usually does not put on the GST bill (loose cheeni etc.: `StockItem.onPakkaBillByDefault`, default `defaultOnPakkaBill` = loose with 0% GST or no HSN) show in a "Not on pakka bill" section of the counter cart; the shopkeeper taps "Include in bill" to move a line up. Finalizing splits the bill: pakka lines get the C-series GST invoice; kacha lines become a `KachaSlip` (stock deducted, udhaar on CREDIT, no invoice number, **no Tally outbox row**). The server takes them as `kachaLines` on the counter sync item. **Owner decision (30 Nov 2026):** kacha sales never go to Tally. Only the items a customer receives a bill for are on the pakka bill and go to Tally. Gaps: a pakka line cannot be moved down to the kacha section (no row menu); WhatsApp/draft bills are always pakka; the server's online draft confirm did not split kacha lines (fixed 2026-12-01, see item 33).

22. **Knowledge base** (`services/knowledge/src/kb`, `reco`; `apps/api/src/services/knowledge.ts`; Tally pull via Voucher Register in `apps/api/src/tally/`): every finalized Kiran invoice counts as pakka; kacha-slip lines (price source `KACHA`) are the "not on pakka bill" signal. After each refresh an item's `onPakkaBillByDefault` is set from its own sales (unset -> filled at MEDIUM confidence, changed only at HIGH), so the cart learns which items go in "Not on pakka bill". This can overwrite an owner's manual PATCH of that flag at HIGH confidence. Recommendations (rate/GST) are served by `GET /knowledge/items` but not yet used in voice parsing or shown in the app; nothing schedules `refresh` except a Tally sync. Voucher Register parsing is not checked against a real TallyPrime.

23. **Sizes, bottles and customer tails in voice** (2026-11-29, not verified on a device): "16 mm area" keeps the size in the product name as a line with qty 1 flagged for check; "bottle/botal/बोतल" is a count word; "<name> ke khate mein" at the end of a clause (no comma) is read as the customer. Open: a combined phrase like "500 ml oil 2 bottle" still loses the 2; the quantity meaning of a size ("16 mm area" = 16 pieces? or 1 piece of 16 mm?) needs the owner's confirmation; Gemini-path sizes are not covered by these tests.

24. **Fixed 2026-11-29 (by agent, not verified on a device):** "500 ml oil 2 bottle" = 2 bottles of 500 ml oil; "rs 1000 kg kaju" = rate ₹1000 per kg; a party name Gemini returns as an item becomes a customer suggestion; offline "kaju 200" with no catalog match is a ₹200 total (was 200 pieces at ₹0); offline "ek fortune tel 2 peti" keeps the 2; sizes keep their number offline; offline typed lines carry the spoken word so Verify can teach it. **Watch:** "rs 2 kg atta" now reads as ₹2 per kg, not 2 kg; a bare number after a known non-loose item ("maggi 200") is still a quantity.

25. **Round of 2026-11-29 evening (owner answers Q1–Q10, all merged):** Pakka/Kacha class per item from Tally (on Tally ≥ 3 bills in 180 days → PAKKA; ≥ 3 sales with < 20% on Tally → KACHA; else unchanged; owner choice never overwritten; Postgres migration 0006); qty × rate = total reconciled (qty and rate win, mismatch → Check); new items flagged when > 3× or < ⅓ of the cross-shop price (no flag without a benchmark); customer cues ("<name> customer name", "party name", "naam se") and `party.spokenName` always returned; "+ New customer" chip next to candidates (weak < 0.6 dropped); "rs N kg" is a rate only with "per" or N ≥ 10; cart line shows "qty × rate = total" with tap-to-edit; one-tap mic on the Bill screen (tap to start, tap to stop and send); "Heard" text under every voice line; today's Pakka/Kacha totals in Past Bills. Gaps: offline parser shows no New-customer chip; kacha section lines do not show the maths line; sariya-type items get no price check until 3 shops sell them.

26. **Minimal Bill tab + GST approval in drafts** (2026-11-29, not verified on a device): Bill tab is one row per item (tap opens `BillItemEditor`), customer on one line, collapsed kacha line, single mic + ⌨, payment asked once in `PaymentSheet` (keeps the current mode, so a spoken udhaar is not lost), past bills via a link; search/scan/photo moved into a "+ सामान खोजें या स्कैन करें" sheet; text sizes 13/16/18/24 (`theme/typography.ts`), phone font scaling respected. Nothing-understood voice result shows a card (Speak again / Dismiss). Draft lines carry `gstSource` (ITEM/KNOWLEDGE/SUGGESTED/UNKNOWN) and `gstApproved`; confirm is blocked until non-ITEM GST is approved (`POST /drafts/:id/lines/:index/approve-gst`). Gaps: the make-bill button uses the navy secondary colour, not the accent; the post-bill success sheet (`PostBillShareModal`) was not restyled; check-row tint is hard-coded; offline approval does not clear local `gstPending`.

27. **Item editor** (2026-11-29, not verified on a device): "Close keyboard" button, sheet moves above the keyboard, price and total fill each other, typed total kept exact, price chips (usual / other shops / shop price), GST chips for new items only (catalog items show their GST read-only). New items are still saved with `gstPending`, so the Tally preflight asks once more even if GST was picked in the editor.

28. **Voice parser split** (2026-11-29/30, not verified on a device, not run against live Gemini): lenient AI reply reading, coverage check and blocking "Not understood" rows, `rateUnit` + prompt v2, 30 s voice timeout with one server retry, queued recordings stop after 3 tries (`failedAiInputs`, shown as a strip with no dismiss/retry yet), a late recording joins the open bill (ADD only, needs check; SET/REMOVE shown as notes; logout/login do not reset the bill session id), new-item GST asked, voice audio capped at 100 per shop (`pruneAudio`, pinned ids in `pinned.json`). Replay set: 15 draft cases in `apps/api/tests/voice-replay/` report scores, never fail; **the owner must correct `apps/api/tests/voice-replay/EXPECTED.md`** (the banana record's final bill differs from the draft reading), then flip cases to `confirmed`. Gaps: filler-word list untuned; rate-unit conversion only for mass/volume (pack/pcs rate with a different unit is blocked as CLARIFY); `cleanSpokenItemName` still runs on AI names; draft-line `gstSource` and provisional `gstSource` share a field name; the make-bill note rows and editor GST chips are untested in a simulator; `npm run replay:live` never run.

29. **Customers added on the phone** (fixed 2026-11-30, not verified on a device): their bills and receipts used to fail with `404 PARTY_NOT_FOUND`, and a refused bill stopped the whole sync batch. Now the phone queues new parties (`pendingParties`) and uploads them with its own id; the server creates a missing party from a bill or receipt (`services/phoneParty.ts`); a refused bill returns status `FAILED` and the rest still save. A bill or receipt waits while its party has not uploaded (so udhaar is never matched by name to someone else). Gaps: a party the server permanently refuses keeps its bills queued; aliases added before a party uploads are not queued; refused bills are not shown in the app beyond the pending count; a bill naming a party that was merged away on the server would create it again.

28. **Admin tool** (2026-11-30, not opened in a browser by the owner): Gemini prices in `config.ts` are placeholders, so AI cost is an estimate. Recording audio is fetched with the admin token as a blob (fixed 2026-11-30, not tried in a browser). Known gaps: `unreadText` is not stored in voice-log records so the detail page does not show it; knowledge rows show item ids, not names; WhatsApp parses have no voice-log record, so their AI cost counts as spend without a bill; USUAL_RATE changes have no writer yet; a rejected pakka proposal is proposed again on every refresh; `replay:pull --mask` only masks names found in `expected.party` and `modelOutput.partyText`. GST and pakka knowledge changes now wait for owner approval in the admin tool (nothing applies them automatically). `@electric-sql/pglite` is now a runtime dependency.
29. **Loose vs packet** (2026-11-30): a spoken weight/volume (Kg, ltr, ml...) no longer auto-matches a packet item unless the exact name or an alias matched; it becomes a new loose item marked Check with the packet offered. Owner confirmed (30 Nov): an exact name or alias match still wins over a spoken weight ("doodh"/"paneer" aliases keep matching their packets). **Deferred:** replay scorer accepts catalog names and seeds case customers, and replacing `CUSTOMER_n` placeholders with real names in the replay cases (queued Task 11 in `docs/superpowers/plans/2026-11-30-admin-tool.md`).

30. **Bill tab redesign, "clean ledger"** (2026-11-30, not verified in a simulator; spec `docs/superpowers/specs/2026-11-30-bill-tab-redesign.md`, mockup `docs/design/bill-tab-ledger.dc.html`): teal theme (`colors.ledger`), New bill with confirm, inline search with barcode and photo icons, flat item rows with heard text, fixed Make bill bar, WhatsApp-style type field + 64 px teal mic. Past bills moved to the More tab. Gaps: typed-order offline queueing not tried offline; the "Tap to speak" hint text was dropped (accessibility label kept); other tabs only got the colours.
31. **Product picker and clear bill** (2026-11-30, not verified on a device): in the item editor a voice line has a "Product" field. Typing or tapping it shows catalog matches (`searchCatalogItems`) and "+ Add "<name>" as new product" (`newProductForCartLine`, GST still asked). Picking an item (`chooseCatalogItemForLine`) keeps qty and the spoken price, takes the item's GST/HSN, and teaches the spoken word as an alias, as Verify does. The Bill tab shows a "Clear bill" button whenever anything is on it (including typed search/order text), and the customer card reads "Choose customer (optional)" instead of "Cash Walk-in" when none is picked.

32. **Hindi/English item search and category tags** (2026-11-30, not verified in a simulator): the Bill tab's search matches Devanagari and Latin both ways (`searchCatalogItems`, `transliterateDevanagari` + phonetic fallback under 3 hits; barcode exact). Each search row shows a subtle category emoji and label on the right (`components/bill/itemCategory.ts`, keyword-derived, nothing stored). Customer label is helptext. The empty-cart instruction line was removed (owner, 30 Nov); the mic icon stays. Gaps: brand names beyond the tested cases are unverified; no category filter yet.

34. **Spoken unit is kept** (owner decision 2026-12-01, overrides item 13; not verified on a device): "1 bori cheeni" bills qty 1 unit Bag, "atta 5 kilo" bills 5 Kg, never converted. `@kirana/shared` `unit-synonyms.ts` maps bag/bori/beg/बोरी, box/peti, dozen/darjan, pic/nag, pkt... to display names (`canonicalUnitSpelling`, `sameUnit`, `COMMON_UNITS`). A unit that is the item's own or an alternate unit behaves as before; any other unit stays on the line, conversionFactor 1, baseQty = qty, rate = spoken or (generic count words Pkt/Pcs/Bottle) the item price else 0, and the line is marked Check "unit differs from the item's unit". Same-family metric sub-units (gm on Kg) still convert. Tally export prints the item's own unit spelling when it is a synonym (line Bag, item unit Beg -> `Beg`). Bill item editor and Kacha line editor have a Unit row (chips + other-unit input; qty unchanged). Gaps: stock deduction for a differing unit uses baseQty = qty (owner checks); Check reason text is English only; saving a Kacha line clears the unit flag; alternate-unit export spelling not mapped.

38. **Round 2 design: status colours, scan bar, totals card** (2026-12-01, not verified on a device; mockups `docs/design/wallet-style/{BillV2,BatchV2,BillDetail}.dc.html`): `status` tokens (mint paid, pink udhaar, lavender in Tally, amber check) + `StatusPill`; `TotalsCard`/`totalsRows.ts` (uses `calculateGstInvoice`) on the Bill tab and bill details; Bill tab split into `components/bill/*` (hero with Cash/Udhaar pills where UPI counts as Cash, `SearchScanBar` always visible, `ScanChooser` barcode/slip photo, customer Udhaar pill); Kacha batch screen split into `components/batch/*` (hero Photo/Gallery/Bolo, filter chips, row pills, Approve all ready); `BillDetailView` for past bills. Gaps: the Practice banner was replaced by a header pill; gallery button still reads "From gallery"; the hero greeting/shop name was dropped; bill details cannot say "from slip photo/voice" (invoices store no source); totals recompute GST from stored lines so an old bill with a typed total override may show a different round-off; unused keys (greeting*, old practice banner); ScanChooser 350 ms delay and pageSheet modal untested on a device.

39. **Correction log + export** (2026-12-01, not verified on a device; spec `docs/superpowers/specs/2026-12-01-correction-log-design.md`): append-only server-side log of owner corrections (`services/correctionLog.ts`, files `data/corrections/<shopId>/<yyyy-mm>.jsonl`, git-ignored; real names, keep private; `CORRECTION_LOG=off`, `CORRECTION_LOG_DIR`; off in tests unless dir set). Kinds: PARTY_MERGED/RENAMED/ALIAS_ADDED/CREATED_ON_PHONE/NOT_DUPLICATE (new `POST /parties/not-duplicate`, phone sends it fire-and-forget), ITEM_CREATED_AT_COUNTER/RENAMED/MERGED/ALIAS_ADDED, LINE_CORRECTED / LINE_PAKKA_TOGGLED (draft confirm vs `draft.aiLines`, a new optional snapshot, migration 0010; older drafts and removed/added lines emit nothing). Admin export `GET /api/admin/export?shopId&from&to` streams JSONL (sections correction, pair, item, customer, bill) with a download panel on the admin Shops page. Gaps: the phone skips no call when offline (failure just dropped, no retry); ITEM_CREATED_AT_COUNTER and PARTY_CREATED_ON_PHONE are written inside the bill transaction so a rolled-back bill can leave an event; date ranges are UTC days; kacha slips in the export are rebuilt from ledger rows (no billed unit/overrideLineTotal); Postgres migration 0010 not run on a real server; no retention policy.

55. **TEMPORARY fixed login PIN (owner, 2026-12-02) — TO BE REMOVED.** `auth.tempMasterOtp` (env `TEMP_MASTER_OTP`, a secret placeholder in `config/application.yaml`; the value is never committed and unset means no PIN) is accepted for every phone in every environment (production too), never expires and is never used up, so the pilot can log in on a hosted server before OTP delivery exists. Anyone who knows it plus a member's phone number can log in; together with the open shop-join in `verifyOtp` (design F2) **under `LOGIN_POLICY=open` any phone can reach any shop**, so keep `LOGIN_POLICY=members-only` (built 2026-12-02, the production default: only phones added in the admin tool can log in, role from the membership; the PIN still logs in any member phone) for any public deploy, and delete the PIN and `apps/api/tests/temp-master-pin.test.ts` when WhatsApp OTP lands.
56. **API address through the Expo tunnel** (fixed 2026-12-02, not verified on a device): `npm run share` opens the Cloudflare API tunnel, then starts Expo's tunnel with `EXPO_PUBLIC_API_URL` set to it (`scripts/share.mjs`). The login default and a saved LAN or old `trycloudflare.com` address switch to it (`defaultApiUrl.ts`); a real cloud URL is never replaced. Restart `npm run share` (not just the API tunnel) to get a new address into the app.

When you fix one of these, update this list.

---
33. **Kacha -> Pakka batch** (2026-11-30/12-01, not verified on a device): a batch screen under More. The shopkeeper photographs slips (repeat camera) or dictates a bill (Bolo); each becomes a draft, and the list shows "this sitting". He fixes the checks, then approves the ready bills. **Practice mode:** outbox rows from draft confirm are `HELD_PRACTICE` until the shop is switched on with `PATCH /api/shops/:shopId {tallySendEnabled:true}` (anything but `true` is practice). Counter sync and receipts follow the same rule (`outboxStatusForShop`); the demo seed shop has `tallySendEnabled: true`. History import: `npm run tally:import-history` (see §3); scoring: `npm run kacha:score`. Tally voucher export reads the shop's Tally profile; a missing ledger shows as `TallyProfileMissingLedgerError` in the preflight. The batch line editor now verifies new items (name + GST chips, creates the catalog item) and approves non-ITEM GST (not verified on a device; the new item is not added to the phone's local list until next sync). Gaps: photo pinch-zoom is missing (the slip PDF link is shown instead); capture retry counts are kept per app session; the import's knowledge proposals are not persisted (`MemoryAdminStore`); `kacha:score` is strict on totals; mixed bills go to `genericCreditLedger`; kacha prices are not recorded on draft confirm; purchase drafts are also split; `linkTallyVoucherNumbers` counts only changed rows; `SUGGESTED_RATE` lines show the generic "unclear item" message. **Fixed 2026-12-01 (not verified on a device):** a recording was resent every ~2 s because `syncNow` wrote a stale snapshot back over removed captures; sync results now merge onto the current state (`mergeSyncedSnapshot` in `services/sync.ts`, also used by the post-bill background sync). A batch dictation with no items creates no draft (`nothingHeard: true`); Bolo/Photo buttons ignore taps while busy and Bolo shows a timer. Imported Tally names are shown cleaned (`cleanTallyDisplayName`: `X..`/dot markers and stray dots dropped; `tallyName` kept exact).
35. **First unread phrase and customer required** (2026-12-01, not verified on a device): an unread phrase said first in a voice order becomes a new-item line (`store/unreadFirst.ts`, ₹0, blocks the bill until priced or removed) instead of a Not-understood row; every such row/line shows "Use as customer" while no customer is chosen (strong match selects, else a new customer via pendingParties). Make bill with no customer opens `CustomerChoiceSheet` (choose customer or "Cash (walk-in)"; walk-in not offered for Udhaar); runs only after line checks pass. Gaps: late (queued) recordings still turn all unread words into notes; walk-in choice is screen-local.
36. **Customer rule on the Kacha batch + keyboard** (2026-12-01, not verified on a device): a batch draft with no party needs a named customer or an explicit walk-in (`DraftBill.walkIn`, migration 0009); `summarizeBatch` counts it as a check, so Approve all skips it; the row offers Cash (walk-in) (not for udhaar); approve opens `CustomerChoiceSheet`; the slip's customer field has a search box (`searchBatchCustomers`, max 8). The server's draft confirm does not enforce the customer rule (phone only). **Keyboard:** every screen/sheet with a TextInput is wrapped in `components/DismissKeyboard.tsx` (tap outside closes it) and every ScrollView/FlatList/SectionList there has `keyboardShouldPersistTaps="handled"` + `keyboardDismissMode="on-drag"`; `tests/keyboardDismiss.test.ts` enforces it for new files. Wrapped JSX was not re-indented. Check on iPhone that scrolling and first taps still work with the keyboard open.

37. **Wallet-style redesign** (2026-12-01, not verified on a device; mockups `docs/design/wallet-style/`): Poppins (`@expo-google-fonts/poppins`, loaded in App.tsx; only `ui.tsx` primitives, tab bar, Bill, Customers and Merge use it, other screens still use the system font), new `wallet` tokens, restyled tab bar (tabs stay Bill/Orders/Khata/Stock/More), Bill tab hero (today's sales = invoices plus kacha slips; Find item reveals inline search, no separate sheet), Customers grouped by village with paged SectionList and "Total udhaar to collect" (the Record Payment button and payable card are gone; tap a row with a balance to receive payment), duplicate-customer finder (`store/duplicates.ts`, dismissals in `dismissedDuplicatePairs`) with a Merge duplicates screen and by-hand merge. Gaps: old `mergeParties*` translation keys unused; no merge success toast; Hindi strings for new keys unreviewed; the ledger teal tokens still exist for leftover Bill components; the check-row circle border is hard-coded.

39. **Hotspot refactor, complete** (2026-12-01; design `docs/superpowers/specs/2026-12-01-hotspot-refactor-design.md`, handover checkpoints 11-13). Behaviour-preserving split of all 5 hotspot files to < 300 lines each: `billing.ts` (137 lines of wiring) → `apps/api/src/services/billing/`, `whatsapp.ts` (8-line barrel) → `apps/api/src/services/whatsapp/`, `gemini.ts` (6-line barrel) → `apps/api/src/services/voice/` (`client.ts`, `prompts.ts`, `parseVoice.ts`, `parseImage.ts`, stages of `postProcessRawLines`), `billingLogic.ts` (36-line barrel) → `apps/mobile/src/store/billing/`, and `useKiranStore.ts` (117-line KiranProvider wiring) → `apps/mobile/src/store/actions/` (pure state updates + 74 tests) and `apps/mobile/src/store/hooks/` (domain hooks). Phase 6 drift report in `docs/refactor/server-phone-drift.md` and identical rules moved to `@kirana/shared/shared-rules`. Golden harnesses `apps/api/tests/voice-golden*` (127/127) and `apps/mobile/tests/offline-golden*` (6/6) passed byte-for-byte. Bugs seen during moves recorded in `docs/refactor/drift-bug-list.md`.
**Kacha unknown-item fix landed:** A handwritten slip / kacha bill line whose item is not in the catalog now generates a provisional draft line when `fillUnresolvedLines` is true (`tests/kacha-unknown-item.test.ts` 6/6), unblocking `docs/FUTURE_DISCUSSIONS.md` pointer 6.
**Phase 5 simulator checklist (not verified on a device):** bill by voice, finalize, kacha slip, batch approve, receipt, merge, sync.
40. **Owner round 2026-12-01 (not verified on a device):** (a) dates are the IST calendar day (`todayIsoDate` in `@kirana/shared`, fixed +05:30); (b) the payment sheet has a Bill date row (today or the last 7 days, `components/bill/billDate.ts`); the bill number still continues the series, so a back-dated bill can have a higher number than a later-dated one (ask the CA if that matters); the server does not check the date window; (c) Bill tab rows show "qty × ₹rate" again; (d) offline "2 tea" with only weak look-alikes (< 0.8) is a new item; (e) `npm run tally:clean-names -- --shop <id> [--apply]` cleans shown names of Tally-imported customers/items still equal to their Tally name (`XX..`/`Xx..` markers now handled); the server always posts a catalog item's own `tallyName`, never the line's (the phone falls back to the shown name).
41. **Server/phone drift fixed the server way** (owner, 2026-12-01; not verified on a device): see the Resolution table in `docs/refactor/server-phone-drift.md`. New shared modules `party-rules.ts`, `spoken-text.ts`; phone `quickOrder/corrections.ts` (`applyQuickOrderToCart`) and `billing/priceCheck.ts`. Gaps: offline price check has no cross-shop fallback; the phone keeps a kacha-untagged draft check the server lacks.
42. **Bill item editor showed no fields** (fixed 2026-12-01, not verified on a device): the `DismissKeyboard` wrapper (`flex: 1`) collapsed the content-sized bottom sheet, leaving only Remove/Done. `DismissKeyboard` now takes `fill={false}` for such sheets; `tests/keyboardDismiss.test.ts` pins it for `BillItemEditor`. Other uses are full-screen and fine.
43. **Auto sync** (owner, 2026-12-01; not verified on a device): `services/autoSync.ts` + `hooks/useAutoSync.ts` sync on app open, on return to the front, and every 150 s while in front (real login only). `syncNow` is single-flight (a call during a run causes one more run) and drops its result after a logout; the after-bill sync now goes through it. The risk that a pull dropped slips saved offline is fixed in item 44.
44. **Offline kacha slips survive sync** (2026-12-01, not verified on a device): a slip saved on the phone is marked `pendingUpload`, uploaded by sync (or just before an online confirm) and kept until then. `POST /drafts` accepts a phone id `kacha_<..>_<..>`; sending it again returns the stored draft, so stock moves once. Slips saved offline before this change are not recovered. **Fixed later the same day (not verified on a device):** (a) a bill from a draft approved offline carries `draftId`; counter sync closes that draft and skips stock it already took, and the phone keeps it closed until the bill uploads; (b) a real shop's offline slip photo is a placeholder with no items (`awaitingImageId`), kept until the photo is read; deleting it also drops the queued photo. The demo shop still shows its sample. (c) "Load into cart" remembers the draft (`draftSourceId`, survives restart, dropped when the bill is emptied): billing closes it, the server gives back a slip's stock and bills the cart as edited, price-only slip lines arrive as blocking "Not understood" rows, a draft already billed from Orders is refused, and a loaded draft cannot be re-saved as a slip. Voice records of a draft billed this way are not labelled. **Open, found by reading the code:** a draft already billed elsewhere while the phone was offline still gets a second bill.
45. **Failed upload strip and photo timeout** (2026-12-01, not verified on a device): the "could not read" strip names a photo or a recording, shows the failure reason, and clears on tap or after 10 s (`actions/failedNotices.ts`; the input is kept). Photo parsing now waits 60 s (was the 12 s default). **Open:** photo/voice uploads seen failing on the phone never reached the API log (cause not confirmed; slow upload through the tunnel suspected); photos are sent at full size; a photo is sent at once only after a sync has succeeded.
46. **Orders tab is a read-only accordion** (owner, 2026-12-01; not verified on a device): every draft starts closed (`components/drafts/DraftRow.tsx`, `draftSummary.ts`): status dot, customer, `#XXXX` debug tag (last four id characters, `actions/draftRef.ts`), date, item count, checks, total. Opened: compact lines (max 8), check reasons, full id, Open in Bill, share slip, Delete (with confirm). No editing, GST approval, customer choice or transcript on this tab; that all happens on the Bill tab. Failed-upload strips: at most 5, each clears after 10 s or on tap. Bill tab shows "Reading photo…" while a slip photo is read (`components/bill/withBusy.ts`).
47. **Bill tab approval and saved draft changes** (owner, 2026-12-01; not verified on a device): GST is always shown in the item editor (chips for new items, read-only for catalog items); each row shows `GST n%` (REGULAR shops). When nothing is missing, the row's round button is a tick that approves in one tap (`billRowCanQuickApprove`; never when GST is still to be picked). A draft line whose GST was a guess opens as `GST n%?` and must be approved. A draft opened on the Bill tab is saved as it is edited (`store/draftEdits.ts`, `snapshot.draftEdits`, phone only, never sent to the server; the draft itself is untouched). Clearing the bill keeps the saved changes; billing or deleting the draft drops them. Opening a draft over an unsaved bill asks first (`openingWouldLoseBill`).
48. **Backups and logout guard** (2026-12-01). With `DATABASE_URL=file:` the API writes one backup a day to `<db folder>-backups` (or `BACKUP_DIR`), keeps 7 (`apps/api/src/db/backup.ts`); restore with `npm run db:restore -- <file> <new folder>` (a first real backup was restored and counted). Voice-log audio, correction log and Tally files under `data/` are **not** in it, and by default it is on the same disk. Logout on the phone now lists anything not sent yet (`store/unsentWork.ts`) with Cancel / Sync now / Erase and log out (not verified on a device). Open: second bill for a draft billed elsewhere while offline; no name-duplicate check on new customers/items (2 duplicate customer names in the pilot shop); cancelled drafts are never purged.
49. **Late voice reply** (2026-12-01, not verified on a device): a reply or failed request belongs to the bill on screen when it was sent (`billSessionRef`, now also renewed by opening a draft, login, demo and logout). If the bill changed, nothing is applied: the server draft is kept in Orders with unread words as blocking rows (`actions/lateVoice.ts`); a correction-only reply is dropped with a "say it again" toast. A kept draft may contain a correction of the earlier bill (toast says to check it).
50. **Photo review fixes** (2026-12-01, from a review of 7 real photos; not verified on a device): `services/voice/photoLines.ts` flags a photo line whose item name shares no word (same script, transliteration or phonetic skeleton) with its own text (Gemini had swapped a suit for a catalog saree), drops handwritten payment notes ("300/- Paid"), keeps HSN only when 4/6/8 digits; prompt says the same. ORDER/PURCHASE photos now bill unknown names as new items (`fillUnresolved`), as kacha photos did. Open: Gemini's photo `paymentMode` is not used (only `paymentCue`), so UPI/udhaar printed on a bill reads as cash; the same photo can give different lines on two reads.

51. **Merge a customer's drafts** (2026-12-01, not verified on a device; spec `docs/superpowers/specs/2026-12-01-draft-merge-design.md`, plan `docs/superpowers/plans/2026-12-01-draft-merge.md`): `POST /drafts/merge {mergedDraftId (merge_<a>_<b>), draftIds}` (`services/billing/draftMerge.ts`; 2-10 open SALES drafts of one customer, one transaction, 409 `DRAFT_MERGE_REFUSED` with `details.reason`, repeat call returns the same draft; stock stays taken only if every source was a slip, else slip stock is returned; payment Udhaar if any is udhaar; date today IST). Phone: a Khata tap opens the customer page (`components/parties/CustomerPage.tsx`: Receive payment, tick open drafts, Merge, past bills/slips view only); Orders has a By date / By customer switch (session state only). Saved Bill-tab changes are carried to the merged draft (`carryDraftEdits`). Gaps: the merged draft drops `mediaRef`/batch fields (slip readings `kachaBillResult` are merged and renumbered) (voice-log labelling does not link to it); unsynced Bill-tab edits of an original are not pushed before merging (the server merges its own copies); walk-in drafts merge on the server but are grouped under No customer on the phone and cannot be merged there; past bills list shows 50, groups not paged; offline slips cannot be merged until uploaded; Hindi strings unreviewed; no undo.
52. **Photo replay set** (2026-12-01): `apps/api/tests/photo-replay/` (5 real bills, names/phones masked, `status: draft` until the owner confirms), `npm run photo:replay -- [--runs N] [--temperature T] [--no-photo-rules]` (real Gemini, real catalog from git-ignored `data/voice-log/photo-replay-catalog.json`). Rule: change the image prompt or model only when the whole-set mean goes up. First run (3 runs each): today 0.95, without the photo rules 0.92, temperature 0 0.95 (spread 0.01 vs 0.02), so nothing changed. Open: on unmatched photo lines (Morni bills) qty and unit come back null after post-processing; one run read an item code as HSN.
53. **iPhone round 2026-12-01 (not verified on a device):** customer/add-customer/merge-duplicates modals use `SafeAreaView`; recent-customer tiles were disabled for zero balances (fixed, all open the customer page); village groups start closed and only one is open at a time (`layoutPartySections`, `collapsedExcept`, `toggleOpenGroup`; a search shows all); customer page drafts use `DraftRow` (tick box in a `leading` slot); mic start failures are classified (`components/micStartFailure.ts`): a busy audio session (e.g. during a call) retries once after 600 ms, then shows a plain message, raw text only in the log. Photo lines for unknown items keep Gemini's qty/unit/rate (`provisionalQtyFor` in parseImage.ts).
54. **Stock duplicate finder** (2026-12-01, not verified on a device): `store/itemDuplicates.ts` pairs items by same name, Devanagari/Latin, alias = name, phonetic skeleton or 2+ shared words; never pairs different sizes, different base units (unless one is `gstPending`) or two Tally items; keeps the Tally item, then more sales. Stock tab pill + modal (by-hand merge replaces the old MergeItemsModal). Gaps: "Not the same" is phone-only (no server endpoint); "2+ shared words" can suggest e.g. two Fortune oils of different kinds (owner confirms each merge); pill uses wallet colours on the older Stock screen.

## 7. Working together (multi-agent rules)

1. **Claim before you edit.** Before changing a file, check the ownership table below. If another active agent owns it, message them (or the coordinator) instead of editing.
2. **Small, verified steps.** After each change: `npm run typecheck && npm test`. Never report done with failing checks; report the failure output instead.
3. **Commit often** on the current branch with clear messages. Git history is how agents see each other's work. Never commit `.env`, `.tools/`, or `node_modules/`.
4. **Shared contracts change carefully.** `packages/shared/src/schemas.ts` and `apps/api/src/types.ts` are used by everything. Announce changes, keep fields backward compatible where possible, and rebuild (`npm run build --workspace=@kirana/shared`) so other workspaces see them.
5. **Every user-facing string goes in both `en` and `hi`** in `translations.ts`.
6. **Testers don't fix code.** Agents testing from the user's point of view file findings (see `docs/USER_TESTING.md` §5) and hand them to the owner.
7. Update §6 when you find or fix a known issue. Only the orchestrator updates the test-count baseline in §3, once at the end of a build (see the `lean-agent-builds` skill); workers never edit it.
8. **Helper agents (owner decision, 2026-11-29, after `/usage` flagged subagent cost).** Use `model: haiku` on every Agent call. Cap each brief: about 40 tool calls for a bug fix, about 80 for a feature. Read only the files the brief names. Run only the workspace tests the change touches while working; run `npm run typecheck && npm test` once, in the main checkout, after merging. Set `effort: low` only for mechanical work (renames, doc edits, test expectation updates) and only when the owner asks for it.
9. **Refactor before bolting on (owner decision, 2026-12-01).** If a new requirement fits the current design badly (it would work but leave the code messy), refactor first so this change and later ones are easy. Steps: (a) pin today's behaviour with tests covering every case the code handles, including edge cases and the rules in §1; (b) refactor with **no behaviour change**, in its own commit, keeping every test green and never editing a test's expectation to make it pass; (c) then add the feature, with tests, in a separate commit. Say in the plan or brief which step is the refactor. Hotspots as of 2026-12-01: `apps/api/src/services/gemini.ts` (~2.9k lines), `apps/mobile/src/store/billingLogic.ts` (~2.5k), `apps/mobile/src/store/useKiranStore.ts` (~2.2k), `apps/api/src/services/whatsapp.ts`, `apps/api/src/services/billing.ts`.
10. **Changing the AI (owner, 2026-12-01).** Never edit a Gemini prompt or switch model because of one bad bill. Fix it with an app-side check or a shop alias first; add the bill to the fixed test set (`apps/api/tests/photo-replay/`, `voice-replay/`); change a prompt only for a pattern seen in ≥ 3 bills that no check can catch, worded generally, and only if the whole set's score goes up with no case worse. Details and results: [`docs/AI_CHANGE_POLICY.md`](docs/AI_CHANGE_POLICY.md).

11. **A stable app is always running; merge and restart only after verification (owner, 2026-12-02).** The app the shop uses runs from a separate worktree, `../kirana-stable` (detached at the last verified commit), on port 4000 against the real `data/` folder (absolute paths: `DATABASE_URL=file:<repo>/data/kiran-db`, `VOICE_LOG_DIR`, `CORRECTION_LOG_DIR`, `BACKUP_DIR`; secrets from `<repo>/.env`). All building happens in other worktrees/branches. Never stop, restart or edit the stable copy, and never run a script that writes `data/` while it runs (PGlite is single-process). To release: the branch passes `npm run typecheck && npm test && npm run lint:arch` and CI, the owner merges, then `git -C ../kirana-stable checkout --detach <verified commit>`, `npm ci && npm run build && npm run build:admin` there, and only then restart it; if the new version fails its health check (`/health`, `/ready`), check out the previous commit and restart.

### Ownership (historical: Gemini swarm "Kiran – Milestones 2 & 3")

As of 2026-11-29 Claude Code is the single owner of all files (pilot plan decision); helper agents work in their own git worktrees and Claude Code reviews and merges. The table below is kept for history.


| Owner | Files |
|---|---|
| `api-core` | `apps/api/**` except the files below |
| `api-ai-wa-pdf` | `apps/api/src/services/{gemini,whatsapp,pdf}.ts`, `apps/api/src/routes/{ai,whatsapp,pdf}.ts`, `apps/api/tests/ai-wa-pdf.test.ts` |
| `mobile-app` | `apps/mobile/**` |
| `scaffold` | root `package.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`, `README.md` |
| `verifier` | reviews only, never edits source |
| (retired) `shared-core`, `tally-xml` | `packages/shared/**`, `packages/tally-xml/**`: ask the coordinator before editing |

Note: while the swarm was stalled on quota, Claude Code wrote `apps/api/src/{server,index}.ts`, `apps/api/src/routes/core.ts`, `apps/api/tests/core.test.ts`, `apps/mobile/App.tsx`, `apps/mobile/src/screens/*`, and `apps/mobile/tests/billingLogic.test.ts` (commit `9ac0b85`). The owning agents should **review and extend** these, not rewrite them.

### Project phases

- **Phase 1 – Milestone 1** (shared + tally-xml): done and verified.
- **Milestone 2** (API, AI, WhatsApp, PDF): code complete in memory mode; gaps listed in §6.
- **Milestone 3** (mobile app): screens built; needs hands-on testing (`docs/USER_TESTING.md`).
- **Phase 2**: Windows connector that drains `tally_sync_outbox` into TallyPrime on `localhost:9000` (push first, check the queue is empty, then pull Tally stock/party balances).
