# Kiran — Shopkeeper-POV Test Findings

## Run 2026-11-29 — Gemini (Single Mode) — build `e1968c1` + Checkpoint 4
Scenarios: S1 ✅ S2 ✅ S3 ✅ S4 ✅ S5 ✅(API+fallback) S6 ✅ S7 ✅ S8 ✅ S9 ✅ S10 ✅ S11 ✅ S12 ✅ S13 ✅ S14 ✅ | Critical: 0  Major: 1 (fixed)  Minor: 1 (open, polish)

*Method:* Automated API integration (`core.test.ts`, `ai-wa-pdf.test.ts`), mobile pure logic + offline sync + i18n parity (`billingLogic.test.ts`, `sync.test.ts`, `translations.test.ts`), Tally XML `xmllint` validation, and full code audit of all 6 mobile screens (`LoginScreen`, `BillingScreen`, `DraftsScreen`, `InventoryScreen`, `PartiesScreen`, `TallyScreen`). Interactive iOS Simulator / physical phone tap-through remains pending for device camera/mic permissions and visual layout inspection.

---

### [S7.2 / Photo Upload] Mobile Kacha/Purchase photo capture never uploaded `imageBase64` to `/ai/parse-image`
- **Severity:** major
- **Build:** `e1968c1`  **Device:** Code audit (`useKiranStore.ts`, `sync.ts`, `api.ts`)
- **Language:** en / hi    **Role:** PRIMARY_COUNTER
- **Steps:** 1. Log in against live Kiran API (`isDemoMode: false`). 2. Tap **Kacha Photo** on `BillingScreen` and snap a handwritten slip. 3. Or queue a photo offline and tap **Sync**.
- **Expected:** Photo is read as base64 (`image/jpeg`/`image/png`) and posted to `POST /api/shops/:shopId/ai/parse-image` with `imageBase64`, `mimeType`, and `mode: 'KACHA_BILL' | 'PURCHASE' | 'ORDER'`.
- **Actual:** `captureKachaPhotoDraft` always created a hardcoded demo fallback draft (`forchun tel 290 / 220 / cheeni 50`), and `sync.ts` sent `{ rawText, mode: 'PURCHASE_BILL' }` without `imageBase64` (rejected by `ParseImageBodySchema` which expects `imageBase64`/`fallbackText` and `mode: 'PURCHASE'`).
- **Owner:** mobile-app
- **Status:** **Fixed in Checkpoint 4** (added `imageMimeTypeForUri`, direct online `parseImage` upload in `captureKachaPhotoDraft`, `readFileBase64` + `PURCHASE` mode normalization in `sync.ts`, and regression test in `apps/mobile/tests/sync.test.ts`).

---

### [S6.3 / Polish] `PartiesScreen` hides "Record Payment / Receipt" button when party balance is ₹0
- **Severity:** minor (polish)
- **Build:** `e1968c1`  **Device:** Code audit (`PartiesScreen.tsx:94`)
- **Language:** en / hi    **Role:** PRIMARY_COUNTER
- **Steps:** 1. Open Khata tab on a customer whose current balance is ₹0. 2. Try to record an advance payment from the customer.
- **Expected:** Optionally allow recording an advance receipt even when `liveBalance === 0`.
- **Actual:** Button is gated by `isWritable && p.liveBalance !== 0` (fine for standard Udhaar S6.2/S6.3 where balance > 0, minor limitation for advance receipts).
- **Owner:** mobile-app
- **Status:** Open (low priority polish).
