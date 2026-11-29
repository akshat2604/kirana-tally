# Kiran (kirana-tally) — status

Billing + inventory app for kirana shops that sits between the shopkeeper and TallyPrime.
Deep context: `AGENTS.md` · plan: `docs/PILOT_PLAN.md` · handover: `docs/HANDOVER.md`.

## Status
2026-11-29 — Tally first (WhatsApp moved later). Done and merged: demo Tally bridge (fake TallyPrime pulls masters, pushes bills, pulls 60 days of sales); knowledge service `services/knowledge` (shop + global item knowledge; voice training log); cart "Not on pakka bill" section that learns from the shop's habits; bills made on the phone as PDF/print; softer UI; many voice fixes. 394 tests pass. **Not yet tried on a phone or against a real TallyPrime.**

## Run
```bash
cd ~/.gemini/antigravity/scratch/kirana-tally
npm install                       # once after pulling (wave 1 added @expo/vector-icons)

# API with real Gemini (voice): terminal 1
cd apps/api && npx tsx --env-file=../../.env src/index.ts
# …or API in demo mode, no keys: terminal 1
npm run dev:api

# Mobile: terminal 2, then press i for the iOS Simulator (or scan the QR in Expo Go on the S24)
npm run dev:mobile                # add -- --clear if icons/colours look stale

# Fake TallyPrime for the demo (terminal 3), then Sync from the API: see docs/TALLY_DEMO.md
npm run tally:mock

# Checks before calling anything done
npm run typecheck && npm test
```
Login: phone `9829012345`, OTP is shown on screen in dev. Offline: "Try Offline Demo Shop".

## Next
- [ ] You: look at the new look on Simulator/S24; kill + reopen the app with a bill in progress (should survive)
- [ ] Later (WhatsApp moved after Tally): start the Meta WhatsApp Business account (approval takes days–weeks)
- [ ] You: ask the CA for the Tally "All Masters" export, and to confirm GST 2.0 rates (AGENTS.md §6 item 17)
- [ ] You: real pack sizes and prices (sugar bag, atta bags, cartons)
- [ ] You: CA decision — should kacha-slip (not on pakka bill) sales go to Tally, e.g. as a daily cash summary?
- [ ] Use knowledge recommendations in voice parsing and show them in the app (rate/GST fill, "usual ₹44" hint)
- [ ] Device check: voice Apply lock, Customer? chips, Not-on-pakka section, Share PDF, Print, rounder UI (`npm run dev:mobile -- --clear`)
- [ ] Decide retention for voice recordings (suggested 6 months)
- [ ] Wave 2: credit notes (cancel / partial return, CN series, Tally voucher)
- [ ] Wave 2: merge drafts with price question; show D-refs in the app's Orders screen
- [ ] Wave 2: Raat dark mode
- [ ] Wave 3: Android dev build (EAS APK) + 58mm BLE printer; first DigitalOcean deploy
- [ ] Pilot day at the shop

## Known gaps (details in AGENTS.md §6)
- Gemini may still return a person's name as an item line (typed/fallback path is fixed).
- Recommendations are not used in billing yet; knowledge refreshes only on Tally sync.
- Voucher Register parsing and the real-Tally connection are not checked against TallyPrime.
- Kacha-slip sales are not sent to Tally until the CA decides.
- Pakka-bill default can be overwritten by the knowledge base at HIGH confidence.

## Later (asked to consider, not in the pilot)
- WhatsApp integration work (user: later; Tally first)
- Voice log: retention policy; label WhatsApp/photo/draft orders
- Price history: refresh cross-shop benchmarks on a schedule; add shop city/district for regional prices; price check on WhatsApp drafts
- Apparel / untagged-stock identity (saree question): supplier-bill anchor, photo match, own QR labels — decide which project
- RFID / NFC — purpose undecided (NFC khata cards work on S24 + iPhone; stock tagging needs a UHF reader). Related project: `rfid-inventory`.
- Customers ordering on the WhatsApp bot
- In-app hold-to-talk voice (WhatsApp voice notes come first)
- iPhone release build (needs Apple Developer account)
- Kiran messaging customers directly (paid templates); per-shop WhatsApp numbers
- Staff phones on the bot (questions only)
- Merging finalized bills = cancel + re-bill (needs credit notes first)
- Save only the draft section on each cart tap (perf); indexed WhatsApp reply lookup; ₹ vs Rs. in bot messages
- Shop features the user mentioned as "/design /finds" — meaning not yet clarified

## Links
- Design canvas: https://claude.ai/artifact/YU3jGgtiFy1c2NWXpYnMm3
- Review & themes: https://claude.ai/artifact/UStnunc2MgqoRRVtfhpaUG
