# Voice Parser Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI decides what was meant; the app decides money and stock; nothing heard is ever lost; a replay set guards every change.

**Architecture:** Gemini reply is read field by field (`apps/api/src/services/gemini.ts`). A new coverage check returns words no line used as `unreadText`, which the phone shows as blocking "Not understood" rows. Schema v2 adds `rateUnit`; the server stops re-reading phrases with patterns when the AI gave a value. A replay suite of logged recordings runs in `npm test` (saved AI replies) and by hand (live audio).

**Tech Stack:** TypeScript ESM, Zod, Fastify, Vitest, Expo / React Native, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-11-29-voice-parser-split-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- Every user-facing string goes in both `en` and `hi` in `apps/mobile/src/i18n/translations.ts`.
- Money is paise-exact; AI arithmetic never reaches a bill (spec §2 anti-goals).
- No existing test is deleted. An expectation may change only where this plan changes behaviour on purpose; list each such change in the commit message.
- The phone offline parser (`parseQuickOrderText`) and the server typed-text fallback (`deterministicParseTextOrder`, `parseSingleFallbackLine`) get no new language rules.
- Each worker runs only its workspace tests (`npm test --workspace=@kirana/api` etc.); the orchestrator runs `npm run typecheck && npm test` once after merging.
- Never commit `.env` or `data/voice-log/`. Commit messages end with `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>` (workers) or the orchestrator's own model line.

## Review Focus

1. A Gemini reply with one bad field next to a good line: the good line must still reach the cart (Task 1 test).
2. Normal speech with greetings, customer cue words and "aur" must produce **no** "Not understood" rows (Task 2 test with the logged "Ram Ram sa! …" transcript).
3. Hindi (Devanagari) transcript with Latin `rawText` from the AI, or the reverse: matched words must not show as unread (Task 2 test).
4. A late (queued) recording containing "hata do" must not remove a cart line (Task 5 test).
5. A new item whose GST came from no source must not be billable until a slab is tapped, even after Verify (Task 8 test).

---

### Task 1: Read the AI reply leniently (spec §4.2)

**Files:**
- Modify: `apps/api/src/services/gemini.ts` (`RawExtractedLineSchema`, `RawGeminiExtractionSchema`, `callGeminiJson`, `AiParseResult`)
- Test: `apps/api/tests/voice-lenient.test.ts` (new)

**Interfaces:**
- Produces: `RawGeminiExtraction.unreadText: string[]` (default `[]`); `AiParseResult.unreadText: string[]`.
- Produces: `readGeminiExtraction(json: unknown): RawGeminiExtraction` (exported; never throws for an object input).

- [ ] **Step 1: Write failing tests** using `GeminiService` with a fake `fetchFn` returning a reply whose `lines` are `[good, bad]`, where good = `{rawText:"2 kilo cheeni", itemText:"cheeni", qty:2, unit:"Kg"}`. One test per flaw in `bad` or the top level: `qty: 0`; `qty: "do"`; `paymentMode: "NAKAD"`; `invoiceDate: "29/11/2026"`; `rawText: ""` with no other fields. Each asserts `result.lines.some(l => l.itemText === 'cheeni')` and does not throw. For the empty bad line, also assert `result.unreadText` is `[]` (nothing to show). For `qty: "do"` assert the bad line's `rawText` appears in `result.unreadText` when the line has no other usable field.
- [ ] **Step 2: Non-JSON test:** reply text `Transcript: do kilo cheeni` (not JSON) → no throw, `result.lines` empty, `result.unreadText` equals `['Transcript: do kilo cheeni']`.
- [ ] **Step 3: Run** `npm test --workspace=@kirana/api -- voice-lenient` → FAIL.
- [ ] **Step 4: Implement.** Every optional field uses `.catch(null)` / `.catch(undefined)`; numbers accept numeric strings (`"2"` → 2) and drop ≤ 0; `paymentMode`/`voucherType` unknown → undefined; bad date → null. A line with no `itemText`, `qty`, `spokenAmount` and `unitRate` after reading becomes an `unreadText` entry (its `rawText`, if non-empty) instead of a line. `JSON.parse` failure → `{transcript: raw text, lines: [], unreadText: [raw text]}`. Empty content still throws (existing "didn't catch that" path).
- [ ] **Step 5: Run** the api workspace tests → PASS (fix only expectations this task changes on purpose).
- [ ] **Step 6: Commit** `feat(api): read Gemini reply field by field; bad values never drop a recording`

### Task 2: Coverage check (spec §4.4)

**Files:**
- Create: `apps/api/src/services/voiceCoverage.ts`
- Modify: `apps/api/src/services/gemini.ts` (`parseVoiceOrder`: when `source === 'GEMINI'`, merge result into `unreadText`), `apps/api/src/routes/ai.ts` (return `unreadText` in the parse-voice response next to `transcript`)
- Test: `apps/api/tests/voice-coverage.test.ts` (new)

**Interfaces:**
- Produces: `findUnreadSpans(transcript: string, used: readonly string[], extraFiller?: readonly string[]): string[]` — `used` = every line `rawText`, `partyText`, and the AI's `unreadText`. Returns runs of consecutive unused words, in transcript order; a run made only of filler words is dropped.
- Produces: `FILLER_WORDS: readonly string[]` (first version: greetings "ram ram sa", "namaste"; joiners "aur", "and", "ji", "bhi", "add", "items", "item", "price", "per", "is", "customer", "name", "naam"; payment cues reused from `CREDIT_HINT_RE`/`UPI_HINT_RE`; their Devanagari forms).

- [ ] **Step 1: Failing tests:**
  - `findUnreadSpans('2 kilo cheeni aur 5 kilo atta', ['2 kilo cheeni'])` → `['5 kilo atta']`.
  - `findUnreadSpans('Ram Ram sa! Vimal do packet', ['Vimal do packet'])` → `[]`.
  - Devanagari digits and script: `findUnreadSpans('२ किलो चीनी', ['2 kilo cheeni'])` → `[]` (normalise digits; compare by `phoneticSkeleton` from `@kirana/shared` after transliteration if available, otherwise per-word skeleton).
  - Sound-alike spelling: `findUnreadSpans('do kilo shakkar', ['do kilo shakar'])` → `[]`.
  - A lone number left over counts: `findUnreadSpans('cheeni 50 rupaye 30', ['cheeni 50 rupaye'])` → `['30']`.
  - Integration: Gemini fake reply whose lines cover only part of the transcript → `result.unreadText` contains the rest; the route response includes `unreadText`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Normalise both sides: lower-case, Devanagari digits → 0-9, strip punctuation. **Step 4: Run** api tests → PASS.
- [ ] **Step 5: Commit** `feat(api): coverage check returns words no bill line used`

### Task 3: "Not understood" rows on the phone (spec §4.5, first three bullets)

**Files:**
- Modify: `apps/mobile/src/services/api.ts` (`parseVoice` result: `unreadText: string[]`, read from `parsed.unreadText` or top-level, default `[]`)
- Modify: `apps/mobile/src/store/billingLogic.ts`, `apps/mobile/src/store/draftCart.ts`, `apps/mobile/src/store/useKiranStore.ts`
- Modify: Bill screen in `apps/mobile/src/screens/` (the file that renders cart rows and the make-bill button; find it by `cartLinesNeedingVerification`)
- Modify: `apps/mobile/src/i18n/translations.ts`
- Test: `apps/mobile/tests/unreadNotes.test.ts` (new), `apps/mobile/tests/translations.test.ts` keeps passing

**Interfaces:**
- Produces: `interface UnreadNote { id: string; text: string }`; store state `unreadNotes: UnreadNote[]`, persisted with the draft cart; actions `dismissUnreadNote(id)`, `resolveUnreadNote(id)` (removes it after the item editor saves a line).
- Produces: `canMakeBill(cart: readonly CartLine[], notes: readonly UnreadNote[]): boolean` in `billingLogic.ts` = no `cartLinesNeedingVerification` and `notes.length === 0`.

- [ ] **Step 1: Failing tests:** `canMakeBill([verifiedLine], [{id:'u1', text:'5 kilo atta'}])` → false; with `[]` → true. Draft cart round-trip keeps `unreadNotes`. Translations test: new keys exist in `en` and `hi`.
- [ ] **Step 2: Run** `npm test --workspace=@kirana/mobile` → FAIL. **Step 3: Implement.** After an online voice parse, append one `UnreadNote` per `unreadText` entry (even when zero item lines came back: then no "didn't catch that" card if notes exist). Row text: en `Not understood: "{text}"`, actions `Add as item` / `Dismiss`; hi `समझ नहीं आया: "{text}"`, `सामान जोड़ें` / `हटाएँ`. "Add as item" opens the existing `BillItemEditor` with the name prefilled from `text`; the make-bill button uses `canMakeBill`.
- [ ] **Step 4: Run** mobile tests → PASS. **Step 5: Commit** `feat(mobile): show words the app did not understand; block the bill until fixed or dismissed`

### Task 4: Timeouts and retries (spec §4.5, fourth bullet first half)

**Files:**
- Modify: `apps/mobile/src/services/api.ts` (`parseVoice` uses a 30000 ms timeout; others keep `timeoutMs` 12000)
- Modify: `apps/api/src/services/gemini.ts` (`callGeminiJson`: one retry on fetch abort/network error or HTTP 5xx; no retry on 4xx or a malformed reply)
- Modify: `apps/mobile/src/services/sync.ts` (queued AI input with `attempts >= 3` is not retried; it moves to `failedAiInputs` with its transcript text for the UI)
- Test: `apps/api/tests/voice-lenient.test.ts` (add), `apps/mobile/tests/sync.test.ts` (add)

**Interfaces:**
- Produces: `MAX_AI_ATTEMPTS = 3` exported from `sync.ts`; snapshot field `failedAiInputs: PendingAiInput[]` (default `[]`).

- [ ] **Step 1: Failing tests:** fake fetch returning 503 then a good reply → one result, `fetch` called twice; 400 → throws after one call. Sync: queued input with `attempts: 2` failing once more → lands in `failedAiInputs`, not `pendingAiQueue`; a fake client records `parseVoice` was called with a 30000 timeout (expose `timeoutMs` option on the call).
- [ ] **Step 2-4:** run → FAIL, implement, run api + mobile tests → PASS. A failed item shows in the existing offline-queue UI as failed with its transcript (en `Could not read this recording` / hi `यह रिकॉर्डिंग पढ़ी नहीं जा सकी`).
- [ ] **Step 5: Commit** `feat: voice waits 30 s, server retries AI once, queued recordings stop after 3 tries`

### Task 5: Late recordings go back to the open bill (spec §4.5, fourth bullet second half)

**Files:**
- Modify: `apps/mobile/src/services/sync.ts` (return the parse result of each replayed voice input in the sync report: `report.aiResults: { queuedId: string; result: ParseVoiceResult }[]`)
- Modify: `apps/mobile/src/store/billingLogic.ts` (`applyLateVoiceResult`), `apps/mobile/src/store/useKiranStore.ts` (after sync, apply results to the open cart; a queued input carries `cartSessionId` of the bill that was open when recorded)
- Test: `apps/mobile/tests/voiceCart.test.ts` (add)

**Interfaces:**
- Produces: `applyLateVoiceResult(cart: CartLine[], notes: UnreadNote[], result: ParseVoiceResult): { cart: CartLine[]; notes: UnreadNote[] }`. ADD lines are added with `needsCheck: true`; SET and REMOVE lines are not applied and become `UnreadNote`s with their `rawText`; `unreadText` becomes notes.
- If the bill with that `cartSessionId` is no longer open, behaviour is unchanged (draft in Orders).

- [ ] **Step 1: Failing tests:** cart has cheeni; late result has `REMOVE cheeni (rawText "cheeni hata do")` and `ADD maggi 2` → cart still has cheeni, maggi added with `needsCheck`, one note `cheeni hata do`.
- [ ] **Step 2-4:** FAIL → implement → PASS (mobile tests).
- [ ] **Step 5: Commit** `feat(mobile): a late voice result joins the open bill; late corrections are shown, not applied`

### Task 6: Schema v2, prompt, and app-side checking (spec §4.1, §4.3)

**Files:**
- Modify: `apps/api/src/services/gemini.ts` (`RawExtractedLineSchema` adds `rateUnit`; `buildCompactCatalogSummary`, `buildVoicePrompt`, `buildImagePrompt`; `postProcessRawLines`)
- Create: `apps/api/src/services/voicePromptExamples.ts` (the worked examples as data: `{ id, said, output }[]`, rendered into the prompt)
- Test: `apps/api/tests/voice-schema-v2.test.ts` (new)

**Interfaces:**
- Produces: `VOICE_PROMPT_EXAMPLES: readonly { id: string; said: string; output: Record<string, unknown> }[]` (includes ids `village-rate` = "3 kilo kele, 1 kilo kela 50 rupe" → one line itemText "kele", qty 3, unit "Kg", unitRate 50, rateUnit "Kg"; and `char-char-sau` = "do vimal do tansen char char sau rupaye" → two lines qty 2 each, spokenAmount 400 each).
- `postProcessRawLines` gains option `trustAiFields: boolean` (true when source is GEMINI): when true, phrase patterns run only for fields the AI left null.

- [ ] **Step 1: Failing tests:**
  - `buildVoicePrompt(ctx)` output contains no party name, alias or GSTIN from `ctx.parties`, and no item `sellingPrice` value; it contains every item name; same for `buildImagePrompt` (parties absent).
  - Prompt contains the rule text `write itemText as heard` and `copy rawText from your transcript`.
  - Fake Gemini reply for `village-rate` with a catalog banana item sold by Kg → one line, qty 3, rate 50, total ₹150, not flagged.
  - Same reply for an item with baseUnit `Pcs` and no weight per piece → line total 0 and `status: 'CLARIFY'` (blocks the bill).
  - A reply whose `itemText` is `"kele"` and `rawText` contains "3 kilo kele" with qty 3: result keeps qty 3 (phrase re-reading does not override).
  - Party resolution still works: reply `partyText: "ramesh ji"`, transcript has "khata" → party AUTO_MATCH Ramesh Sharma (demo seed).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Total for a rate with `rateUnit`: convert qty into the rate's unit with `@kirana/shared` unit helpers; not convertible → total 0, CLARIFY with reason `Rate is per {rateUnit} but item is sold per {unit}`.
- [ ] **Step 4: Run** api tests → PASS. Expect some older Gemini-path expectations to change; list them in the commit.
- [ ] **Step 5: Commit** `feat(api): AI reports meaning (rateUnit, verbatim names); no customer list or prices sent; server trusts AI fields`

### Task 7: Replay test set (spec §4.8)

**Files:**
- Create: `apps/api/tests/voice-replay/cases/<id>.json` (one per logged record with usable speech), `apps/api/tests/voice-replay/EXPECTED.md`, `apps/api/tests/voice-replay.test.ts`, `apps/api/scripts/replay-live.ts`
- Modify: `apps/api/package.json` and root `package.json` (`"replay:live"` script)

**Interfaces:**
- Case file: `{ id, recordId, status: "draft" | "confirmed", transcript, modelOutput, expected: { party?: string|null, paymentMode?: string, lines: { item: string; qty: number; unit: string; rate?: number; total: number; action?: "ADD"|"SET"|"REMOVE" }[], unread: string[] } }`. Real person names in `transcript`/`modelOutput` replaced by `CUSTOMER_1`, `CUSTOMER_2` … (same placeholder per name across files).
- `scoreCase(c, result): { lineScore: number; failures: string[] }` exported from the test helper file `apps/api/tests/voice-replay/score.ts`.

- [ ] **Step 1:** Generate case files from `data/voice-log/records/*/*.jsonl` (`modelOutput` = `rawModelOutput`). Draft `expected` from each transcript (rate phrase rules per spec §1; e.g. the banana record → 3 Kg kele @ ₹50/Kg = ₹150). All start `status: "draft"`. Write the same drafts in `EXPECTED.md` as one short readable list per case for the owner to correct.
- [ ] **Step 2: Test:** `voice-replay.test.ts` runs each case's `modelOutput` through `GeminiService` with a fake fetch and the demo seed catalog; `confirmed` cases must score 1.0; `draft` cases are reported (`console.info` with failures) and never fail the run.
- [ ] **Step 3: Live script:** `npm run replay:live` reads cases that have audio in `data/voice-log/audio/…`, calls the real Gemini (needs `GEMINI_API_KEY`), prints per-case score and a list of cases worse than the last run (stored in `data/voice-log/replay-last.json`, git-ignored). Not run in CI.
- [ ] **Step 4: Run** api tests → PASS. **Step 5: Commit** `test(api): voice replay set from logged recordings (drafts for owner review) + live replay script`

### Task 8: Ask GST for new items at the counter (spec §4.6)

**Files:**
- Modify: `packages/shared/src/provisional-item.ts` (keep `PROVISIONAL_DEFAULT_GST_SLAB` as a placeholder value but return `gstSource: 'DEFAULT' | 'HINT' | 'GIVEN'` with the line)
- Modify: `apps/mobile/src/store/billingLogic.ts` (`CartLine.gstNeedsPick?: boolean`; `invoiceLineToCartLine` sets it for new items whose GST source is not `GIVEN`/item; `cartLinesNeedingVerification` includes `gstNeedsPick` lines even when `verified`)
- Modify: item editor (`BillItemEditor`) so picking a slab clears `gstNeedsPick`; a hinted slab is pre-selected but still needs the tap; row shows `GST?` (hi `GST?`)
- Test: `packages/shared` provisional test (add), `apps/mobile/tests/verification.test.ts` (add)

- [ ] **Step 1: Failing tests:** new item with no hint → `gstSource: 'DEFAULT'`; cart line from it has `gstNeedsPick: true`; after `verifyCartLine` it is still in `cartLinesNeedingVerification`; after `setLineGst(cart, id, 18)` it is not. A catalog item never gets `gstNeedsPick`.
- [ ] **Step 2-4:** FAIL → implement → shared + mobile tests PASS (rebuild shared: `npm run build --workspace=@kirana/shared`).
- [ ] **Step 5: Commit** `feat: counter asks GST for new items instead of a silent 5%`

### Task 9: Keep at most 100 recordings (spec §4.7)

**Files:**
- Modify: `apps/api/src/services/voiceLogStore.ts` (`FileVoiceLogStore`)
- Test: `apps/api/tests/voice-log.test.ts` (add)

**Interfaces:**
- Produces: `FileVoiceLogStore.pruneAudio(shopId: string, keep = 100): Promise<number>` (returns files deleted); called at the end of `saveAudio`. Pinned record ids are read from `<rootDir>/pinned.json` (`string[]`; Task 7's live script writes the ids of cases with audio). Pinned files are never deleted and do not count toward `keep`. Text records are untouched.

- [ ] **Step 1: Failing test:** temp dir, save 103 audio files for one shop with 2 pinned among the oldest → 100 unpinned + 2 pinned remain; the 3 oldest unpinned are gone; records file unchanged.
- [ ] **Step 2-4:** FAIL → implement → PASS. **Step 5: Commit** `feat(api): keep at most 100 voice recordings per shop (pinned replay cases kept)`

### Task 10 (orchestrator): docs and final check

- [ ] Update `AGENTS.md` §1 rules table (AI understands / app checks; "Not understood" blocks a bill; GST asked for new items), §3 test baseline, §6 known issues (close the related ones, add what is not verified on a device), `docs/FUTURE_DISCUSSIONS.md` "Decided" table (mark built).
- [ ] Run `npm run typecheck && npm test` in the main checkout; report the counts.
- [ ] Commit `docs: voice parser split done`.

## Order and parallelism

Tasks 1 → 2 → 6 touch `gemini.ts` and run in sequence. Tasks 3, 4, 8, 9 can run in parallel with them (different files), except Task 4's `gemini.ts` change, which goes after Task 1. Task 5 after Tasks 3 and 4. Task 7 after Task 6.
