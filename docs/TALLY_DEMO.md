# Demo Tally sync

Runs the Phase 2 TallyPrime bridge without Windows or TallyPrime. A mock TallyPrime HTTP server (port 9000) stands in for the real thing; the API code is the same one that will talk to a real TallyPrime later.

## 1. Start the mock

```bash
npm run tally:mock          # TallyPrime mock on http://localhost:9000 (TALLY_MOCK_PORT to change)
```

It is seeded with the demo company "Shree Ganesh Kirana Store": the mock masters plus Cash, Bank and GST ledgers.

## 2. Start the API pointed at it

```bash
TALLY_URL=http://localhost:9000 npm run dev:api   # localhost:9000 is also the default
```

## 3. Create a bill

Log in to the demo shop (`shop-demo-rajasthan`, phone `9829012345`, OTP from `devOtp`), then sync a counter bill with `POST /api/shops/shop-demo-rajasthan/sync/counter`, or make one in the app. The bill goes into the Tally outbox as `PENDING`.

## 4. Sync

```bash
API=http://localhost:4000/api/shops/shop-demo-rajasthan   # 4000 is the default API port
curl -X POST "$API/tally/sync" -H "Authorization: Bearer $TOKEN"
curl "$API/tally/status" -H "Authorization: Bearer $TOKEN"
```

The sync call needs the primary counter device.

## What to expect

- `POST .../tally/sync` returns `{ pushed: {created, altered, errors, errorLines}, pulled: {...}, pendingAfter }`.
- First sync: `pushed.created > 0` (the new voucher, plus any masters the mock lacks); `pendingAfter: 0`; `pulled` has the company's item and party counts.
- Second sync with no new bills: `pushed.created: 0`. Nothing is duplicated.
- The outbox entry moves to `SYNCED_LIVE` (`GET .../tally/outbox?status=SYNCED`).
- If the mock rejects a voucher (unknown ledger or stock item, or entries not netting to 0.00), `pushed.errors` is 1 with the reason in `errorLines`. The event stays `PENDING` with `lastError`, pull is skipped, and the next sync retries it.

## How idempotency works

- Masters (stock items, ledgers, parties) match by name, case-insensitive. Existing ones are ALTERED, new ones CREATED.
- Vouchers match by GUID (`REMOTEID`). Re-sending a voucher ALTERS it.

## 5. Sales history and the knowledge base

Each sync also learns from sales. After the masters pull, the API pulls sales vouchers from Tally's "Voucher Register" (Export Data, `SVFROMDATE`/`SVTODATE`) and rebuilds the knowledge base in `@kirana/knowledge`:

- **Shop knowledge** per item: Tally bill count, Kiran bill count, last sale, median and p10/p90 rate (tax-inclusive, per base unit), usual GST slab with its consistency, share of sales on pakka bills (shown only from 5 sales), and a confidence level.
- **Global knowledge** per canonical item: median of the shops' medians, GST mode across shops, shop count. Built only when at least 3 shops sell the item. It carries no shop identities.

Pulls cover the last 90 days on the first run; later runs start from the newest stored voucher date. Re-pulling is idempotent (lines are keyed by voucher GUID and line index). Invoices Kiran pushed to Tally are not counted twice: they are already in the Kiran sales.

The mock company is seeded with about 200 DEMO sales over the last 60 days (voucher numbers `DEMO-S-xxxx`, narration "DEMO sample sale"). Loose goods (names containing "Loose") never appear on them, so a loose item's pakka share comes only from cash sales made through Kiran.

```bash
TOKEN=...   # from verify-otp, primary counter
API=http://localhost:4000/api/shops/shop-demo-rajasthan
curl -X POST "$API/knowledge/refresh" -H "Authorization: Bearer $TOKEN"   # pulls Tally if reachable, else rebuilds from stored data
curl "$API/knowledge/items" -H "Authorization: Bearer $TOKEN"              # shop rows, each with a recommendation
```

- `POST .../knowledge/refresh` returns `{ tally: { status: 'PULLED' | 'SKIPPED', ... }, shopItems, tallyLines, kiranLines, globalItems, refreshedAt }`. `SKIPPED` means Tally was not reachable (or not configured); the rebuild still runs.
- `GET .../knowledge/items` returns `{ shopId, items }`. Each item has its shop row plus `recommendation`: `suggestedRatePaise` and `suggestedGstSlab` (taken from the shop when it bills the item on Tally at least 5 times, otherwise from global knowledge), `usuallyOnPakkaBill` (share below 0.2 gives false, above 0.8 gives true), `source` (`SHOP`, `GLOBAL` or `NONE`) and `reason`. A rate the speaker said is never overridden.
- A sync refreshes the knowledge base at its end. A failed refresh never fails the sync.
- A new item billed for the first time takes its GST from global knowledge when that knows the item with MEDIUM or HIGH confidence (its GST is then not pending). Otherwise its GST stays pending for the Tally preflight.

## Pakka or kacha from history

Each item is classified over the 180-day knowledge window. "On Tally" counts Tally bills plus Kiran invoices that carried the item on a pakka line; "total" adds the Kiran kacha-only invoices. An item with 3 or more bills on Tally is **PAKKA**, and its "on pakka bill by default" flag is set on. An item with at least 3 bills in total and under 20% of them on Tally is **KACHA**, and the flag is set off. Anything else (including a single sale) gets no category and the flag is left alone. The knowledge base never overwrites a flag the owner set by hand: it only changes a flag that is unset or still holds the value it last wrote. The refresh result reports `setPakka` and `setKacha`. Note: the rule is in `pakkaCategoryFor`; the flag-tracking field is kept on the knowledge row, so it survives only where the row is stored in memory until the Postgres columns are added.

## Limits of the demo

- Mock state lives in memory. Restarting the mock resets it to the seed.
- `lastSyncAt` in the status response is held in memory by the API.
- The mock does not check the company name in `SVCURRENTCOMPANY`.

## Pointing at a real TallyPrime later

1. On the shop PC, open TallyPrime, press F1 (Help) > Settings > Connectivity, and enable the client/server (HTTP XML) server on port 9000. Confirm the exact menu on the installed TallyPrime version.
2. Keep the company open in TallyPrime.
3. Set `TALLY_URL=http://<shop-pc-ip>:9000` (or `http://localhost:9000` if the API runs on the same PC) and restart the API.
4. Check `GET .../tally/status` shows `reachable: true`, then run a sync.

Nothing in the Kiran code changes. The mock is only a stand-in for TallyPrime's HTTP server.
