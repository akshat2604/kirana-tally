# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## State at Checkpoint 3 (2026-11-29 ~13:06 IST)

- **Mode:** Single-agent mode (swarm paused cleanly with zero workers killed; all workers `waiting`).
- **Checks:** `npm run typecheck` clean across all 4 workspaces. **124 tests passing** in sandbox (`58` shared + `26` tally-xml + `24` api [`15` core + `9` ai-wa-pdf] + `16` mobile [`9` billingLogic + `4` sync + `3` translations]); `apps/api/tests/postgres.test.ts` (3 PGlite tests → **127 total**) requires loopback socket outside sandbox.
- **`.env`:** Present at repo root with `GEMINI_API_KEY` (git-ignored; never commit or print).

## Completed Checkpoints

### Checkpoint 1 (`44e8308`)
- **`@kirana/shared`:** `gstPending?: boolean`, `DocumentKindSchema` (`'PAKKA' | 'KACHA_SLIP'`), `deductStockOnKacha?`, `suggestedGstSlab?`/`suggestedHsnCode?`, `KIRANA_HSN_GST_TABLE` + `suggestKiranaHsnGst` (`58/58` tests).
- **`@kirana/api`:** Added `apps/api/tests/ai-wa-pdf.test.ts` (`9/9` tests), wired `suggestKiranaHsnGst` & Purchase HSN/GST extraction into `gemini.ts`, hardened `routes/core.ts` & expanded `core.test.ts` (`13/13`).

### Checkpoint 2 (`79299e8`)
- **`@kirana/api`:** Kacha Slip save (`documentKind: 'KACHA_SLIP'`, optional `deductStockOnKacha`, zero GST invoice number / zero Tally outbox entry, cancel stock reversal, Convert-to-Pakka without double stock deduction), Purchase draft HSN/GST auto-learning clearing `gstPending`, `GET /api/shops/:shopId/tally/preflight` + `X-Kiran-Gst-Pending-Count` header, Drizzle migration `0001_wise_power_man.sql`, `core.test.ts` (`15/15`).

### Checkpoint 3 (this commit)
- **`@kirana/mobile` Kacha Slip & Missing GST UX (Hindi + English):**
  - `BillingScreen.tsx`: Added **Save as Kacha Slip (No GST / Tally)** button + **Deduct shop stock on Kacha slip** toggle (routes to `DraftsScreen` with `Kacha Slip · Not in Tally` badge & 1-tap Convert to Pakka without double stock deduction; discarding reverses internal stock).
  - `InventoryScreen.tsx`: Live `suggestKiranaHsnGst(name, { isLoose })` 1-tap suggestion chip + **Set Later** (`gstPending: true`) chip in Add Item modal, and amber **GST Pending** badge on cards.
  - `TallyScreen.tsx`: Added **Review Missing GST Rates** preflight warning card above Tally XML export with 1-tap GST slab chips (`0/5/12/18/28%`, starring suggested slab).
  - `useKiranStore.ts`, `billingLogic.ts`, `services/api.ts`: Added `saveCartAsKachaSlipLocally`, `reverseKachaStockLocally`, `resolveItemGstLocally`, `updateItem`, `createDraft`, `getTallyPreflight`, and non-double-deducting `confirmDraftLocally`.
- **`@kirana/mobile` Test Coverage (closed HANDOVER gap #4):**
  - Added `apps/mobile/tests/translations.test.ts` (`3/3`: 100% `en`/`hi` key parity, non-empty values, placeholder matching).
  - Added `apps/mobile/tests/sync.test.ts` (`4/4`: idempotent `CREATED`/`DUPLICATE` counter sync, offline queued voice audio upload via injected `readFileBase64`, Read-Only Staff write skip, offline error retention).
  - Expanded `apps/mobile/tests/billingLogic.test.ts` (`9/9`: Kacha Slip save/discard/Pakka conversion, `gstPending` resolution & staff guard).

## Next Up (Checkpoint 4 — in progress next)

1. **Shopkeeper-POV Audit (`docs/USER_TESTING.md` S1–S14) & `docs/TEST_FINDINGS.md`:**
   - Fix live Kacha Photo upload bug spotted during screen audit (`captureKachaPhotoDraft` in `useKiranStore.ts` + `sync.ts` should read `fileUri` as base64 and POST `imageBase64` to `/ai/parse-image` when online, rather than always falling back to hardcoded demo text!).
   - Verify `postgres.test.ts` (PGlite migrations including new `0001_wise_power_man.sql`!) and `npm run generate:sample-xml`.
   - Write structured S1–S14 audit & findings summary in `docs/TEST_FINDINGS.md`, commit Checkpoint 4, and refresh this handover.

## Open Decisions / Unchanged From Prior Handover

- **Android:** No Android SDK on this Mac (use Expo Go SDK 58 on a real Android phone, or install Android Studio).
- **Voice behaviour:** Voice items currently land in the counter cart for review and delete the temp server draft.
- **Gemini free tier:** Switch to a paid key before real pilot shops use voice (~₹0.10–0.15 per 10s clip).
- **Phase 2:** Windows TallyPrime live connector (`localhost:9000`, push-first → pull-override).
