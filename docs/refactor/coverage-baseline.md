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

_To be filled at the end of Phase 0._

## apps/mobile (billingLogic.ts, useKiranStore.ts)

_Not measured yet. Filled by the mobile Phase 0 worker._

### apps/mobile before

_Pending._

### apps/mobile after

_Pending._
