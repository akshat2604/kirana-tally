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

## Phase 4 (billingLogic.ts split, first brief) findings, not fixed

Found while moving code verbatim into `apps/mobile/src/store/billing/`. Behaviour is unchanged.

12. **Invoice and voucher dates use the UTC calendar day.** `getTodayIso()` (`billing/ids.ts`) is `new Date().toISOString().slice(0, 10)`, and it supplies the default `invoiceDate` (counter finalize, draft confirm) and `voucherDate` (receipts). For an IST shop, bills made between 00:00 and 05:30 IST get the previous day's date. Owner or code review should decide whether this should use the local date. (`billing/ids.ts` `getTodayIso`; callers in `billingLogic.ts`.)
13. **Unit-differs check reason is English only.** `UNIT_DIFFERS_CHECK_REASON` (`billing/units.ts`) is a plain English string with no `hi` entry, already noted in AGENTS.md section 6 item 34. (`billing/units.ts`.)
