# Refactor coverage baseline

Measured with `@vitest/coverage-v8` (3.2.7, matching installed vitest) via `npx vitest run --coverage --coverage.include=...`. Percentages are for the file itself.

## apps/mobile before

Measured before any test was added (Phase 0 start, 310 tests passing).

| File | Stmts | Branch | Funcs | Lines |
|---|---|---|---|---|
| `src/store/billingLogic.ts` | 75.30 | 80.21 | 81.70 | 75.30 |
| `src/store/useKiranStore.ts` | 0 | 0 | 0 | 0 (no tests; Phase 5 covers it) |

Uncovered functions before Phase 0 (billingLogic): `cartToVoiceContext`, `updateCartLineQty`, `findItemByBarcode`, `applyKachaHintToDraft`, `resolveDraftParty`, `applyStockInLocally`, `addItemAliasLocally`, `addPartyAliasLocally`, `applyMergeItemsLocally`, `applyMergePartiesLocally`, `escapeXml`, `generateOfflineMastersXmlPreview`, `generateOfflineVouchersXmlPreview`, `formatWhatsAppBillText`, `buildLocalKachaDraftFromText`.

## apps/mobile after

After the golden harness (`tests/offline-golden.test.ts`) and characterization tests (`tests/char-billing-stock.test.ts`, `tests/char-billing-exports.test.ts`). 338 tests passing.

| File | Stmts | Branch | Funcs | Lines |
|---|---|---|---|---|
| `src/store/billingLogic.ts` | 97.26 | 85.07 | 100 | 97.26 |
| `src/store/useKiranStore.ts` | 0 | 0 | 0 | 0 (not targeted in Phase 0) |

Remaining uncovered branch arms in billingLogic are mostly in `parseQuickOrderText` (party and clarification edges), `finalizeOfflineInvoice` / `confirmDraftLocally` error and kacha-split arms, and `applyKachaHintToDraft` reconciliation arms.
