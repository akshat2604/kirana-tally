# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## Checkpoint 11: Hotspot refactor, part 1 (2026-12-01, stopped at the owner's token budget)

- **What:** behaviour-preserving split of the five largest files, per AGENTS.md §7 rule 9 and the design `docs/superpowers/specs/2026-12-01-hotspot-refactor-design.md` (its Status section marks each phase).
- **Checks:** on main at `791f118`: `npm run typecheck` clean; `npm test` **1143 tests** pass (124 shared, 51 tally-xml, 35 knowledge, 24 admin, 520 api, 389 mobile).
- **Done (merged):**
  - Phase 0 safety net: coverage-v8, golden voice harness (`apps/api/tests/voice-golden*`), golden offline harness (`apps/mobile/tests/offline-golden*`), characterization tests, `docs/refactor/coverage-baseline.md`.
  - Phase 1 `billing.ts` → `services/billing/` (137-line wiring file).
  - Phase 2 `whatsapp.ts` → `services/whatsapp/` (8-line barrel).
  - Phase 3a gemini leaf modules → `services/voice/`; Phase 3b `postProcessRawLines` split into named stages. `gemini.ts` is 818 lines (was 2919).
  - Phase 4 `billingLogic.ts` → `store/billing/` (36-line barrel).
- **Not done:** Phase 3c (move `parseVoiceOrder`/`parseBillImage` + `GeminiService` out of `gemini.ts`), Phase 5 (`useKiranStore.ts`, still 2244 lines, no tests), Phase 6 (`docs/refactor/server-phone-drift.md` + moving identical server/phone copies to `@kirana/shared`). The worktrees under `.claude/worktrees/` are old or stopped worker copies; anything unmerged there is not on main. Check `git log main..<branch>` before deleting.
- **Findings (bugs seen while moving code, deliberately not fixed):** `docs/refactor/drift-bug-list.md`, grouped by phase. These need the owner's review.
- **Waiting on this refactor (session kirana-tally-13, plan in `docs/FUTURE_DISCUSSIONS.md` pointer 6):** (1) the kacha slip unknown-item fix (a slip line not in the catalog gives no draft line). It is to land as its own commit **after Phase 3c**, in `voice/parseImage.ts` + `voice/types.ts` + `routes/ai.ts`; its test is parked outside the repo. (2) The owner assigned that session the shared `resolveLine(rawLine, shopCtx, policy)` work (one rule set for voice/photo/text/WhatsApp with per-source policies), to start after Phases 3c–6. **Whoever finishes 3c and 6 must tell that session (or the owner).**
- **Next:** Phase 3c → tell kirana-tally-13 → Phase 5 → Phase 6. Same rules: move verbatim, never edit a test expectation, golden snapshots must not change.

## Checkpoint 10: Admin tool (2026-11-30)

- **Open it locally:** `npm run build:admin`, then `ADMIN_PASSWORD=<pick one> DATABASE_URL=file:./data/kiran-db SEED_DEMO_SHOP=true` with the API (`cd apps/api && npx tsx --env-file=../../.env src/index.ts`, or `npm run dev:api` with those vars exported), and browse to `http://localhost:4000/admin`. For UI work use `npm run dev --workspace=@kirana/admin` (Vite).
- **Checks:** typecheck and tests pass, 671 tests (114 shared, 31 tally-xml, 35 knowledge, 285 api, 189 mobile, 17 admin).
- **Not verified in a browser:** all admin pages, audio playback (likely 401, see AGENTS.md §6 item 28), charts.
- **Deferred:** queued Task 11 (replay scorer / real names in replay cases).

## State at Checkpoint 4 (2026-11-29 ~13:08 IST)

- **Mode:** Single-agent mode (swarm paused cleanly with zero workers killed; all workers `waiting`).
- **Checks:** `npm run typecheck` clean across all 4 workspaces; `npm run generate:sample-xml` + `xmllint --noout` passed (`XMLLINT_OK`, 6/6 vouchers `net=0.00`).
- **Tests:** **125 tests passing** in sandbox (`58` shared + `26` tally-xml + `24` api [`15` core + `9` ai-wa-pdf] + `17` mobile [`9` billingLogic + `5` sync + `3` translations]); `apps/api/tests/postgres.test.ts` (3 PGlite tests → **128 total**) requires loopback socket outside sandbox (`npm test --workspace=@kirana/api` in a regular terminal verifies migration `0001_wise_power_man.sql` too).
- **`.env`:** Present at repo root with `GEMINI_API_KEY` (git-ignored; never commit or print).

## Checkpoint 9 — Minimal Bill tab, GST approval in drafts (2026-11-29, night)

- **Checks:** `npm run typecheck && npm test` pass on main, **518 tests** (113 shared, 31 tally-xml, 35 knowledge, 181 api, 158 mobile). No open worktrees.
- **Owner decisions:** Bill tab per the approved mock (one row per item, single mic, total + बिल बनाओ at the bottom); standard text sizes with the phone's font setting respected; bottom tabs unchanged; payment asked once after बिल बनाओ (cash pre-selected unless voice set udhaar). Draft bills show GST with source and need approval when not certain (knowledge base first, then the HSN suggestion table).
- **Merged:** see AGENTS.md §6 item 26; "didn't catch that" card for empty voice results.
- **Not verified on a device:** the whole new Bill tab, payment sheet, item editor, mic card, draft GST chips.
- **Next:** device tap-through on the S24 (`npm run dev:mobile -- --clear`); restyle the post-bill success sheet; accent colour on बिल बनाओ.

## Checkpoint 8 — Accuracy round, Pakka/Kacha from Tally, orchestrator setup (2026-11-29, late evening)

- **Checks:** `npm run typecheck && npm test` pass on main. **486 tests** (113 shared, 31 tally-xml, 35 knowledge, 172 api, 135 mobile). Postgres tests run on PGlite only.
- **How work is done now:** the main session (Opus 5.5) plans and merges; Haiku agents do the code in worktrees with capped briefs (AGENTS.md §7 rule 8). An `orchestrator` agent (Opus) is defined in `~/.claude/agents/orchestrator.md`; the default session model in `~/.claude/settings.json` is still `haiku` (owner has not approved changing it).
- **Usage (owner's `/usage`, 2026-11-29):** 85% from long sessions, 69% from switching tasks without `/clear`, 19% general-purpose subagents (already Haiku), tokens 79% Opus. Start a fresh session per task; keep briefs capped.
- **Merged this round (owner answered Q1–Q10 "yes" to all recommendations):**
  - Pakka/Kacha per item from Tally: ≥ 3 Tally bills in 180 days → PAKKA; ≥ 3 sales with < 20% on Tally → KACHA; otherwise unchanged; owner choice never overwritten. Drives the cart's default section. Postgres migration `0006`.
  - Voice: qty × rate = total reconciled (qty and rate win, mismatch marked Check); new items flagged when far from the cross-shop price; sizes kept in names ("16 mm sariya"); "500 ml oil 2 bottle"; "rs N kg" is a rate only with "per" or N ≥ 10; customer cues incl. "<name> customer name"; the spoken name is never lost ("Amni Jain"); weak look-alike customers (< 0.6) dropped.
  - App: line shows "2 kg × ₹5,000/kg = ₹10,000" with tap-to-edit qty/rate/total; "+ नया ग्राहक: <name>" chip; offline parser fixes (kaju 200, fortune tel 2 peti, sizes, alias teaching).
  - Data: knowledge replace is one transaction in Postgres; cross-shop price benchmarks refresh after each sale.
- **Also merged at handover:** one-tap mic on the Bill screen (`VoiceMicButton`, `useVoiceRecorder`; tap to start, tap to stop and send, no pop-up; the old pop-up is the "⌨ Type" button), "सुना: …" under every voice line, and "Today: Pakka ₹X · Kacha ₹Y" in Past Bills. Not verified on a device (mic permission, timer banner, 76pt button, Hindi wording). No worktrees are open.
- **Real recordings to replay** (voice log `data/voice-log/records/shop-demo-rajasthan/2026-11.jsonl`, ids `7aee3e78`, `6884a7b8`, `28851b11`): sariya lines, Mahendra ji Jain, Amni Jain. Replay by feeding each record's `rawModelOutput` to `GeminiService` with a fake fetch (see `geminiReturning` in `apps/api/tests/voice-bill.test.ts`). After this round all lines read correctly; ₹5000/kg sariya is still not flagged (no benchmark yet).
- **Open owner / CA decisions:** GST 2.0 rates (AGENTS.md §6 item 17); kacha sales in Tally (decided: out of Tally for now, daily kacha total shown); real pack sizes and prices; voice recording retention; meaning of "16 mm area" quantity; making Opus the default session model.
- **Not verified:** nothing from checkpoints 7–8 on a phone or Simulator; no real TallyPrime; no real Postgres server.
- **Next:** device tap-through on the S24 (`npm run dev:mobile -- --clear`, restart the API); use knowledge recommendations (usual rate/GST) while billing.

## Checkpoint 7 — Tally first, knowledge service, voice training log, cart learns (Claude Code + Haiku agents, 2026-11-29)

- **Checks:** `npm run typecheck && npm test` pass from the repo root. **394 tests** (104 shared, 31 tally-xml, 26 knowledge, 141 api, 92 mobile); `postgres.test.ts` runs on PGlite and points its Tally URL at a closed port so it passes with or without a mock running.
- **Commits on main:** through `3aec388` (see `git log`). Working tree clean at handover.
- **Built:**
  - Demo Tally bridge: `npm run tally:mock` (fake TallyPrime on :9000), `TallyConnector` push/pull, `POST /tally/sync`, `GET /tally/status`; 104-item Rajasthan demo company; 200 demo sales over 60 days (Voucher Register).
  - `services/knowledge` (`@kirana/knowledge`, own workspace, depends only on `@kirana/shared`): voice training log, shop and global knowledge base, recommendations. Plan to move it to its own repo later.
  - Knowledge → cart: kacha-slip lines recorded as source `KACHA`; each refresh sets items' `onPakkaBillByDefault` from the shop's own habit (migration `0005`).
  - Cart: "Not on pakka bill" section with an "Include in bill" tick; finalize splits into a GST invoice and a kacha slip (no Tally entry yet).
  - Phone PDF (expo-print, 58mm or A4) and Print button; softer radius/spacing/shadow tokens.
  - Voice: Apply lock + no double send; same item under two names dropped; customer auto-set only with a cue word, otherwise "Customer?" chips; "maggi 2, Suresh" no longer becomes Saras ghee; "kaju 250 gram 1000 rupaye kilo" → Kaju 0.25 Kg @ ₹1000; spoken carton/box/bag uses the alternate unit; "5 kilo atta" never bills as 5 bags; Verify saves the spoken word as an alias.
- **Decided this round:** WhatsApp integration moved after Tally (user, 2026-11-29). Knowledge work kept in `services/knowledge` and labelled as movable. Recordings are kept in `data/` (git-ignored); retention still open.
- **Not verified:** nothing on a phone or Simulator since checkpoint 6; no real TallyPrime; Postgres migrations only on PGlite; the SQLite upgrade path for older carts and snapshots.
- **Open decisions for the owner / CA:** GST 2.0 rates on every demo item (AGENTS.md §6 item 17); whether kacha-slip sales go to Tally (e.g. daily cash summary); real pack sizes and prices; recording retention period; where the saree/untagged-stock identity work belongs.
- **Next:** device tap-through of the list in STATUS.md; use knowledge recommendations while billing; the demo Tally company as the "pilot day" dry run.

## Checkpoint 6 — Pilot plan locked, wave 1 merged (Claude Code + Haiku agents)

- Plan and decisions: `docs/PILOT_PLAN.md`. Claude Code is the single owner; helper agents run on Haiku in git worktrees and are reviewed/merged by Claude Code.
- Merged: Bahi-khata palette + tabs Bill · Orders · Khata · Stock · More (Ionicons, `MoreScreen` holds shop, language, Tally, logout); draft cart persisted across restarts + voice race fix (`store/draftCart.ts`); DigitalOcean deploy files (`Dockerfile`, `.do/app.yaml`, `docs/DEPLOY.md`, `scripts/backup-weekly-tally.mjs`) + Gemini usage hook; WhatsApp `D-<n>` refs, compact draft summary, swipe-reply updates the replied-to draft (migration `0002`).
- 175 tests, typecheck clean. Gaps: AGENTS.md §6 items 10–12.
- **Next (wave 2):** credit notes (cancel / partial return, CN series, Tally voucher), merge drafts with price question + D-refs in the app's Orders screen, WhatsApp OTP login, Raat dark mode, then Android dev build + BLE printer.
- Note for agents: start worktrees from current `main` (wave 1 agents started from an older commit and had to be cherry-picked).

## Checkpoint 5 — Voice bills never drop items, spoken corrections, mock Tally masters (Claude Code)

- **Bug fixed:** a voice order naming an item not in the catalog produced an empty cart and "no shop item matched". The counter voice route now runs `parseVoiceOrder` with `fillUnresolvedLines: true`: unknown names become new-item lines (`new_<slug>`, GST from the HSN table, `gstPending`), ambiguous names with a strong (≥ 0.8) top match take that match (flagged *Check*), weak ones become new items. On finalize (server `enrichLines`, phone `finalizeOfflineInvoice`) missing `new_` items are saved to inventory.
- **Corrections:** Gemini prompt + offline fallback parser emit `action: ADD | SET | REMOVE` ("nahi nahi 3 kilo", "2 ki jagah 5", "kar do", "hata do", "rehne do", "nahi chahiye"). `consolidateLineActions` applies same-recording corrections; the phone sends `currentCart` and `applyVoiceLinesToCart` applies cross-recording SET/REMOVE.
- **Mock Tally data:** `MockTallyMasterSource` renders 30 kirana items + 2 ledgers as Tally XML (with Tally alias lists) and the seed imports them through `TallyService.importMastersXml`.
- **Cart UI:** *New item* / *Check* badges, tap price to edit, finalize blocked for ₹0 lines (strings in `en` + `hi`).
- Verified: 148 tests, typecheck, and a live Gemini call (two recordings with corrections). **Not** verified: the cart UI in the Simulator.

## Completed Checkpoints (Earlier)

1. **Checkpoint 1 (`44e8308`):**
   - `@kirana/shared`: `gstPending`, `DocumentKind` (`PAKKA` | `KACHA_SLIP`), `deductStockOnKacha`, `suggestedGstSlab`/`suggestedHsnCode`, `KIRANA_HSN_GST_TABLE` (25 categories) + `suggestKiranaHsnGst` (`58/58` tests).
   - `@kirana/api`: Created `apps/api/tests/ai-wa-pdf.test.ts` (`9/9` tests), wired `suggestKiranaHsnGst` + Purchase HSN/GST extraction into `gemini.ts`, hardened `routes/core.ts` & expanded `core.test.ts` (`13/13`).
2. **Checkpoint 2 (`79299e8`):**
   - `@kirana/api`: Kacha Slip save (`documentKind: 'KACHA_SLIP'`, optional `deductStockOnKacha`, zero GST invoice number / zero Tally outbox row, cancel stock reversal, Convert-to-Pakka without double stock deduction), Purchase draft HSN/GST auto-learning clearing `gstPending`, `GET /api/shops/:shopId/tally/preflight` + `X-Kiran-Gst-Pending-Count` header, Drizzle migration `apps/api/drizzle/0001_wise_power_man.sql`, `core.test.ts` (`15/15`).
3. **Checkpoint 3 (`e1968c1`):**
   - `@kirana/mobile`: **Save as Kacha Slip** + internal-stock toggle on `BillingScreen`, `Kacha Slip` badge on `DraftsScreen`, live `suggestKiranaHsnGst` 1-tap suggestion + **Set Later** (`gstPending`) chip in `InventoryScreen`, **Review Missing GST Rates** preflight card with 1-tap slabs on `TallyScreen` (all strings in both `en` & `hi`).
   - `@kirana/mobile` tests: Added `translations.test.ts` (`3/3`), `sync.test.ts` (`4/4`), expanded `billingLogic.test.ts` (`9/9`).
4. **Checkpoint 4 (this commit):**
   - **Shopkeeper-POV Audit (`docs/TEST_FINDINGS.md`):** Audited S1–S14 across API, mobile logic/sync/i18n, Tally XML, and all 6 mobile screens.
   - **Fixed Major Photo Upload Bug:** `captureKachaPhotoDraft` (`useKiranStore.ts`), `sync.ts`, and `api.ts` now read captured Kacha/Purchase photos via `readFileBase64` + `imageMimeTypeForUri` and POST `imageBase64` + normalized `mode: 'KACHA_BILL' | 'PURCHASE' | 'ORDER'` directly to `/api/shops/:shopId/ai/parse-image` (plus regression test in `sync.test.ts`, now `5/5`).

## What Remains for the Next Session (Claude Code or Gemini)

1. **Run `apps/api/tests/postgres.test.ts` outside sandbox** (verifies new migration `0001_wise_power_man.sql` on PGlite — 5-second command: `npm test --workspace=@kirana/api`).
2. **Interactive Simulator / Real-Phone Tap-Through (`docs/USER_TESTING.md` S1–S14):**
   - Tap through all 6 screens on iOS Simulator (Xcode 27 DeviceHub) and/or physical iPhone/Android via Expo Go (SDK 58), verifying live Gemini voice (`S5`) and live Kacha photo upload (`S7`), camera/mic permissions, and Hindi/English layout on a small screen.
3. **Optional Quick Polish / High-Impact Pilot Features:**
   - Allow `PartiesScreen` "Record Payment / Receipt" when `liveBalance === 0` (advance payments — minor finding in `docs/TEST_FINDINGS.md`).
   - Add dynamic **UPI QR code** on Thermal/A4 PDF bills + 1-tap WhatsApp Udhaar reminder link.
   - Real PostgreSQL server smoke test + paid Gemini API key before live pilot shops.
4. **Phase 2:** Windows TallyPrime live connector (`localhost:9000`, push-first → verify queue empty → pull-override stock/party baselines preserving local aliases & barcodes).


## Kacha to Pakka: local history import check (2026-12-01)

Ran `npm run tally:import-history` on a copy of data/kiran-db (demo shop id, copy discarded) with the real export: 810 parties created, 163 items, 881 price observations, 932 voucher lines. Second run: 0 parties and 0 items created, 0 new observations (idempotent). The real DB holds only `shop-demo-rajasthan`; the pilot shop id is still needed for the real import.
