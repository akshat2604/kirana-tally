# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## Checkpoint 13: Hotspot refactor complete (Phases 3c, 5, 6) & Kacha unknown-item fix (2026-12-01)

- **What:** Completed full hotspot refactor per `docs/superpowers/specs/2026-12-01-hotspot-refactor-design.md`:
  - **Phase 3c:** Extracted `GeminiService` HTTP client/retry to `apps/api/src/services/voice/client.ts`, prompts to `prompts.ts`, voice/image orchestration to `parseVoice.ts`/`parseImage.ts`, and turned `gemini.ts` into a clean 6-line barrel.
  - **Kacha unknown-item fix:** Handwritten slip lines whose item is not in the catalog now generate provisional draft lines with `fillUnresolvedLines: true` (`apps/api/tests/kacha-unknown-item.test.ts` 6/6 pass).
  - **Phase 5:** Refactored `apps/mobile/src/store/useKiranStore.ts` into pure action transitions under `apps/mobile/src/store/actions/` (tested with 74 new unit tests across 3 files: `store-actions-cart-voice.test.ts`, `store-actions-drafts-batch.test.ts`, `store-actions-masters-parties-tally.test.ts`), extracted domain hooks under `apps/mobile/src/store/hooks/`, and reduced `useKiranStore.ts` from 2239 lines to 117 lines of clean wiring.
  - **Phase 6:** Documented server/phone rules drift in `docs/refactor/server-phone-drift.md` and moved identical rules (`AUTO_PARTY_SCORE`, `PARTY_CUE_RE`, `todayIsoDate`, `round3`, `normalizePartyKey`) to `@kirana/shared/shared-rules`.
  - **All 5 hotspot files are now < 300 lines:** `gemini.ts` (6), `billing.ts` (137), `whatsapp.ts` (8), `billingLogic.ts` (36), `useKiranStore.ts` (117) — total 304 lines across all five.
- **Verification & Test counts:**
  - `npm run typecheck`: clean (0 errors) across all 6 workspaces.
  - `npm test`: **1232 tests** total (133 shared, 51 tally-xml, 35 knowledge, 24 admin, 526 api, 463 mobile).
  - All 16 failures in sandbox are `connect EPERM 127.0.0.1` loopback tests (`admin-store.test.ts`, `postgres.test.ts`, `knowledge.test.ts`, `tally-live.test.ts`); outside sandbox all 43/43 API test files and 526/526 tests pass 100%.
  - Golden harnesses preserved byte-for-byte: `apps/api/tests/voice-golden*` (127/127) and `apps/mobile/tests/offline-golden*` (6/6).
- **Simulator checklist (Phase 5, not verified on a real device):**
  - Bill by voice: dictate bill, inspect cart lines.
  - Finalize: generate pakka invoice.
  - Kacha slip: record kacha slip, verify separation.
  - Batch approve: approve drafts in Kacha batch.
  - Receipt: record customer payment / receipt.
  - Merge: duplicate customer finder and merge.
  - Sync: push and pull counter sync.
- **Unblocked:** `docs/FUTURE_DISCUSSIONS.md` pointer 6 (`resolveLine(rawLine, shopCtx, policy)`) is now fully unblocked.

## Checkpoint 12: Kacha → Pakka pilot build, redesign, correction log (2026-11-30 → 12-01, session kirana-tally-13)

- **Pilot goal (owner):** turn handwritten kacha slips (or a dictated bill) into Tally sales vouchers in a weekly batch; only GST-backed items go to Tally; Kiran keeps its own invoice series and links each bill to its Tally voucher number. Spec `docs/superpowers/specs/2026-11-30-kacha-to-pakka-design.md`, plan `docs/superpowers/plans/2026-11-30-kacha-to-pakka.md` (all 12 tasks merged).
- **Pilot shop exists locally:** `shop-bhuta-pan` (Bhuta Pan Merchant, Rajasthan, REGULAR) in `data/kiran-db`, owner login = the owner's father's number (ask the owner; not written here). October Tally export imported (`data/tally/`, git-ignored, real data): 810 parties, 163 items, 881 price observations, 932 voucher lines, Tally profile (`Sales Gst All`, `Sales GST`, `CGST`/`SGST`, `Round Off`, `Cash`, `DEBTORS`). **Practice mode is on** (`tallySendEnabled` unset → outbox rows `HELD_PRACTICE`). DB backup before import: `data/kiran-db.bak-2026-12-01`.
- **Built and merged (all "not verified on a device" unless noted):** Kacha → Pakka batch screen (photo, **gallery multi-upload keeping EXIF date**, Bolo, filters, Approve all); customer required before a bill (Bill tab + batch, walk-in choice saved on the draft); first not-understood phrase → new item + "Use as customer"; spoken unit kept as said (AGENTS §6 item 34); clean Tally display names (`cleanTallyDisplayName`); keyboard closes on tap-outside everywhere (`DismissKeyboard`, enforced by `tests/keyboardDismiss.test.ts`); stale-snapshot sync bug fixed (`mergeSyncedSnapshot`: a sent recording was resent every ~2 s); empty dictation makes no draft; wallet-style redesign rounds 1 and 2 (mockups + owner decisions in `docs/design/wallet-style/`, `DECISIONS.md`); Merge duplicates screen with an automatic duplicate finder; correction log + admin JSONL export (spec `docs/superpowers/specs/2026-12-01-correction-log-design.md`, AGENTS §6 item 39). Owner verified on a phone: voice on the Bill tab works.
- **Testing from any network:** `npm run admin:local` (API, needs the API stopped for any script that writes `data/kiran-db` — PGlite is single-process), `npm run share:api` (Cloudflare quick tunnel; the URL changes on restart), `npm run share:mobile` (Expo tunnel). The dev OTP is shown on screen, so anyone with the tunnel URL and the father's number can open the real shop: share only with trusted testers.
- **Open bug (fix ready, not applied):** a slip line whose item is not in the catalog (`UNKNOWN_ITEM` with a name) gets no draft line → the draft shows ₹0 and "Edit in cart" opens an empty bill. Fix: opt-in `fillUnresolvedLines` on `BillImageInput` (counter route true, WhatsApp false) → `buildProvisionalInvoiceLine` in the KACHA_BILL branch of `parseBillImage` (still in `apps/api/src/services/gemini.ts` because refactor Phase 3c is not done). Test cases in `docs/FUTURE_DISCUSSIONS.md` pointer 6. **Waiting on the owner:** fix it now in `gemini.ts` (nothing else edits it) or after Phase 3c.
- **Queued for this session after refactor Phases 3c–6:** shared `resolveLine(rawLine, shopCtx, policy)` for voice/photo/text/WhatsApp (owner decision; `docs/FUTURE_DISCUSSIONS.md` pointer 6).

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
- **Next:** device tap-through of the list in PROGRESS.md; use knowledge recommendations while billing; the demo Tally company as the "pilot day" dry run.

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

## What Remains for the Next Session (updated 2026-12-01, Checkpoint 12)

In order of priority (owner's pilot goal: kacha slips → Tally bills for the father's shop):

1. **Slip unknown-item fix** (owner to choose now vs after Phase 3c; see Checkpoint 12).
2. **Hands-on phone check** of everything since 2026-11-30 (none of it verified on a device except Bill-tab voice): Bill tab (round 2 look, customer required, first-phrase customer, units, totals card), Kacha → Pakka (camera, gallery, Bolo, approve, Approve all), Merge duplicates, keyboard dismissal, bill details + WhatsApp share. Restart Expo fully after pulling (new font package).
3. **Real Tally import test:** approve a few practice slips, export vouchers, import into a **copy** of the father's Tally company. Check voucher type `Sales Gst All`, his ledgers, units (`Beg`, `Doz`, `Pic`), Tally auto-numbering and REMOTEID kept (Kiran ↔ Tally number link). Needs whoever has Tally access, ideally the accountant.
4. **Proper hosting** (DigitalOcean Bangalore + managed Postgres per `docs/PILOT_PLAN.md`): Dockerfile and `.do/app.yaml` never built; migrations 0009/0010 only run on PGlite; replace the dev OTP with real SMS before sharing outside trusted testers.
5. **Practice weeks:** father photographs every slip (camera or gallery) and keeps typing Tally as usual for 2–3 weeks; then `npm run kacha:score` against a fresh Tally export, and switch `tallySendEnabled` on when the reading matches. Ask for the **full-year Tally export (from Apr 2026)** for better pakka classes and usual prices.
6. **Refactor Phases 3c, 5, 6** (Checkpoint 11), then the shared `resolveLine` work (session kirana-tally-13 / whoever resumes; every server/phone rule difference goes to the owner as a decision).
7. **Owner's future pointers** (`docs/FUTURE_DISCUSSIONS.md` "Owner pointers for the future"): customer profile page with full history; per-shop-category config (slip conventions, abbreviations); onboarding as re-runnable jobs; analytics + training data (correction log is the start); keep code clean.
8. Smaller gaps: Customers screen has no "Record payment" for a zero-balance customer (advance payments); "Not the same" taps while offline are not sent later; export dates are UTC days; Phase 2 live TallyPrime connector.

## Kacha to Pakka: local history import check (2026-12-01)

Ran `npm run tally:import-history` on a copy of data/kiran-db first (idempotent: second run created nothing). The real import into the pilot shop `shop-bhuta-pan` was then done the same day (see Checkpoint 12).
