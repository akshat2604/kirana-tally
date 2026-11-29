# Admin tool

Date: 2026-11-30. Status: draft for owner approval.

## 1. Why

The owner needs one place to review what the app gets wrong and make it better: how well voice bills are understood, what the knowledge base has learned, and what the AI costs. Today none of this is visible without reading files on the server, and AI usage is not recorded at all.

Success: on a normal pilot day the owner opens `/admin`, sees accuracy and cost per shop, fixes the worst-understood recordings (each fix becomes a replay test), and approves or undoes what the knowledge base learned.

## 2. Goals, non-goals, anti-goals

Goals
1. **Parser review:** every recording with its audio, transcript, what the app understood, the approved bill, and the differences; mark correct or fix the expected bill. A reviewed recording becomes a replay case.
2. **Knowledge review:** every change the knowledge base made, per shop and global, with evidence; undo any change. GST-related changes wait for the owner's approval.
3. **Numbers:** accuracy (understood vs approved) per shop and over time; AI tokens and ₹ per bill, per shop, and per approved bill.
4. **Shop data browser** (read-only): shops, items, customers, bills, drafts.
5. Data survives restarts, stored locally, and moves to a hosted Postgres by changing one setting.

Non-goals (this round)
- The bill auditor (approved bill vs draft vs Tally); recorded in `docs/FUTURE_DISCUSSIONS.md`.
- Roles or logins for anyone but the owner.
- Server/application logs beyond the numbers above.
- Editing shop data (items, bills) from the admin tool.
- The global nickname list proposed earlier (separate knowledge-base design).

Anti-goals
- Admin access reachable with a shop's counter login, or a shop able to see another shop.
- A GST rate or pakka/kacha choice changed in a shop without the owner's approval.
- Undo that silently loses an owner's own manual choice.
- Real customer names or voices leaving the server (the tool shows them; exports stay redacted as today).

## 3. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **1 (chosen)** | Admin JSON routes `/api/admin/*` + a small React app `apps/admin` (Vite), built and served by the API at `/admin` | Comfortable for audio, line editing, diffs, charts; routes are tested like the rest; one more workspace and a build step |
| 2 | Server-rendered HTML pages from Fastify | No new workspace, but editing and diffs are clumsy and hard to test |
| 3 | Admin screens inside the phone app | Ships admin code to every shop phone; small screen. Dropped |

Storage (owner: "file based or local storage but easily adaptable to an actual db"): **PGlite on disk** through the existing `PostgresRepository` and Drizzle migrations. Chosen over JSON files because it is the real Postgres schema, so a hosted Postgres later is only a new `DATABASE_URL`.

## 4. Design

### 4.1 Storage
- `DATABASE_URL=file:<dir>` (e.g. `file:./data/kiran-db`, git-ignored) opens PGlite at that folder via the existing `PostgresRepository`; `postgres://…` keeps working as today; unset keeps the in-memory demo. Migrations run on startup as today.
- The voice-log audio and records stay in `data/voice-log` (files, unchanged).
- Where it runs (*my call*, consistent with `docs/PILOT_PLAN.md`): PGlite on disk is for the owner's Mac during development and early testing. The pilot server (DigitalOcean) uses its managed Postgres through `DATABASE_URL`, as already planned. A hosted container's disk may be wiped on redeploy, so the voice-log folder there needs a persistent volume; this is noted in `docs/FUTURE_DISCUSSIONS.md` for the deploy step.
- New tables (Drizzle migration):
  - `ai_usage`: id, shopId, at, channel, model, promptTokens, outputTokens, costInr, voiceLogId?, draftId?. No invoice column: the link to an approved bill goes through the voice-log record's label (one invoice can have many recordings).
  - `knowledge_changes`: id, shopId? (null = global), at, kind (`ALIAS`, `PAKKA_FLAG`, `USUAL_RATE`, `USUAL_GST`, `PAKKA_CATEGORY`), itemId?, before, after, evidence (JSON: bill counts, shares, confidence), status (`APPLIED`, `PENDING_APPROVAL`, `UNDONE`, `REJECTED`), decidedAt?.
  - `parser_reviews`: id, voiceLogId, shopId, reviewedAt, verdict (`CORRECT`, `FIXED`), expected (lines, party, payment, unread — same shape as replay case `expected`).

### 4.2 Recording changes
- **AI usage:** wire `GeminiService`'s existing `onUsage` hook to write an `ai_usage` row for every Gemini call (counter voice, photo, WhatsApp), with the voice-log record id and draft id of that call.
- **Knowledge changes:** every place the knowledge base writes to a shop (learned alias on Verify, `onPakkaBillByDefault` from a refresh, pakka category) writes a `knowledge_changes` row with before/after and evidence.
  - Applies right away (`APPLIED`): aliases, usual rate.
  - Waits (`PENDING_APPROVAL`, not applied until approved): anything that changes a GST rate or decides whether an item goes on the GST bill (`USUAL_GST` used for new items, `PAKKA_FLAG`, `PAKKA_CATEGORY`). *My call:* pakka/kacha decides whether GST is charged, so it counts as GST.
  - Undo restores `before` only if the current value still equals `after`; otherwise it reports "changed since" and does nothing (protects a later manual choice).
  - While a change is pending, the shop keeps its current value; a later refresh that proposes the same change does not create a second row, and one that proposes a different value replaces the pending row. Approval applies `after` only if the current value still equals `before`; otherwise it reports "changed since" and the row is closed as `REJECTED` (*my call*, mirrors undo).
  - Undoing an alias removes it on the server; the phone drops it the next time it pulls items, since items carry their aliases. The builder checks that the phone replaces (not merges) an item's alias list on pull; if it merges, that is fixed in the same task.

### 4.3 Admin login
- `ADMIN_PASSWORD` (env) → `POST /api/admin/login` returns an admin JWT (`role: ADMIN`, 12 h). All `/api/admin/*` routes require it; shop tokens get `403`. No `ADMIN_PASSWORD` set → admin routes are off (404). Login attempts are rate-limited (5 per minute per IP).

### 4.4 Pages
1. **Overview:** per shop: bills today/7 days, recordings, accuracy, AI ₹ per approved bill, pending GST approvals. Totals across shops. A line chart of accuracy and cost per day.
2. **Parser review:** list of recordings, worst accuracy first, filters (shop, unreviewed, date). Detail: audio player, transcript, "Not understood" text, understood lines vs approved lines side by side with differences marked, current replay status. Actions: *Correct as approved* (expected = approved bill) or *Fix* (edit lines, party, payment) → saves a `parser_reviews` row.
3. **Knowledge review:** two tabs. *Needs approval* (GST-related, approve/reject). *Applied* (filter by shop, kind, date; undo). Global knowledge listed read-only with shop counts.
4. **Shops:** read-only lists of a shop's items, customers, bills and drafts.

### 4.5 Metrics (definitions)
- **Line accuracy** of a recording = understood lines whose label diff is `KEPT` ÷ max(understood lines, approved lines from voice). Unlabelled recordings are excluded. Shop and daily figures are averages over recordings.
- **Cost per bill** = sum of `ai_usage.costInr` for a shop and period ÷ bills in that period. **Cost per approved bill** = sum of usage rows whose voice-log record is labelled with an invoice ÷ distinct such invoices (every recording that fed a bill counts toward it). Usage that never became a bill is shown separately as "AI spend without a bill". Gemini prices in `config.ts` are placeholders until confirmed; the page says so.

### 4.6 Replay cases from reviews
`npm run replay:pull` reads `parser_reviews` (from the configured database) and writes/updates `apps/api/tests/voice-replay/cases/<id>.json` with `status: "confirmed"`, names replaced by placeholders as in the parser design §4.8. The owner commits them. The admin page shows which reviews are not yet pulled.

## 5. Order of work
1. PGlite-on-disk storage + the three tables.
2. AI usage recording; knowledge change recording with the approval gate and undo (server only, tested).
3. Admin login and `/api/admin/*` routes for every page.
4. `apps/admin` React app served at `/admin`: Overview, Parser review, Knowledge review, Shops.
5. `replay:pull`.

Depends on the voice parser build (replay case format, `unreadText`). Executed by the Sonnet orchestrator with Haiku workers, following the `lean-agent-builds` skill.

## 6. Owner answers
- Users: only the owner, for now (30 Nov).
- Main use: review parser and knowledge-base suggestions; accuracy; tokens/cost per bill and per approved bill (30 Nov).
- Knowledge suggestions apply right away with undo; GST waits for the owner (30 Nov).
- Storage: local files, easy to move to a real database (30 Nov).
- Approach 1 (30 Nov).

## 7. Left to the builder
Visual design (plain, readable tables; English only, since it is the owner's tool), chart library, exact route names, pagination sizes, file layout inside `apps/admin`.
