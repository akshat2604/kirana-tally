# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## State at Checkpoint 2 (2026-11-29 ~13:00 IST)

- **Mode:** Single-agent mode (swarm paused cleanly with zero workers killed; all workers `waiting`).
- **Checks:** `npm run typecheck` clean across all 4 workspaces. **115 tests passing** in sandbox (`58` shared + `26` tally-xml + `24` api [`15` core + `9` ai-wa-pdf] + `7` mobile); `apps/api/tests/postgres.test.ts` (3 PGlite tests -> **118 total**) requires loopback socket outside sandbox.
- **`.env`:** Present at repo root with `GEMINI_API_KEY` (git-ignored; never commit or print).

## Completed Checkpoints

### Checkpoint 1 (`44e8308`)
- **`@kirana/shared`:** Added `gstPending?: boolean` on `StockItemSchema`, `DocumentKindSchema` (`'PAKKA' | 'KACHA_SLIP'`) + `deductStockOnKacha?` on `DraftBillSchema`, non-binding `suggestedGstSlab?`/`suggestedHsnCode?` on `KachaBillReconciledLineSchema`, and `KIRANA_HSN_GST_TABLE` + `suggestKiranaHsnGst` in `packages/shared/src/kirana-hsn.ts` (58/58 tests).
- **`@kirana/api`:** Added `apps/api/tests/ai-wa-pdf.test.ts` (9/9 tests), wired `suggestKiranaHsnGst` & Purchase HSN/GST extraction into `gemini.ts`, hardened `routes/core.ts` & expanded `core.test.ts` to 13/13.

### Checkpoint 2 (this commit)
- **API Kacha Slip (`documentKind: 'KACHA_SLIP'`):**
  - `POST /api/shops/:shopId/drafts` supports `documentKind: 'KACHA_SLIP'` and `deductStockOnKacha: true`: never assigns a GST invoice number and never enqueues `tally_sync_outbox`; optionally deducts internal stock via `ADJUSTMENT` ledger entry (`stockDeductedOnKacha: true`).
  - `DELETE /api/shops/:shopId/drafts/:draftId` cleanly reverses internal stock if `stockDeductedOnKacha` was set.
  - `POST /api/shops/:shopId/drafts/:draftId/confirm` converts Kacha Slip → Pakka GST invoice **without double-deducting stock** when `stockDeductedOnKacha` is true.
- **Purchase Bill HSN/GST Auto-Learning:** Confirming a `PURCHASE` draft automatically updates matching catalog items' `hsnCode` + `gstSlab` and clears `gstPending: false`. Editing an item's `gstSlab` via `PATCH /items/:id` or importing from Tally also clears `gstPending: false`.
- **Tally GST Preflight:** Added `GET /api/shops/:shopId/tally/preflight` (`{ ready, pendingGstItems, pendingOutboxCount }`) and `X-Kiran-Gst-Pending-Count` header on `GET /api/shops/:shopId/tally/export-vouchers`.
- **Postgres & Migration:** Updated `apps/api/src/db/schema.ts`, `postgres-repository.ts`, and generated `apps/api/drizzle/0001_wise_power_man.sql`.
- **Tests:** Expanded `apps/api/tests/core.test.ts` to **15/15 passing** (+2 comprehensive tests for Kacha Slip stock/conversion and `gstPending` preflight + Purchase HSN learning).

## Next Up (in exact execution order)

1. **Checkpoint 3 (in progress next): Mobile Kacha Slip + Missing GST UX & Store/Sync/i18n Tests (`apps/mobile/`)**
   - Add `apps/mobile/tests/translations.test.ts` (`en`/`hi` parity across all keys) and `apps/mobile/tests/sync.test.ts` (offline voice upload via injected `readFileBase64`, counter bill flush, idempotent retry, Read-Only Staff guard).
   - Add **Save as Kacha Slip** button on `BillingScreen.tsx` (optional internal stock deduction toggle, skips GST number & Tally, 1-tap Convert to Pakka in `DraftsScreen.tsx`).
   - Add 1-tap GST slab suggestion strip (`0% | 5% | 12% | 18% | 28%` + *Set Later*) pre-highlighting `suggestKiranaHsnGst(name, { isLoose })` in `InventoryScreen.tsx`.
   - Add **Review Missing GST Rates** warning card on `TallyScreen.tsx` (with 1-tap slab fix right on that screen).
   - Every new string added to BOTH `en` and `hi` in `apps/mobile/src/i18n/translations.ts`.
2. **Checkpoint 4: Full Shopkeeper-POV Verification (`docs/USER_TESTING.md` S1–S14)**
   - Run full S1–S14 check (plus `postgres.test.ts`), record results in `docs/TEST_FINDINGS.md`, fix any defects, and update `AGENTS.md` §3 & §6.

## Open Decisions / Unchanged From Prior Handover

- **Android:** No Android SDK on this Mac (use Expo Go SDK 58 on a real Android phone, or install Android Studio).
- **Voice behaviour:** Voice items currently land in the counter cart for review and delete the temp server draft.
- **Gemini free tier:** Switch to a paid key before real pilot shops use voice (~₹0.10–0.15 per 10s clip).
- **Phase 2:** Windows TallyPrime live connector (`localhost:9000`, push-first → pull-override).
