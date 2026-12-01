# Merge a customer's drafts: plan

Spec: `docs/superpowers/specs/2026-12-01-draft-merge-design.md` (approach A). Tests first in every task.

## Task 1: server merge endpoint + mobile API client
- `POST /api/shops/:shopId/drafts/merge` `{mergedDraftId, draftIds}` (primary only, max 10, SALES only, same customer, one transaction, 409 refusals change nothing, idempotent on `mergedDraftId`).
- Lines oldest first, checks/GST fields/clarificationMeta kept; payment Udhaar if any; date today IST; originals CANCELLED.
- Stock: all sources took slip stock -> merged counts as taken; otherwise return slip stock.
- Files: `apps/api/src/services/billing/drafts.ts`, `apps/api/src/routes/core.ts`, `apps/api/src/types.ts`, `apps/api/src/db/repository.ts`, `apps/mobile/src/services/api.ts`.

## Task 2: customer page with merge, opened from Khata
- Pure helpers (eligibility, grouping, carrying `draftEdits`), customer page, Merge confirm, Receive payment button, Khata tap opens page.
- Files: `apps/mobile/src/store/draftEdits.ts`, `store/hooks/useDraftActions.ts`, `screens/PartiesScreen.tsx`, `components/parties/*`, `i18n/translations.ts`.

## Task 3: By date / By customer switch on Orders
- Files: `screens/DraftsScreen.tsx`, `components/drafts/*`, translations.

Then: AGENTS.md §6 entry, full `npm run typecheck && npm test`.
