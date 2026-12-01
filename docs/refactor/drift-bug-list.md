# Drift and bug list (hotspot refactor, Phase 0)

Findings from writing the characterization tests (`apps/api/tests/char-*.test.ts`). Nothing here was fixed:
the refactor must not change behaviour. Each item is for the owner to decide.

1. **Missing WhatsApp credentials fail silently.** `MetaCloudWhatsappTransport.postMessage` returns `dev_mock_<Date.now()>` when the phone id or token is blank, so a production deploy without credentials reports success and sends nothing. (`whatsapp.ts`, test: `char-whatsapp.test.ts`.)
2. **Successful send with a non-JSON body gives no message id.** `postMessage` swallows the JSON parse error, so the bot cannot link a reply to a sent message. (`whatsapp.ts`, test covers `messageId` undefined.)
3. **Cancel of an unknown draft** replies with the billing service's error text and logs `CANCEL_DRAFT`; the reply text is not pinned exactly (only "not Draft cancelled."). (`whatsapp.ts` `handleCancelDraft`.)
4. **Voice reply with no lines keeps the transcript as unread words.** A Gemini reply with `lines: []` and `transcript: "nothing"` gives `unreadText: ["nothing"]`, which blocks the bill with a "Not understood" row. Probably intended (nothing heard is never dropped), but the phone shows it as a blocking row. (`gemini.ts` `parseVoiceOrder`, test: `char-gemini-billing.test.ts`.)
5. **Audio with no key returns a dev-mode placeholder as the transcript** with `source: FALLBACK`. Production with a missing `GEMINI_API_KEY` would show that text as what the shopkeeper said. (`gemini.ts` `parseVoiceOrder`.)
6. **PURCHASE image fallback forces `voucherType` PURCHASE** regardless of the fallback text. Intentional by the code, flagged only for review. (`gemini.ts` `parseBillImage`.)
7. **`listReceipts` on an unknown shop** throws SHOP_NOT_FOUND, but the route layer also checks the shop first; the service check is the only one reached from tests. Not a bug, noted for the billing split. (`billing.ts` `listReceipts`.)
8. **Golden snapshots capture current mis-parses as-is**, for example `16 mm area` and the `shrma`/`ra` Mewari spellings. They pin behaviour; they do not endorse it. Refactor steps must keep them unchanged; any intended fix is a separate, reviewed commit that updates the snapshot with the owner's approval.
9. **Uncovered, not characterized:** `soundsLikeProvisional` (gemini.ts L2233, reached only through a private helper), `round3` (gemini.ts L1224), `truncateText` (whatsapp.ts L95), `downloadMedia` (whatsapp.ts L271), and `sendDocument`/`sendInteractiveList` transport paths. Left for later phases to avoid over-budget work.

## Phase 1 (billing.ts split) findings, not fixed

Found while moving code verbatim into `apps/api/src/services/billing/`. Behaviour is unchanged.

10. **Receipt party-not-found message names the wrong id.** `createReceipt` throws `PARTY_NOT_FOUND` with `input.partyId`, which is undefined when the receipt names the party by name (`partyId` is then the resolved id, so the branch is rarely reached). The message would read `Party "undefined"`. (`billing/receipts.ts`, `createReceipt`.)
11. **Two different keys for the same item's global data (check, may be intended).** `provisionalStockItem` looks up global GST knowledge with `canonicalPriceKey(name, unit)` (sorted tokens and sizes), while `updatePriceIntelligence` keys the global price benchmark with `phoneticSkeleton(item.name)`. If both tables are meant to describe one product, a new item can match knowledge but not its benchmark, or the reverse. Owner or code review should confirm which key each table uses. (`billing/provisionalItem.ts`, `billing/counterSync.ts`.)

## Phase 2 (whatsapp.ts split) findings, not fixed

Found while moving code verbatim into `apps/api/src/services/whatsapp/`. Behaviour is unchanged. Items 12 to 16 come from reading the code, not from a failing or passing test; each needs a test before any change.

12. **Repeat confirm of a kacha-only draft says "Recorded" again.** In `handleConfirmDraft`, the `!result.invoice` branch sends "Recorded as a kacha (not on bill) sale" even when `result.alreadyFinalized` is true, so a second tap reports a new sale. The other branch reports "already finalized". (`whatsapp/handlers/interactive.ts`, `handleConfirmDraft`.)
13. **Malformed `pick_item` / `pick_party` button ids are not rejected.** `handleInteractiveReply` parses the line index with `Number.parseInt`; a non-numeric index gives `NaN`, which matches no clarification, so `handlePickItem` silently builds a fresh `CLARIFY` line. Only ids the bot itself sent should reach this path. (`whatsapp/handlers/interactive.ts`, `handlePickItem`.)
14. **A swipe-reply to a cancelled draft is treated as a new message.** `handleSingleMessage` only routes replies to drafts that are not `CANCELLED`; the text then creates a new draft with no sign to the shopkeeper that the old one was ignored. May be intended; the owner should confirm. (`whatsapp/service.ts`, `handleSingleMessage`.)
15. **Swipe-reply summaries drop the parser's total estimate.** `handleDraftReply` calls `sendDraftSummary` without `estimatedTotalOverride`, so the total is the line sum, not the parser estimate. Probably intended for a reply that edits lines; confirm. (`whatsapp/handlers/replyLinking.ts`.)
16. **Every inbound message reloads the whole shop.** `loadShopContext` reads all stock items, all parties and all global price benchmarks per message, and `sendDraftPrompt` reads parties and items again. Fine at pilot size; index or cache later. (`whatsapp/context.ts`, `whatsapp/send.ts`.)
## Phase 3a (gemini.ts leaf modules) findings, not fixed

Found while moving code verbatim into `apps/api/src/services/voice/`. Behaviour is unchanged; the golden snapshots did not change.

12. **Spec 3a placement drift (dependency-forced).** The spec's module contents did not match the real dependency graph, so these helpers moved with their users: `normalizePartyKey`, `EXPLICIT_RUPEE_RE`, `todayIsoDate` into `text.ts`; `EXPLICIT_UNIT_TOKEN_RE` into `units.ts`; `looksLikeCatalogItem`, `matchesItemByWords`, `partyMatchesStrongly`, `stripPartyLabels`, `AUTO_PARTY_SCORE`, `GENERIC_CASH_PARTY_RE` into `party.ts`; `DIMENSION_RE`, `PACK_SIZE_THEN_COUNT_RE`, `CREDIT_HINT_RE`, `UPI_HINT_RE`, `PURCHASE_HINT_RE` into `fallbackParser.ts`; `MIN_GUESS_SCORE`, `LOOSE_WINS_OVER_PACKET_SCORE`, `joinFlags` into `lineBuild.ts`; `DEVANAGARI_RE` into `crossScript.ts`; `lineAmountPaise`, `resolutionItemKey` into `corrections.ts`. Module order was also changed: `cost` before `types` (the `AiParseResult` type uses `GeminiUsage`), and `text` before `types`. Spec 3a should be updated to match.
13. **Internal helpers are now exported from voice modules.** The move script exports every moved declaration, so about 60 helpers that were private in `gemini.ts` are exported from `voice/*.ts`. Only the 22 names exported before are re-exported from `gemini.ts`. Narrow the exports during 3b/3c.
14. **Small module.** `draftStatus.ts` holds only `deriveDraftStatus` (22 lines), as the spec says. It could fold into `lineBuild.ts` if 3b wants fewer files.
## Phase 4 (billingLogic.ts split, first brief) findings, not fixed

Found while moving code verbatim into `apps/mobile/src/store/billing/`. Behaviour is unchanged.

12. **(Fixed 2026-12-01: IST.)** **Invoice and voucher dates use the UTC calendar day.** `getTodayIso()` (`billing/ids.ts`) is `new Date().toISOString().slice(0, 10)`, and it supplies the default `invoiceDate` (counter finalize, draft confirm) and `voucherDate` (receipts). For an IST shop, bills made between 00:00 and 05:30 IST get the previous day's date. Owner or code review should decide whether this should use the local date. (`billing/ids.ts` `getTodayIso`; callers in `billingLogic.ts`.)
13. **Unit-differs check reason is English only.** `UNIT_DIFFERS_CHECK_REASON` (`billing/units.ts`) is a plain English string with no `hi` entry, already noted in AGENTS.md section 6 item 34. (`billing/units.ts`.)

## Phase 1 re-split (billing.ts against current main, 2026-12-01) findings, not fixed

Found while moving code verbatim into `apps/api/src/services/billing/`. Behaviour is unchanged; 505 API tests and tsc pass after every extraction. Items 12 and 13 are placement and layout drift, not bugs.

12. **Spec module list drift.** The spec's list was extended to keep modules under about 400 lines and to avoid cycles: `sideEffects.ts` also holds `updatePriceIntelligence` (a price side effect, not in the spec's list), `draftConfirm.ts` holds `confirmDraft` (drafts.ts would be about 440 lines with it), and `common.ts` holds `ensureShop`, `round3`, `todayIsoDate` and the `BillingDeps` type. Spec 1 should be updated to match. (`billing/sideEffects.ts`, `billing/draftConfirm.ts`, `billing/common.ts`.)
13. **Moved code is not byte-identical.** Class methods became module functions with a leading `deps: BillingDeps` parameter where they use `this.repo`, `this.voiceLog`, `this.adminStore`, `this.correctionLog` or `this.deps`. `this.repo` becomes `deps.repo`, and `this.x(...)` calls become `x(deps, ...)`. Bodies are de-indented by two spaces and parameter lists are one per line. Every moved top-level name is exported from its module (the barrel in `billing.ts` re-exports only the names that were exported before). Narrow the exports in a later pass.
## Phase 3b: postProcessRawLines pipeline (2026-12-01, found while moving code; not fixed)

Behaviour is unchanged by the refactor. Each item below is the current behaviour, flagged for the owner to decide.

- **Price-only fill-unresolved lines are not in `draftLines`.** In `pricing.ts` `pricedByAmount`, the `fillUnresolved` branch (qty undefined, amount known, no inferred pricing) adds `totalPaise` and returns a resolution with a `draftLine`, but does not `state.draftLines.push` (the AUTO_INFER branch does). Check whether callers read `draftLines` or `lines[].draftLine` for these.
- **A flagged UNKNOWN line becomes CLARIFY.** `pushResolution` (`voice/postProcess/context.ts`) turns any line with `lineFlag` into `status: CLARIFY` when it is not already CLARIFY, including UNKNOWN new-item lines (the clarificationType stays `UNKNOWN_ITEM`). Intended? (The UNKNOWN label is lost in the status field.)
- **Spec order vs code order.** Phase 3b lists "match item -> spoken unit/pack -> qty/rate/total reconcile -> price/new-item flags -> build". The code calls qty/rate reconcile before item match (and item match before new-item flags). The extraction keeps the code order; the spec list is descriptive.
- **Not moved: duplicates, totals and status.** The spec also names duplicates, totals/status as cross-line stages. In `postProcessRawLines` only corrections and detected party exist. Totals and draft status live in the callers (`deriveDraftStatus`, `estimatedTotal`), so they stay there.
- **Type-only gate.** After `requireItemText` the loop narrows `line` with `hasItemText(line)` (a type guard); later stages take `LineWithItem`. No runtime change.
- **Intake object is a cast.** The loop's intake object literal is `as LineContext` because the later-stage fields are filled by stages in order. A `readRawLine` function would make that explicit (not done).
- **Size exceptions.** `pricedByAmount` (`pricing.ts`) is 149 lines (target ~120); it was not split (its AUTO_INFER / fillUnresolved / ambiguous branches are one if-else chain). `postProcessRawLines` is 95 lines: the intake literal, state setup and the 17-stage call list.
## Phase 4 (billingLogic.ts split, second brief: quickOrder, finalize, drafts, localMasters, tallyPreview) findings, not fixed

Found while moving code verbatim into `apps/mobile/src/store/billing/`. Behaviour is unchanged; the test expectations did not change.

1. **(Fixed 2026-12-01: weak look-alikes < 0.8 make a new item.)** **A bare generic word can get an unrelated choice.** `parseQuickOrderText('2 tea')` on the demo shop returns a clarification whose only choice is Fortune Soyabean Oil 1L. The generic-word guard (`guardGenericItemWord` in `packages/shared/src/matching.ts`) gives the choice list, but Fortune does not look like tea. AGENTS.md section 1 says a fuzzy match below 0.8 becomes a new item rather than a guess. The match score was not checked. (`handleClarifyItem` passes the `CLARIFY` candidates through unchanged.) Pinned in `tests/quickOrderStages.test.ts`.
2. **Count is lost on a clarification.** `parseQuickOrderText('1 bottle 500 ml oil')` gives a clarification with `spokenQuery: '500 ml oil'`; the `1 bottle` count is not in the clarification, so the quantity is not kept until the shopkeeper picks. (`handleClarifyItem`.) Pinned in `tests/quickOrderStages.test.ts`.
3. **Notes for review (not defects).** The stage split computes the pure clause facts (`analyzeClause`) once per clause, before the stages that used to compute them later. These are pure functions of the clause text, so outputs are unchanged, but they now run for clauses that a party or payment stage ends early. `parseQuickOrderText.ts` is 380 lines and `drafts.ts` 372 lines, both under the 400 cap; `billing/cartLines.ts` (first half) is 404 lines.
4. **Moved helpers are exported.** The move script exports every moved declaration, so `normalizePartyText`, the regex constants in `clauseText.ts`, `PARTY_FILLER_RE`, `ITEM_LIKE_SCORE` and `escapeXml` are exported from their new modules. The barrel exports the same 88 names as before (checked by name); the extra exports are only visible inside `billing/`.
5. **Header comments still say "Moved verbatim from store/billingLogic.ts".** Cosmetic; the barrel header and this list are the record of the split.

## Phase 3c (GeminiService split & kacha fix) findings, not fixed

Found while moving code into `apps/api/src/services/voice/` and adding kacha unknown-item tests. Behaviour is unchanged; golden snapshots unchanged.

1. `callGeminiJson` changed private→public so `GeminiService` satisfies `GeminiJsonTransport` (needed by spec).
2. Env: worktree had no `node_modules`, so repo-root `node_modules` was symlinked from `~/.gemini/antigravity/scratch/kirana-tally` (git-excluded, not committed).
3. Test (a)-(e) name must avoid generic words: "zorbazing masala" fuzzy-matched Everest Garam Masala → `NEEDS_CLARIFICATION`, not `UNKNOWN_ITEM`, so fix doesn't apply there (existing behaviour, a fuzzy-clarify kacha line still yields no `draftLine` under `fillUnresolvedLines`).
4. `BillImageInput.fillUnresolvedLines` was missing from `types.ts` (`VoiceOrderInput` already had it); added. WhatsApp inbound untouched.

## Phase 5 (useKiranStore actions & hooks) findings, not fixed

Found while extracting pure action transitions and domain hooks in `apps/mobile/src/store/`. Behaviour is preserved verbatim.

1. `confirmDraft` offline branch (`useDraftActions.ts` / `applyConfirmDraftOffline`): spreads render-time `snapshot` for untouched fields while reading updated invoice/outbox/counter fields from `snapshotRef.current` (`current`), and `snapshot` is omitted from `confirmDraft`'s `useCallback` deps.
2. `syncNow` (`useSyncAndAuth.ts`): uses `showToast` and `t` inside the callback without listing them in its `useCallback` deps (`[persistSnapshot]`).
3. `verifyOtp`, `startOfflineDemo`, `logout` (`useSyncAndAuth.ts`): reset `cart`, `voiceLogIds`, `selectedParty`, `suggestedParties`, `suggestedCustomerName`, and `paymentMode`, but do NOT reset `unreadNotes` or `billSessionRef`.
4. Draft-persistence `useEffect` (`useStoreCore.ts`): lists `snapshot.draftCart`, `snapshot.draftVoiceLogIds`, `snapshot.draftPartyId`, `snapshot.draftPaymentMode` in deps, omitting `snapshot.draftUnreadNotes`.
5. `audioFile.ts` imports `expo-file-system/legacy` (which fails in Vitest without `expo-modules-core`), so `buildQueuedVoiceInput` (`actions/voice.ts`) and `buildLocalPhotoDraft` (`actions/drafts.ts`) accept `mimeType`/`imageMimeType` from the hooks to keep `actions/*.ts` RN-free.
6. Env note: symlinked `node_modules` and `apps/mobile/node_modules` from `~/.gemini/antigravity/scratch/kirana-tally` in the worktree (untracked, not committed).

