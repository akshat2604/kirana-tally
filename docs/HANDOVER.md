# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## State at Checkpoint 4 (2026-11-29 ~13:08 IST)

- **Mode:** Single-agent mode (swarm paused cleanly with zero workers killed; all workers `waiting`).
- **Checks:** `npm run typecheck` clean across all 4 workspaces; `npm run generate:sample-xml` + `xmllint --noout` passed (`XMLLINT_OK`, 6/6 vouchers `net=0.00`).
- **Tests:** **125 tests passing** in sandbox (`58` shared + `26` tally-xml + `24` api [`15` core + `9` ai-wa-pdf] + `17` mobile [`9` billingLogic + `5` sync + `3` translations]); `apps/api/tests/postgres.test.ts` (3 PGlite tests → **128 total**) requires loopback socket outside sandbox (`npm test --workspace=@kirana/api` in a regular terminal verifies migration `0001_wise_power_man.sql` too).
- **`.env`:** Present at repo root with `GEMINI_API_KEY` (git-ignored; never commit or print).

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
