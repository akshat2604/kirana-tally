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
