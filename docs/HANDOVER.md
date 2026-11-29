# Handover: Gemini (Single Mode) ↔ Claude Code (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file tracks the latest incremental checkpoints so either agent can resume immediately if tokens run out.

## State at Checkpoint 1 (2026-11-29 ~12:56 IST)

- **Mode:** Single-agent mode (swarm paused cleanly with zero workers killed; all workers `waiting`).
- **Checks:** `npm run typecheck` clean across all 4 workspaces. **113 tests passing** in sandbox (`58` shared + `26` tally-xml + `22` api [`13` core + `9` ai-wa-pdf] + `7` mobile); `apps/api/tests/postgres.test.ts` (3 PGlite tests) requires loopback socket outside sandbox.
- **`.env`:** Present at repo root with `GEMINI_API_KEY` (git-ignored; never commit or print).

## Completed in Checkpoint 1

1. **`@kirana/shared` (`packages/shared/`):**
   - Added backward-compatible `gstPending?: boolean` on `StockItemSchema`, `DocumentKindSchema` (`'PAKKA' | 'KACHA_SLIP'`) + `documentKind?` & `deductStockOnKacha?` on `DraftBillSchema`, and non-binding `suggestedGstSlab?` / `suggestedHsnCode?` on `KachaBillReconciledLineSchema`.
   - Added `KIRANA_HSN_GST_TABLE` (25 Indian kirana categories across 0/5/12/18%, English + Hindi/Hinglish/Mewari + Devanagari) and `suggestKiranaHsnGst(itemName, { isLoose })` in `packages/shared/src/kirana-hsn.ts` (+9 tests, **58/58 passing**).
2. **`@kirana/api` (`apps/api/`):**
   - Created `apps/api/tests/ai-wa-pdf.test.ts` (**9/9 passing**: Gemini Hindi/Mewari voice/image/kacha/purchase grounding, Meta WhatsApp webhook verify + HMAC-SHA256 + clarify→alias-learn→confirm `FY/W-0001` + double-confirm race safety, Thermal/A4/Kacha PDFs + Indian rupee words).
   - Wired `suggestKiranaHsnGst` non-binding hints for `UNKNOWN_ITEM` lines & Purchase HSN/GST extraction into `apps/api/src/services/gemini.ts` (kept `gemini-3.5-flash-lite` default).
   - Hardened `apps/api/src/routes/core.ts` (`READ_ONLY_STAFF` non-mutating voucher export, `PRIMARY_DEVICE_ROTATED` check, multipart/`xmlBase64` Tally import, Zod receipt validation) and expanded `apps/api/tests/core.test.ts` to **13/13 passing**.

## Next Up (in exact execution order)

1. **Checkpoint 2 (in progress next): API Kacha Slip, Purchase HSN auto-learning & Tally GST preflight**
   - Add `gst_pending` (on `stock_items`) + `document_kind`, `deduct_stock_on_kacha`, `stock_deducted_on_kacha` (on `draft_bills`) to `apps/api/src/db/schema.ts`, `memory-repository.ts`, `postgres-repository.ts`, and generate Drizzle SQL migration `apps/api/drizzle/0001_*.sql`.
   - Implement Kacha Slip save & Convert-to-Pakka in `apps/api/src/services/billing.ts` (never assigns GST invoice number or `tally_sync_outbox` row while `KACHA_SLIP`; optional internal stock deduction without double-deducting on confirm).
   - Auto-learn `hsnCode` + `gstSlab` and clear `gstPending: false` on catalog items when a `PURCHASE` draft is confirmed.
   - Add `GET /api/shops/:shopId/tally/preflight` (`{ ready, pendingGstItems, pendingOutboxCount }`) and `X-Kiran-Gst-Pending-Count` header on `GET /tally/export-vouchers`.
   - Add tests in `apps/api/tests/core.test.ts` & `apps/api/tests/postgres.test.ts`.
2. **Checkpoint 3: Mobile Kacha Slip + Missing GST UX & Store/Sync/i18n Tests (`apps/mobile/`)**
   - Add `apps/mobile/tests/translations.test.ts` (`en`/`hi` parity) and `apps/mobile/tests/sync.test.ts` (offline voice upload via injected `readFileBase64`, counter bill flush, idempotent retry, Read-Only Staff guard).
   - Add **Save as Kacha Slip** button on `BillingScreen.tsx` (with 1-tap Convert to Pakka in `DraftsScreen.tsx`), 1-tap GST slab suggestion strip (`0/5/12/18/28%` + *Set Later*) in Quick Add / `InventoryScreen.tsx`, and **Review Missing GST Rates** card on `TallyScreen.tsx` (all strings in both `en` & `hi`).
3. **Checkpoint 4: Full Shopkeeper-POV Verification (`docs/USER_TESTING.md` S1–S14)**
   - Run full verification across S1–S14 (including `postgres.test.ts`), record findings/summary in `docs/TEST_FINDINGS.md`, fix any defects, and update `AGENTS.md` §3 & §6.

## Open Decisions / Unchanged From Prior Handover

- **Android:** No Android SDK on this Mac (use Expo Go SDK 58 on a real Android phone, or install Android Studio).
- **Voice behaviour:** Voice items currently land in the counter cart for review and delete the temp server draft.
- **Gemini free tier:** Switch to a paid key before real pilot shops use voice (~₹0.10–0.15 per 10s clip).
- **Phase 2:** Windows TallyPrime live connector (`localhost:9000`, push-first → pull-override).
