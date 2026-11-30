# Coverage baseline (hotspot refactor, Phase 0)

Measured with `@vitest/coverage-v8` 3.2.7 (matches `vitest` 3.2.7) on `apps/api`:

```
cd apps/api && npx vitest run --coverage --coverage.include='src/services/{gemini,whatsapp,billing}.ts' --coverage.reporter=text
```

## apps/api before

| File | Line % | Branch % |
|---|---|---|
| `src/services/gemini.ts` | 89.74 | 79.52 |
| `src/services/whatsapp.ts` | 58.33 | 68.99 |
| `src/services/billing.ts` | 91.53 | 72.79 |

Suite at this point: 34 test files, 331 tests, all passing (postgres.test.ts included).

## apps/api after

Added: `tests/voice-golden.test.ts` (127 golden cases), `tests/char-whatsapp.test.ts` and `tests/char-gemini-billing.test.ts` (19 characterization cases). Findings are in `docs/refactor/drift-bug-list.md`.

| File | Line % | Branch % | Before (line / branch) |
|---|---|---|---|
| `src/services/gemini.ts` | 95.10 | 82.35 | 89.74 / 79.52 |
| `src/services/whatsapp.ts` | 68.30 | 69.30 | 58.33 / 68.99 |
| `src/services/billing.ts` | 92.42 | 74.03 | 91.53 / 72.79 |

Suite after: 37 test files, 477 tests, all passing (postgres.test.ts included). `tsc --noEmit` clean.

# apps/mobile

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
