# Hotspot refactor (2026-12-01)

Owner request: "as new features keep coming in the way code was initially designed … refactor code to make future changes more easy, heavily rely on test cases so we cover all cases" → "go with all". Rule: AGENTS.md §7 rule 9.

## Status (2026-12-01, all phases complete; all 5 hotspot files < 300 lines)

| Phase | State |
|---|---|
| 0 Safety net | ✅ done |
| 1 `billing.ts` | ✅ done (137 lines of wiring) |
| 2 `whatsapp.ts` | ✅ done (barrel, 8 lines) |
| 3a voice leaf modules | ✅ done |
| 3b `postProcessRawLines` stages | ✅ done |
| 3c client / parseVoice / parseImage | ✅ done (`gemini.ts` barrel 6 lines; kacha unknown-item fix landed) |
| 4 `billingLogic.ts` | ✅ done (barrel, 36 lines) |
| 5 `useKiranStore.ts` | ✅ done (117 lines; pure action transitions + domain hooks + 74 unit tests) |
| 6 server/phone drift report + shared moves | ✅ done (`docs/refactor/server-phone-drift.md` + `@kirana/shared/shared-rules`) |

Findings are in `docs/refactor/drift-bug-list.md`. Follow-up `resolveLine` work belongs to session kirana-tally-13 (`docs/FUTURE_DISCUSSIONS.md` pointer 6).

## Goal

Split the five largest files into small modules with one job each, so that a new voice rule, bill rule or WhatsApp flow touches one short file. **No behaviour changes.** Every existing test keeps passing with its expectations untouched.

| File | Lines | Tests today | Main problem |
|---|---|---|---|
| `apps/api/src/services/gemini.ts` | 2919 | 12 test files | `postProcessRawLines` is one ~700-line function; the fallback parser, party resolution, units/packs, corrections and the HTTP client all live in one file |
| `apps/mobile/src/store/billingLogic.ts` | 2456 | 23 test files | 12 unrelated areas in one file (cart, voice cart, quick-order parser, finalize, drafts, local masters, XML preview…) |
| `apps/mobile/src/store/useKiranStore.ts` | 2239 | **none** | one ~1900-line component with 70 `useCallback`s; state changes are mixed with network calls and toasts |
| `apps/api/src/services/whatsapp.ts` | 1594 | 2 test files | transport, signatures, draft-line merging, message text and every handler in one class |
| `apps/api/src/services/billing.ts` | 1384 | several | draft GST helpers + counter sync + drafts + receipts in one class |

## Hard rules for every step

1. **Stable import paths.** Each old file stays as a barrel that re-exports the same names (`export * from './voice/…'`). No caller outside the file being split, and no test, changes its import in this refactor.
2. **Move, don't rewrite.** Code is moved verbatim (rename only private helpers if two clash). No "while I'm here" fixes. A bug found during the move goes into a findings list in the PR/commit message, not into the code.
3. **Test expectations are frozen.** Never edit an existing `expect(...)`. New tests may be added. If a test breaks, the move is wrong.
4. **One extraction = one commit**, with the workspace's tests and `tsc --noEmit` green after each.
5. **Module size target** ≤ ~400 lines; a single function ≤ ~120 lines (except where splitting it would change behaviour; then note it).
6. **No circular imports.** Lower-level modules (types, units, text helpers) never import higher ones.

## Phase 0: safety net (first, before any move)

- Add `@vitest/coverage-v8` (dev dependency, version matching the installed `vitest`) to `apps/api` and `apps/mobile`. Record line/branch coverage for the five files in `docs/refactor/coverage-baseline.md`.
- **Golden voice harness** (`apps/api/tests/voice-golden.test.ts` + `apps/api/tests/voice-golden/`): run every input already used by the voice tests and the 15 replay cases (`tests/voice-replay/`) through (a) the deterministic fallback parser and (b) `GeminiService.parseVoiceOrder` with a stubbed Gemini reply (the replay cases' `modelOutput`), against the seeded demo shop. Snapshot the full `AiParseResult` (sorted keys, no timestamps or random ids; normalise those to placeholders). It must pass unchanged after every gemini.ts step.
- **Golden offline harness** (`apps/mobile/tests/offline-golden.test.ts`): `parseQuickOrderText`, `applyVoiceLinesToCart`, `finalizeOfflineInvoice`, `confirmDraftLocally`, `saveCartAsKachaSlipLocally` over a table of inputs drawn from the existing mobile tests and the demo shop; snapshot the outputs.
- Fill coverage gaps: for any branch of the five files with no test, add a characterization test (it asserts what the code does today, even if it looks wrong; mark such cases `// characterization: current behaviour, see drift/bug list`).

## Phase 1: `billing.ts` → `apps/api/src/services/billing/`

- `draftRefs.ts`: `DRAFT_REF_COUNTER_*`, `formatDraftShortRef`.
- `draftGst.ts`: `DraftGstSource`, `DraftStoredLine`, `DraftLineWithGst`, `resolveDraftLineGst`, `resolveDraftGst`, `draftWithGst`, `approveDraftLineGst`, `carryGstApprovals`, `stripDraftGstFields`.
- `draftChecks.ts`: `draftVerificationChecks`.
- `outboxStatus.ts`: `outboxStatusForShop`, `kachaLedgerEventId`.
- `provisionalItem.ts`: `provisionalStockItem`.
- `counterSync.ts`: `finalizeInvoiceInTx`, `recordKachaSlipInTx`, `syncCounterInvoices`, `enrichLines`, price/voice-log side effects.
- `drafts.ts`: list/get/create/update/delete/confirm draft.
- `receipts.ts`: list/create receipt; `invoices.ts`: list/get invoice.
- `BillingServiceImpl` stays in `billing.ts` as a thin class that wires these together and keeps its public method list exactly the same.

## Phase 2: `whatsapp.ts` → `apps/api/src/services/whatsapp/`

- `transport.ts` (types, `isWhatsappTransport`, `MetaCloudWhatsappTransport`), `signature.ts` (`verifyWebhookSubscription`, `computeWhatsappSignature`, `verifyWhatsappSignature`), `payload.ts` (webhook types).
- `draftLines.ts`: `mergeDraftLines`, `applyVoiceLinesToDraftLines`; `clarificationMeta.ts`: `buildClarificationMetaFromParseResult`.
- `messages.ts`: pure functions that build the draft summary/prompt text and buttons (moved out of `sendDraftSummary`/`sendDraftPrompt`, `compactPaymentLabel`, `lineAmount`, `compactRupees`); the service only sends what they return.
- `handlers/inbound.ts` (audio, text, image, `detectImageMode`, `persistParsedDraft`), `handlers/interactive.ts` (pick party, pick item, confirm, cancel), `handlers/replyLinking.ts` (`findDraftByBotMessageId`, `rememberBotMessageIds`, `handleDraftReply`).
- `WhatsappBotService` keeps `handleWebhookPayload` and dispatches to the handlers; handlers receive a small context object (repo, transport, parser, billing, shop context), not the whole class.

## Phase 3: `gemini.ts` → `apps/api/src/services/voice/`

Split into three briefs (3a, 3b, 3c), each ending with the golden harness green.

- **3a. Leaf modules:** `types.ts` (all exported types), `cost.ts` (`GeminiUsage`, `estimateGeminiCostInr`), `rawExtraction.ts` (`read*`, `readRawLine`, `readGeminiExtraction`), `text.ts` (Mewari normalising, code fences, spoken words/tokens), `units.ts` (measure units, pack words, `findSpokenPackAlternate`, `spokenUnitDisplay`, `spokenUnitDiffersFromItem`, `rateInUnit`, `stripTrailingPackPhrase`), `party.ts` (party cue regexes, label stripping, `extractPartyAndCleanUtterance`, `resolvePartyDeterministically`, `looksLikePartyNotItem`), `corrections.ts` (`detectSpokenCorrection`, `consolidateLineActions`), `crossScript.ts` (`dropCrossScriptDuplicates`, `isSameSpokenItem`, `soundsLikeProvisional`), `fallbackParser.ts` (`parseSingleFallbackLine`, `deterministicParseTextOrder`, `parseFallbackKachaTextToLines`), `lineBuild.ts` (`buildInvoiceLineInputFromItem`, HSN/GST normalising, `computeLineRecommendation`, `recoFieldsForResolution`, `newItemPriceFlag`), `draftStatus.ts` (`deriveDraftStatus`).
- **3b. `postProcessRawLines` as a pipeline** (`postProcess/`): first add focused tests per stage (inputs taken from the golden snapshots), then turn the body of the per-line loop into named stage functions in call order (match item → spoken unit/pack → qty/rate/total reconcile → price/new-item flags → build resolution), and the code after the loop into cross-line stages (corrections, duplicates, party, totals/status). Stages share one explicit `LineContext` object instead of closure variables. `postProcessRawLines` becomes a short function that calls the stages in the same order.
- **3c. Client:** `GeminiService` keeps only prompt building and the HTTP call/retry (`client.ts`, `prompts.ts`); `parseVoiceOrder`/`parseBillImage` orchestration moves to `parseVoice.ts`/`parseImage.ts`. `gemini.ts` becomes the barrel.

## Phase 4: `billingLogic.ts` → `apps/mobile/src/store/billing/`

One module per existing section banner: `permissions.ts`, `ids.ts`, `cartLines.ts` (build/upsert/edit/remove, pakka/kacha split, totals), `voiceCart.ts` (`applyVoiceLinesToCart`, `applyLateVoiceResult`, `cartToVoiceContext`), `productPicker.ts`, `units.ts` (`changeLineUnit`, `unitChipsForItem`, `unitWord`), `format.ts` (`formatInrAmount`, `lineMathText`, `formatRecordingTime`, `formatWhatsAppBillText`), `verification.ts` (verify, alias teaching, `draftVerificationChecks`, draft GST), `barcode.ts`, `quickOrder/` (party decision + `parseQuickOrderText`; split its ~270-line body into stages the same way as 3b), `finalize.ts`, `drafts.ts`, `localMasters.ts`, `tallyPreview.ts`, `customer.ts` (`newCustomerChipName`, `needsCustomerChoice`, `walkInAllowed`), `todayTotals.ts`. `billingLogic.ts` re-exports everything.

## Phase 5: `useKiranStore.ts` (no tests today; highest risk)

1. **Extract pure state changes first.** For each callback group, move the part that computes the new snapshot from the old one into a pure function `(snapshot, args) => snapshot` (plus any "what to send" result) in `store/actions/{cart,voice,drafts,kachaBatch,masters,parties,sync,auth,tally}.ts`. Write tests for each function **before** wiring it in, from cases read off the current callback body (happy path, read-only staff, empty cart, offline vs online branch). The callback then calls the pure function; network calls, toasts and `persistSnapshot` stay in the callback.
2. **Split the provider into domain hooks** (`useCartActions`, `useVoiceActions`, `useDraftActions`, `useKachaBatchActions`, `useMasterActions`, `useSyncAndAuth`, `useTallyActions`) that receive the shared state setters/refs. `KiranProvider` composes them; `KiranStoreValue` (the public type) is unchanged, so no screen changes.
3. Hand the owner a short simulator checklist (bill by voice, finalize, kacha slip, batch approve, receipt, merge, sync) since React rendering is not unit-tested.

## Phase 6: server/phone duplicates (report, then safe moves only)

- Write `docs/refactor/server-phone-drift.md`: every rule that exists on both sides (`PARTY_CUE_RE`, `AUTO_PARTY_SCORE`, `draftVerificationChecks`, draft GST sources, offline `parseQuickOrderText` vs server fallback parser, `round3`, today's date, `newItemPriceFlag`/price checks), with whether the copies are identical and, if not, the exact difference and an example input that gives different results.
- Copies that are **identical** move to `@kirana/shared` (rebuild shared; both sides import it). Copies that **differ** stay as they are; the differences go to the owner as questions. Unifying them is a behaviour change and needs the owner's decision.
- Already found: the phone's `draftVerificationChecks` checks untagged kacha lines and skips provisional GST sources (`DEFAULT/HINT/GIVEN`); the server's does neither. The phone regex lists `ग्राहक` first (same set, harmless).

## Order and parallelism

Phase 0 first (one brief per workspace). Then Phases 1, 2, 3 (api) and 4 (mobile) can run in parallel worktrees: their files don't overlap and the barrels keep import paths. Phase 5 after Phase 4 (the store imports billingLogic). Phase 6 last. Full `npm run typecheck && npm test` in the main checkout after each merge; the golden harnesses must match byte-for-byte.

## Done when

- The five files are barrels or thin wiring (< ~300 lines each); no new module over ~400 lines.
- All 875 baseline tests plus the new characterization/golden tests pass; coverage of the moved code is at least the Phase 0 baseline.
- AGENTS.md §2 key-files table points at the new folders; §6 gets an entry listing what was not verified on a device (Phase 5).
- The drift report and any bugs found during moves are handed to the owner.
