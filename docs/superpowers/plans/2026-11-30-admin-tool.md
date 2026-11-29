# Admin Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also follow the `lean-agent-builds` skill for which checks to run.

**Goal:** A password-protected `/admin` web app for the owner to review parser results and knowledge-base changes, and see accuracy and AI cost per shop.

**Architecture:** Local storage is PGlite on disk behind the existing `PostgresRepository` (`DATABASE_URL=file:<dir>`). A new `AdminStore` (memory + Postgres) holds AI usage, knowledge changes and parser reviews. Admin JSON routes under `/api/admin/*` use an admin JWT. A Vite + React app in `apps/admin` is built to static files and served by the API at `/admin`.

**Tech Stack:** TypeScript ESM, Fastify, Drizzle + PGlite/pg, Vitest, Vite + React 18, `@fastify/static`.

**Spec:** `docs/superpowers/specs/2026-11-30-admin-tool-design.md` (read it; § numbers below refer to it). Related: `docs/superpowers/specs/2026-11-29-voice-parser-split-design.md` §4.8 (replay case shape).

## Global Constraints

- Admin routes exist only when `ADMIN_PASSWORD` is set; otherwise every `/api/admin/*` and `/admin` path returns 404.
- A shop token on `/api/admin/*` → `403 ADMIN_ONLY`. Admin JWT: `role: 'ADMIN'`, expiry 12 h, signed with the existing `JWT_SECRET` via `AuthService.signToken`.
- GST-related knowledge changes (`USUAL_GST`, `PAKKA_FLAG`, `PAKKA_CATEGORY`) are never applied without owner approval.
- Undo/approve apply only when the current value matches the expected one; otherwise respond `409 CHANGED_SINCE` and change nothing.
- No real customer names or audio leave the server except to the authenticated admin page; `replay:pull` writes placeholders (`CUSTOMER_n`).
- The admin UI is English only (no `translations.ts` entries needed).
- New migrations: change `apps/api/src/db/schema.ts`, then `npm run db:generate --workspace=@kirana/api`, commit the SQL.
- Workers: level-1 checks only (lean-agent-builds). Orchestrator: full `npm run typecheck && npm test` once at the end.

## Review Focus

1. `DATABASE_URL=file:./data/kiran-db`: stop and restart the server → shops, bills and admin rows are still there (Task 1 test restarts on the same dir).
2. A shop's counter token calling any `/api/admin/*` route → 403, never data (Task 4 test loops over every admin route).
3. Approving a pending pakka change after the owner edited that item's flag by hand → 409, flag unchanged (Task 3 test).
4. Undoing an alias → the phone's next item pull drops it (Task 3 test on the mobile pull merge).
5. One bill made from two recordings → cost per approved bill counts both recordings' usage once (Task 2 test).

---

### Task 1: Local disk database and admin tables (spec §4.1)

**Files:**
- Modify: `apps/api/src/db/index.ts` (`createRepository`), `apps/api/src/config.ts` (accept `file:` URLs), `apps/api/src/db/schema.ts`
- Create: `apps/api/src/db/pgliteServer.ts`, `apps/api/src/db/adminStore.ts`, migration `apps/api/drizzle/0007_*.sql`
- Modify: `apps/api/src/server.ts` and `apps/api/src/types.ts` (`AppContext.adminStore`)
- Modify: `.gitignore` (`data/kiran-db/`)
- Test: `apps/api/tests/admin-store.test.ts` (new)

**Interfaces:**
- `startPgliteServer(dataDir: string): Promise<{ url: string; close(): Promise<void> }>` — `PGlite.create(dataDir)` + `PGLiteSocketServer` on `127.0.0.1` and a free port (same pattern as `apps/api/tests/postgres.test.ts:19-23`). `createRepository` uses it when `databaseUrl` starts with `file:`; the server closes it on shutdown.
- `interface AdminStore` in `adminStore.ts`, with `MemoryAdminStore` and `PostgresAdminStore`:
  - `recordUsage(row: AiUsageInput): Promise<void>`; `listUsage(q: { shopId?: string; since?: string }): Promise<AiUsageRow[]>`
  - `recordKnowledgeChange(c: KnowledgeChangeInput): Promise<KnowledgeChangeRow>`; `listKnowledgeChanges(q: { shopId?: string | null; status?: KnowledgeChangeStatus; kind?: KnowledgeChangeKind }): Promise<KnowledgeChangeRow[]>`; `findPendingChange(shopId: string | null, kind: KnowledgeChangeKind, itemId?: string): Promise<KnowledgeChangeRow | null>`; `setChangeStatus(id: string, status: KnowledgeChangeStatus, decidedAt: string): Promise<void>`; `replacePendingAfter(id: string, after: unknown, evidence: unknown): Promise<void>`
  - `saveParserReview(r: ParserReviewInput): Promise<ParserReviewRow>`; `listParserReviews(q: { shopId?: string; pulled?: boolean }): Promise<ParserReviewRow[]>`; `markReviewsPulled(ids: string[]): Promise<void>`
- Row fields exactly as spec §4.1 (`ai_usage`, `knowledge_changes`, `parser_reviews`) plus `parser_reviews.pulledAt?`. Kinds: `'ALIAS' | 'PAKKA_FLAG' | 'USUAL_RATE' | 'USUAL_GST' | 'PAKKA_CATEGORY'`; statuses: `'APPLIED' | 'PENDING_APPROVAL' | 'UNDONE' | 'REJECTED'`; verdict `'CORRECT' | 'FIXED'`.

- [ ] **Step 1: Failing tests:** (a) each `AdminStore` method round-trips on `MemoryAdminStore` and on `PostgresAdminStore` over an in-process PGlite; (b) `buildServer` with `databaseUrl: 'file:<tmpdir>'`, seed on, create a receipt, close, build again on the same dir → the receipt and one recorded usage row are still there, and the demo shop is not seeded twice.
- [ ] **Step 2-4:** run (FAIL) → implement → `npx vitest run tests/admin-store.test.ts --reporter=dot` PASS.
- [ ] **Step 5: Commit** `feat(api): DATABASE_URL=file: stores data in PGlite on disk; admin store tables`

### Task 2: Record AI usage (spec §4.2 first bullet, §4.5 cost)

**Files:**
- Modify: `apps/api/src/routes/ai.ts` (`createGemini` at ~line 175 gets `onUsage`; parse-voice and parse-image routes write the row after `captureVoiceLog`/draft creation so `voiceLogId` and `draftId` are known), `apps/api/src/routes/whatsapp.ts` / `apps/api/src/services/whatsapp.ts` (same for bot parses)
- Create: `apps/api/src/services/adminMetrics.ts`
- Test: `apps/api/tests/admin-metrics.test.ts` (new)

**Interfaces:**
- Consumes: `AdminStore.recordUsage`, voice-log records (`ctx.voiceLog.list`) with `label.invoiceId`.
- Produces: `computeShopMetrics(input: { usage: AiUsageRow[]; voiceLogs: VoiceLogRecord[]; invoiceCount: number }): { aiCostInr: number; costPerBillInr: number | null; costPerApprovedBillInr: number | null; spendWithoutBillInr: number; lineAccuracy: number | null; recordingsLabelled: number }` and `lineAccuracyOf(record: VoiceLogRecord): number | null` (spec §4.5: KEPT diffs ÷ max(parsed lines, final lines not in `addedByOwner`); null when unlabelled).

- [ ] **Step 1: Failing tests:** two usage rows (₹0.40, ₹0.60) on two voice-log records labelled with the same invoice + one row with no bill (₹0.25) → `costPerApprovedBillInr` 1.00, `spendWithoutBillInr` 0.25; a labelled record with diffs `[KEPT, EDITED_QTY]` and 2 final lines → accuracy 0.5; a parse-voice request through the route with a fake Gemini that reports usage → one `ai_usage` row with that shop, the voice-log id and the draft id.
- [ ] **Step 2-4:** FAIL → implement → PASS (only these test files).
- [ ] **Step 5: Commit** `feat(api): record AI usage per request; accuracy and cost metrics`

### Task 3: Knowledge changes: record, gate, undo, approve (spec §4.2)

**Files:**
- Modify: `apps/api/src/services/knowledge.ts` (pakka flag/category writes at ~lines 128-160 go through the gate), `apps/api/src/routes/core.ts` (alias POST at ~line 205 records an `ALIAS` change when the request is a Verify-teach, i.e. body `{ alias, source: 'VERIFY' }`; plain owner alias adds are not knowledge changes)
- Modify: the place that serves knowledge GST suggestions for new items / drafts (`gstSource: 'KNOWLEDGE'`): only approved `USUAL_GST` rows are offered
- Modify: `apps/mobile/src/services/api.ts` (Verify alias teach sends `source: 'VERIFY'`), `apps/mobile/src/services/sync.ts` (~line 335: pulled items replace each item's `aliases`, not merge)
- Create: `apps/api/src/services/knowledgeChanges.ts`
- Test: `apps/api/tests/knowledge-changes.test.ts` (new), `apps/mobile/tests/sync.test.ts` (add)

**Interfaces:**
- `proposeChange(ctx, c: KnowledgeChangeInput): Promise<KnowledgeChangeRow>` — applies and records `APPLIED` for `ALIAS`/`USUAL_RATE`; records `PENDING_APPROVAL` without applying for the GST kinds (dedupe/replace per spec §4.2).
- `undoChange(ctx, id: string): Promise<{ ok: true } | { ok: false; code: 'CHANGED_SINCE' | 'NOT_APPLIED' }>`
- `decideChange(ctx, id: string, decision: 'APPROVE' | 'REJECT'): Promise<{ ok: true } | { ok: false; code: 'CHANGED_SINCE' | 'NOT_PENDING' }>`

- [ ] **Step 1: Failing tests:** refresh that would flip an item to kacha → item unchanged, one `PENDING_APPROVAL PAKKA_FLAG` row; refresh again with same proposal → still one row; approve → item flag changes, row `APPLIED`; owner PATCHes the flag, then approve a newer pending change → `CHANGED_SINCE`, flag unchanged, row `REJECTED`; Verify-teach alias → alias on item + `APPLIED ALIAS` row; undo → alias gone, row `UNDONE`; undo after the owner re-added that alias by hand → still `ok` only if the current alias list still equals `after` (else `CHANGED_SINCE`). Mobile: a pull where the server item lost an alias removes it locally.
- [ ] **Step 2-4:** FAIL → implement → PASS (these test files only; rebuild nothing).
- [ ] **Step 5: Commit** `feat: knowledge changes are recorded; GST and pakka changes wait for approval; undo`

### Task 4: Admin login and routes (spec §4.3, §4.4 data)

**Files:**
- Create: `apps/api/src/routes/admin.ts`; register in `apps/api/src/server.ts` only when `config.adminPassword` is set
- Modify: `apps/api/src/config.ts` (`ADMIN_PASSWORD`), `apps/api/src/services/auth.ts` (allow `role: 'ADMIN'` tokens with no shop; `requireAdmin` middleware), `.env.example`
- Test: `apps/api/tests/admin-routes.test.ts` (new)

**Interfaces (all JSON, admin JWT required except login):**
- `POST /api/admin/login {password}` → `{token}`; wrong password 401; more than 5 attempts per minute per IP → 429.
- `GET /api/admin/overview?days=7` → per shop `{shopId, name, billsToday, bills7d, recordings7d, lineAccuracy, aiCostInr, costPerApprovedBillInr, spendWithoutBillInr, pendingApprovals}` + totals + `daily: {date, lineAccuracy, aiCostInr}[]`.
- `GET /api/admin/recordings?shopId&unreviewed&from&to` → list sorted by accuracy ascending (unlabelled last) `{id, shopId, createdAt, transcript, lineAccuracy, reviewed, pulled}`.
- `GET /api/admin/recordings/:id` → record (parsed lines, `unreadText` if stored, label final lines + diffs) + review if any. `GET /api/admin/recordings/:id/audio` streams the file with its mime type.
- `POST /api/admin/recordings/:id/review {verdict, expected?}` → saves `parser_reviews` (`CORRECT` copies expected from the label's final lines).
- `GET /api/admin/knowledge/changes?status&shopId&kind`, `POST /api/admin/knowledge/changes/:id/undo`, `POST /api/admin/knowledge/changes/:id/decide {decision}` (409 on `CHANGED_SINCE`). `GET /api/admin/knowledge/global` (read-only `GlobalItemKnowledge[]`).
- `GET /api/admin/shops`, `GET /api/admin/shops/:shopId/{items,parties,invoices,drafts}` (read-only; reuse repository list methods).

- [ ] **Step 1: Failing tests:** no `ADMIN_PASSWORD` → `/api/admin/login` 404; wrong password 401; 6th attempt in a minute 429; for every admin GET route: shop token → 403, admin token → 200; review POST then recordings list shows `reviewed: true`; decide on a stale change → 409.
- [ ] **Step 2-4:** FAIL → implement → PASS (this file only).
- [ ] **Step 5: Commit** `feat(api): admin login and admin routes`

### Task 5: Admin web app shell, Overview and Shops (spec §4.4 pages 1 and 4)

**Files:**
- Create: `apps/admin/` (`package.json` name `@kirana/admin`, Vite + React 18 + TypeScript, `vitest` with jsdom), `apps/admin/src/{main.tsx,App.tsx,api.ts,pages/Login.tsx,pages/Overview.tsx,pages/Shops.tsx}`
- Modify: `apps/api/src/server.ts` (serve `apps/admin/dist` at `/admin` with `@fastify/static`, SPA fallback to `index.html`, only when `ADMIN_PASSWORD` is set), root `package.json` (`"build:admin"`; `typecheck`/`test` include the new workspace)
- Test: `apps/admin/tests/api.test.ts`, `apps/admin/tests/overview.test.tsx`

**Interfaces:**
- `api.ts`: `login(password): Promise<void>` (token in `sessionStorage`), `get<T>(path): Promise<T>`, `post<T>(path, body): Promise<T>`; a 401 clears the token and shows Login.
- Hash routing: `#/overview`, `#/recordings`, `#/recordings/:id`, `#/knowledge`, `#/shops/:shopId`.
- Chart: one small dependency is fine (builder's choice); the cost card shows "Estimated: Gemini prices not yet confirmed".

- [ ] **Step 1: Failing tests:** `api.get` sends the bearer token and clears it on 401; Overview renders one row per shop from a mocked `/overview` response with ₹ values to 2 decimals. API test: `GET /admin` serves `index.html` when the password is set, 404 when not.
- [ ] **Step 2-4:** FAIL → implement → `npx vitest run --reporter=dot` in `apps/admin` + the API static test PASS.
- [ ] **Step 5: Commit** `feat(admin): admin web app with login, overview and shop browser`

### Task 6: Parser review page (spec §4.4 page 2)

**Files:** Create `apps/admin/src/pages/{Recordings.tsx,RecordingDetail.tsx}`, `apps/admin/src/lineDiff.ts`; Test `apps/admin/tests/lineDiff.test.ts`, `apps/admin/tests/recordingDetail.test.tsx`

**Interfaces:** `lineDiff(understood: ParsedLine[], approved: FinalLine[], diffs: LabelDiff[]): { left?: ParsedLine; right?: FinalLine; kind: 'KEPT' | 'EDITED_QTY' | 'EDITED_RATE' | 'CHANGED_ITEM' | 'REMOVED' | 'ADDED' }[]` (pairs by the label's `parsedIndex`/`finalIndex`; `addedByOwner` → `ADDED`).

- [ ] **Step 1: Failing tests:** `lineDiff` pairs a KEPT, an EDITED_QTY, a REMOVED and an owner-ADDED line correctly; detail page shows audio element with `src` `/api/admin/recordings/:id/audio`, the transcript, "Not understood" text, and a side-by-side table; *Correct as approved* posts `{verdict: 'CORRECT'}`; *Fix* opens an editable lines table (item, qty, unit, rate, total, action) plus party and payment, and posts `{verdict: 'FIXED', expected}` in the replay `expected` shape.
- [ ] **Step 2-5:** FAIL → implement → PASS → commit `feat(admin): parser review page`

### Task 7: Knowledge review page (spec §4.4 page 3)

**Files:** Create `apps/admin/src/pages/Knowledge.tsx`; Test `apps/admin/tests/knowledge.test.tsx`

- [ ] **Step 1: Failing tests:** *Needs approval* tab lists `PENDING_APPROVAL` rows with before → after and evidence; Approve/Reject post `decide`; a 409 shows "Changed since — nothing was applied"; *Applied* tab filters by shop and kind and has Undo; *Global* tab lists global knowledge read-only with shop counts.
- [ ] **Step 2-5:** FAIL → implement → PASS → commit `feat(admin): knowledge review page`

### Task 8: `replay:pull` (spec §4.6)

**Files:** Create `apps/api/scripts/replay-pull.ts`; Modify `apps/api/package.json` + root `package.json` (`"replay:pull"`); reuse the placeholder logic from Task 7 of the parser plan (`apps/api/tests/voice-replay/`); Test `apps/api/tests/replay-pull.test.ts`

**Interfaces:** `pullReviews(store: AdminStore, voiceLog: VoiceLogStore, casesDir: string): Promise<{ written: string[]; skipped: string[] }>` — writes/updates `<casesDir>/<voiceLogId>.json` with `status: "confirmed"`, `expected` from the review, names replaced, then `markReviewsPulled`.

- [ ] **Step 1: Failing test:** a `FIXED` review on a record whose transcript contains a known party name → case file written, `status: confirmed`, name replaced by `CUSTOMER_1`, review marked pulled; running again writes nothing new.
- [ ] **Step 2-5:** FAIL → implement → PASS → commit `feat(api): replay:pull turns admin reviews into confirmed replay cases`

### Task 9 (orchestrator): docs and final check

- [ ] `AGENTS.md`: §2 repo map (`apps/admin`), §3 commands (`build:admin`, `replay:pull`, `ADMIN_PASSWORD`, `DATABASE_URL=file:`), §4 admin routes, §6 known issues (not verified in a browser by the owner; Gemini prices placeholder), test baseline. Align §7 rule 7 with lean-agent-builds (only the orchestrator updates test counts).
- [ ] `docs/HANDOVER.md`: how to open the admin tool locally.
- [ ] Full `npm run typecheck && npm test` once; report counts.

## Order and parallelism

Task 1 first. Then Tasks 2, 3, 4 in sequence (all touch `server.ts`/routes); Task 5 may start after Task 4's interface is merged. Tasks 6 and 7 in parallel after Task 5. Task 8 after Tasks 1 and 4. Task 9 last.

---

## Queued after the admin tool (owner, 30 Nov 2026)

Owner decision (30 Nov): real customer names are kept in this local environment for debugging. No name masking is required for now (privacy before real shops is in `docs/FUTURE_DISCUSSIONS.md`).

### Task 8 change: `replay:pull` keeps names by default

`pullReviews(..., options?: { maskNames?: boolean })`, default `false`; `npm run replay:pull -- --mask` turns masking on. The Task 8 test covers both.

### Task 10: Loose goods never silently match a packet item

**Files:** `apps/api/src/services/gemini.ts` (`postProcessRawLines`, item matching around `MIN_GUESS_SCORE`); Test: `apps/api/tests/voice-loose-vs-packet.test.ts` (new)

Rule: when the spoken line has a weight or volume unit (Kg, gm, Ltr, ml, pao, chhatak) and the best candidate is **not** a loose item and matched **neither** its exact name **nor** an alias (it only shares a word or sounds alike), it is not auto-matched. A loose candidate with score ≥ 0.72 wins; otherwise the line becomes a new item (loose, unit as spoken) marked Check, with the packet item offered as a candidate.

- [ ] Failing tests (demo seed): `{itemText:"aloo", qty:2, unit:"Kg", spokenAmount:520}` → new item "Aloo", 2 Kg, ₹520, `isNewItem`, Bikaji Aloo Bhujia in `itemCandidates`, not billed as packets; `{itemText:"bhujia", qty:2, unit:"Pkt"}` still matches Bikaji Aloo Bhujia (count unit, unaffected); `{itemText:"cheeni", qty:2, unit:"Kg"}` still auto-matches Sugar (Loose Cheeni); an item whose alias equals the spoken word still matches even if packed.
- [ ] Commit `fix(api): spoken weight never silently matches a packet item`

### Task 11: Replay scorer accepts catalog names; replay seed has the case customers

**Files:** `apps/api/tests/voice-replay/score.ts`, `apps/api/tests/voice-replay.test.ts`, `apps/api/tests/voice-replay/cases/*.json` (expected `item` fields only if needed)

- `sameItem(expected, got)` also passes when `expected` equals (normalised) the spoken `itemText` of that line or any alias of the matched catalog item ("Shakkar" vs "Sugar (Loose Cheeni)" when `shakkar` was spoken).
- The replay seed adds one party per customer name or placeholder that appears in a confirmed case's `expected.party`, so party checks can pass.
- [ ] Failing test: a scoring unit test for both rules; then the replay suite stays green (9 confirmed enforced).
- [ ] Commit `test(api): replay scorer accepts catalog names; seed case customers`
