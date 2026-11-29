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
