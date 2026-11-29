# Kiran (kirana-tally) — status

Billing + inventory app for kirana shops that sits between the shopkeeper and TallyPrime.
Deep context: `AGENTS.md` · plan: `docs/PILOT_PLAN.md` · handover: `docs/HANDOVER.md`.

## Status
2026-11-29 — Wave 1 merged; no bill until every line is verified; demo Tally bridge (fake TallyPrime + connector) merged. 191 tests pass. In progress: realistic Rajasthan demo company data, voice duplicate/generic-word fix, price history. Not yet tried on a phone.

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
- [ ] You: start the Meta WhatsApp Business account (approval takes days–weeks)
- [ ] You: ask the CA for the Tally "All Masters" export
- [ ] Wave 2: credit notes (cancel / partial return, CN series, Tally voucher)
- [ ] Wave 2: merge drafts with price question; show D-refs in the app's Orders screen
- [ ] Wave 2: WhatsApp OTP login; Raat dark mode
- [ ] Wave 3: Android dev build (EAS APK) + 58mm BLE printer; first DigitalOcean deploy
- [ ] Pilot day at the shop

## Later (asked to consider, not in the pilot)
- Bag/bori size per item (e.g. sugar 1 bag = ? Kg), then bill bags as a pack
- RFID / NFC — purpose undecided (NFC khata cards work on S24 + iPhone; stock tagging needs a UHF reader). Related project: `rfid-inventory`.
- Customers ordering on the WhatsApp bot
- In-app hold-to-talk voice (WhatsApp voice notes come first)
- iPhone release build (needs Apple Developer account)
- Live TallyPrime connector (Phase 2)
- Kiran messaging customers directly (paid templates); per-shop WhatsApp numbers
- Staff phones on the bot (questions only)
- Merging finalized bills = cancel + re-bill (needs credit notes first)
- Save only the draft section on each cart tap (perf); indexed WhatsApp reply lookup; ₹ vs Rs. in bot messages
- Shop features the user mentioned as "/design /finds" — meaning not yet clarified

## Links
- Design canvas: https://claude.ai/artifact/YU3jGgtiFy1c2NWXpYnMm3
- Review & themes: https://claude.ai/artifact/UStnunc2MgqoRRVtfhpaUG
