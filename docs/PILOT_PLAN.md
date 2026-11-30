# Kiran pilot plan (locked 2026-11-29)

Decided with the owner in a grilling session. Read with [`../AGENTS.md`](../AGENTS.md).

## Pilot

- One shop first: the owner's father, **Samsung S24 (Android)**, REGULAR GST. ~2 weeks, then 2–3 friendly shops.
- Done when he bills a full day (~50 bills) without help and that day's Tally import matches to the rupee. Old method runs in parallel the first week. Owner on-site day one.
- Free for pilot shops; pricing discussed after a month of use.

## Changes since the lock (2026-11-29)

- **Order changed:** Tally first, WhatsApp later (owner's call). The Voice row below still says WhatsApp-first; read it as "later".
- **Live Tally:** the demo bridge (fake TallyPrime, push/pull, sales pull, knowledge) is built ahead of the real connector. Real TallyPrime is still unverified.
- **Kacha slips:** "not on pakka bill" sales are kept in Kiran; their Tally treatment is open with the CA.

## Decisions

| Area | Decision |
|---|---|
| Voice | **WhatsApp bot first** (voice note → draft with `D-` ref → ✅ on WhatsApp or app). In-app hold-to-talk is out of the pilot. |
| WhatsApp number | **One shared Kiran number** for all shops; shop found by sender phone (`findShopByWhatsappPhone`). Meta Business account under the owner's own entity if available. |
| Who talks to the bot | Owner phone: full. Staff phones: questions only. Unknown numbers: polite "not registered". Customers are **not** on the bot in the pilot. |
| Bot finalizing | Never automatic; always a ✅ button. |
| Invoice series | Bills that start on WhatsApp stay **W**, even when confirmed in the app; app-made bills are **C**. Credit notes: **CN** series. |
| Drafts | Never auto-delete; flagged "still open" at day close. |
| Linking / merging | Swipe-reply to a bot draft links the new voice note to it (`context.id`). Drafts can merge; same item at different prices → ask (keep both / pick one). Finalized bills never merge: cancel + re-bill. |
| Returns | Cancel and partial (line-level) returns as GST credit notes; refund as cash or udhaar reduction, chosen each time. |
| Bill to customer | Through the owner's phone share sheet (free). Kiran does not message customers directly yet. |
| Look | **Bahi-khata** theme by day, **Raat** dark in the evening; Hindi default UI. Tabs: Bill · Orders · Khata · Stock · More. Design canvas: https://claude.ai/artifact/YU3jGgtiFy1c2NWXpYnMm3 |
| Printing | 58mm **BLE** thermal printer (must work with iPhone too). Needs an Android development build (EAS APK, sideloaded). |
| iPhone | Supported, checked on the Simulator, but not shipped until a pilot shop uses one (Apple Developer account deferred). |
| Hosting | DigitalOcean Bangalore: one Node server + managed Postgres. Daily DB backups (7 days) + weekly Tally XML export emailed to the owner. |
| Login | OTP via WhatsApp authentication message (no SMS/DLT). |
| Gemini | Paid Flash-Lite key, ₹1,000/month budget alert, cost logged per request. |
| Tally data | Real "All Masters" export from the shop's CA imported before the pilot (replaces the mock). |
| Build process | Claude Code is the single owner; the Gemini swarm ownership table in AGENTS.md is historical. |

## In scope (about 4–5 weeks)

1. WhatsApp voice loop: D-refs, compact draft message, reply-linking, merge with price question, owner-only commands, drafts live in the app.
2. Cart saved offline; voice results no longer overwrite taps.
3. Redesign: themes, Hindi default, new tabs + More, compact Stock and Khata.
4. Cancel / partial return (credit notes + Tally voucher), customer ledger, udhaar reminder via share sheet, advance payment, day close.
5. Android development build + BLE printer.
6. DigitalOcean deploy, WhatsApp OTP, backups, Gemini budget.
7. Tally history import (`npm run tally:import-history`), then the on-site day.

## Out of the pilot

Customer ordering on the bot · in-app hold-to-talk · RFID/NFC (use still to decide; NFC khata cards would work on S24 and iPhone) · iPhone release build · live TallyPrime connector (Phase 2) · Kiran messaging customers directly.
