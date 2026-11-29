# Handover: Claude Code → Gemini swarm (2026-11-29)

Read [`AGENTS.md`](../AGENTS.md) first; this file only covers what changed in the Claude Code session and what to do next.

## State at handover

- Branch head: `b2fe790`. Working tree clean. `npm run typecheck && npm test` pass: **93 tests** (49 shared + 26 tally-xml + 11 api + 7 mobile).
- `.env` exists at the repo root with `GEMINI_API_KEY` set (free tier). It is git-ignored; never commit it or print its value.
- **Live voice verified:** a Hinglish voice note ("do kilo cheeni aur ek maggi", m4a) posted to `/api/shops/shop-demo-rajasthan/ai/parse-voice` returned `source: GEMINI` with lines *Sugar (Loose Cheeni) ×2 Kg* and *Maggi ×1 Pkt*.
- **iOS Simulator verified:** app launches on iPhone 18 Pro (Xcode 27) and shows the login screen. Nothing beyond the login screen has been tapped through.

## What changed in this session

| Commit | Change | Files (owner) |
|---|---|---|
| `f452d70` | Expo SDK 52 → 58. Needed because Xcode 27 renamed Simulator.app to **DeviceHub** and only the SDK 58 CLI knows it; also current Expo Go builds only run SDK 58. `expo-av` → `expo-audio`; `expo-file-system` → `expo-file-system/legacy`; added `babel-preset-expo`. | `apps/mobile/**` (mobile-app) |
| `f452d70` | Port 3000 → 4000 everywhere in the mobile app. | `apps/mobile/**` (mobile-app) |
| `f452d70` | Postgres migrations: `apps/api/drizzle/0000_init.sql` (drizzle-kit), applied on startup by `PostgresRepository.migrate()`; demo shop seeded once if `SEED_DEMO_SHOP=true`. Test `apps/api/tests/postgres.test.ts` runs against PGlite. Script: `npm run db:generate --workspace=@kirana/api`. | `apps/api/src/db/*`, `apps/api/drizzle*` (api-core) |
| `013b89d` | **Voice bug fix:** the recording was never sent, only typed text. Now `VoiceOrderModal` → `applyVoiceOrQuickText` reads the m4a as base64 (`src/services/audioFile.ts`), posts it to `/ai/parse-voice`, puts the returned lines into the counter cart (the review step), and deletes the temporary server draft. Offline-queued voice notes upload their audio during sync. New en/hi messages: `voiceNeedsServer`, `voiceItemsAdded`, `voiceHeardNoItems`, `voiceServerNoAi`, `voiceRecordingEmpty`. Mobile API client reads `parsed.transcript`. | `apps/mobile/src/store/useKiranStore.ts`, `src/services/{api,sync,audioFile}.ts`, `src/i18n/translations.ts` (mobile-app) |
| `b2fe790` | Default `GEMINI_MODEL` → `gemini-3.5-flash-lite`. `gemini-2.5-flash` is deprecated and closed to new API keys (auto-routed from 2026-12-01). | `apps/api/src/config.ts`, `services/gemini.ts` (api-core / api-ai-wa-pdf) |

Owners: please **review** these changes in your areas rather than rewriting them.

## Running it

```bash
cd ~/.gemini/antigravity/scratch/kirana-tally
cd apps/api && npx tsx --env-file=../../.env src/index.ts     # API on :4000 with Gemini
npm run dev:mobile                                              # from repo root; press i for iOS
```

Simulator login: phone `9829012345`, server URL `http://localhost:4000`, OTP = `devOtp` from the request-otp response. On a real phone use the Mac's LAN IP instead of `localhost`. The **Offline Demo Shop** button has no server, so voice there only shows the "needs server" message; typed orders still work.

## Open work, in priority order

1. **Hands-on testing** of all 14 scenarios in [`USER_TESTING.md`](USER_TESTING.md) on the simulator, especially S5 (voice) with the live key. File findings per §5 of that doc.
2. **Android:** this Mac has no Android SDK. Either Expo Go (SDK 58) on a real Android phone, or install Android Studio + an emulator. The owner has not decided which yet.
3. **Voice behaviour decision:** voice items currently go straight into the counter cart (the owner reviews them there) and the server draft is deleted. If the product owner prefers voice orders to appear in the Drafts list instead, change `applyVoiceOrQuickText`.
4. **Tests:** `apps/api/tests/ai-wa-pdf.test.ts` still missing; mobile store/sync logic (incl. the new voice path) has no tests. `sync.ts` takes an injected `readFileBase64` so it can be tested without React Native.
5. **Real Postgres:** only verified against PGlite.
6. **Gemini free tier** may use request data to improve Google products and has daily limits. Switch to a paid key before real pilot shops use voice (rough cost ₹0.10–0.15 per 10-second voice order).
7. Phase 2 Windows Tally connector (see AGENTS.md §7 "Project phases").

## Housekeeping

- An Expo dev server started by Claude may still be running on port **8083** (`expo start --ios --port 8083`), and an older user-started one on **8081** (SDK 52 config, stale). Stop both before starting your own: `pkill -f "expo start"`.
- `npm audit` reports 8 vulnerabilities in mobile dev dependencies; not triaged.
