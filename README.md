# Kiran

**Kiran** is an Indian kirana shop billing, inventory, GST compliance, kacha bill reconciliation, WhatsApp Bot, iOS/Android Expo mobile app, and TallyPrime XML bridge — built for concurrent Counter App + WhatsApp Bot entry and Phase 2 live TallyPrime synchronization.

## Architecture (Phase 1 — Milestones 1, 2 & 3)

```text
kirana-tally/
├── packages/
│   ├── shared/      # @kirana/shared — Zod schemas, Indian GST engine, Hindi/Mewari units,
│   │                #                  multi-pack & price-to-qty inference, kacha bill reconciliation,
│   │                #                  phonetic catalog/party matching, GST Rule 46 invoice numbering
│   └── tally-xml/   # @kirana/tally-xml — TallyPrime/ERP 9 Master XML importer (UTF-16LE/UTF-8),
│                    #                     Master & Voucher XML exporter with Alternate Units & 0.00 balance check
├── apps/
│   ├── api/         # @kirana/api — Fastify REST API, Drizzle/PostgreSQL & zero-config in-memory repo,
│   │                #               OTP/JWT Primary Counter + Read-Only Staff auth, concurrent C/W billing,
│   │                #               Gemini Flash Hindi/Mewari audio/photo parser, Meta WhatsApp Bot, PDF bills
│   └── mobile/      # @kirana/mobile — Cross-platform iOS & Android Expo SDK 58 counter app (Hindi/English),
│                    #                  offline SQLite queue & sync, barcode/voice/kacha-bill capture, Tally XML share
├── package.json     # npm workspaces root
└── tsconfig.base.json
```

### Key Capabilities
- **Indian GST Engine (`@kirana/shared`)**: Paise-exact tax-inclusive (MRP) and tax-exclusive calculations across 0/5/18/40% slabs (12% and 28% kept for pre-GST-2.0 bills), intra-state CGST+SGST vs. inter-state IGST, Composition & Non-GST modes, HSN/slab summaries, and exact ₹1 round-off invariants.
- **Multi-Pack / Multi-UOM Pricing & Price-to-Qty Inference (`@kirana/shared`)**:
  - Supports selling the same item by single piece or full pack/box/carton (`AlternateUnit`) while always recording append-only stock deductions in base units (e.g., selling 1 Box = `-12` Pcs).
  - Tracks per-shop average/last selling prices alongside anonymized cross-shop `GlobalPriceBenchmark` prices so voice or slip entries like *"Item A 1950"* (when average price is ₹390) automatically infer `qty: 5 @ ₹390`, detect pack-price multiples, handle loose-weight rupee billing, or surface `CLARIFY` options when ambiguous.
- **Kacha Bill Reconciliation (`@kirana/shared`)**: Processes rough/handwritten kacha bills containing price-only lines or item + total price lines — immediately returning an accurate `instantGrandTotal`, resolving item + pack + qty where unambiguous, and offering safe 1-tap catalog hints without silently guessing GST items.
- **Backend API, Gemini AI, WhatsApp Bot & PDFs (`@kirana/api`)**:
  - Concurrent Counter App (`FY/C-XXXX`) & WhatsApp Bot (`FY/W-XXXX`) invoice series with atomic double-confirm protection and idempotent `clientEventId` offline sync.
  - Role-gated OTP/JWT auth enforcing **1 Primary Counter Device (write)** per shop and **unlimited Read-Only Staff devices**.
  - Gemini Flash multimodal Hindi/Mewari voice & bill-photo parsing grounded in the shop's Dukaan Dictionary + deterministic `@kirana/shared` post-processing.
  - Meta WhatsApp Cloud API webhook with `X-Hub-Signature-256` verification, interactive clarification buttons (auto-learning spoken aliases), and compact 80mm Thermal PDF, formal A4 GST Tax Invoice PDF, and Kacha Parchi PDF generation.
- **iOS & Android Counter App (`@kirana/mobile`)**:
  - Expo SDK 58 app with instant Hindi (`हिं`) / English (`EN`) toggle, offline SQLite storage & sync queue, barcode scanner, voice & kacha bill capture, Udhaar khata, Smart Merge for duplicate items/parties, and 1-click TallyPrime XML import/export.
  - Includes a built-in **Offline Demo Shop** mode so every feature works on iPhone/Android immediately without a server.
- **TallyPrime XML Bridge (`@kirana/tally-xml`)**: Imports UTF-16LE/UTF-8 TallyPrime 2.x/3.x/4.x & ERP 9 Master exports (cleaning `&#4;` markers, resolving nested Debtor/Creditor groups, and reading Alternate Units `ADDITIONALUNITS`/`CONVERSION`/`DENOMINATOR`), and exports balanced Masters + Sales (individual or Daily Consolidated Cash Summary), Purchase, Receipt, and Payment vouchers with deterministic `GUID`/`REMOTEID`.

## Prerequisites

- **Node.js** `>= 20.0.0` (local sandboxed toolchain available at `.tools/node/bin` if installed via workspace bootstrap)
- **npm** `>= 10.0.0`
- **Expo Go** app on your iPhone (App Store) or Android device (Play Store) for instant mobile testing

## Quickstart

### 1. Install & Verify All Workspaces

```bash
# Install all workspace dependencies
npm install

# Build @kirana/shared, @kirana/tally-xml, and @kirana/api
npm run build

# Run TypeScript typechecking across all 4 workspaces
npm run typecheck

# Run full Vitest test suite across all 4 workspaces
npm test

# Generate realistic sample TallyPrime Masters & Vouchers XML files
npm run generate:sample-xml
```

### 2. Configure settings (`config/`)

Settings live in `config/application*.yaml` (see AGENTS.md §3 Configuration). For your own values and secrets copy `config/application-local.example.yaml` to `config/application-local.yaml` (git-ignored). An old `.env` can be moved with `npm run config:from-env`; environment variables still override the files.

- **Zero-config local dev**: Leaving `DATABASE_URL` and `GEMINI_API_KEY` unset automatically boots `@kirana/api` with a transactional in-memory repository seeded with a Rajasthan kirana demo shop and a deterministic `@kirana/shared` text parser fallback.
- **PostgreSQL**: Set `DATABASE_URL` to connect Drizzle ORM to PostgreSQL (`SELECT ... FOR UPDATE` atomic counters).
- **Gemini Flash AI**: Set `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`, default `gemini-3.5-flash-lite`) for live Hindi/Mewari audio & photo/kacha-bill extraction.
- **Meta WhatsApp Cloud API**: Set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, and `WHATSAPP_APP_SECRET`, and point your Meta webhook callback to `GET/POST /webhooks/whatsapp`.

### 3. Run the Backend API (`apps/api`)

```bash
npm run dev:api
```

The Fastify API listens on `http://localhost:4000` (health check at `GET /health`).

### 4. Run the Mobile App (`apps/mobile` — iOS Expo Go & Android)

```bash
# Start Expo dev server (scan QR code with iPhone Camera / Expo Go or Android Expo Go)
npm run dev:mobile

# Or target a simulator/emulator directly:
npm run ios --workspace=@kirana/mobile
npm run android --workspace=@kirana/mobile
```

- **Instant testing without a backend**: Tap **"Try Offline Demo Shop"** on the login screen to test billing, multi-pack UOM (`1 Pc` vs `1 Box = 12 Pcs`), rupee-weight loose billing (`₹50 की चीनी`), kacha bills, Udhaar khata, Hindi/English toggle, and Tally XML export directly on your phone.
- **Connect to your local API over Wi-Fi**: Set `EXPO_PUBLIC_API_BASE_URL="http://<your-mac-lan-ip>:4000"` in `.env` (or in the app's login/settings screen) while `npm run dev:api` is running.

## Importing Sample XML into TallyPrime

Sample outputs generated by `npm run generate:sample-xml` are written to:
- `packages/tally-xml/samples/generated-kirana-masters.xml`
- `packages/tally-xml/samples/generated-kirana-vouchers.xml`

> Always test-import into a **demo/backup company** in TallyPrime first.

1. **Create or open a test company** in TallyPrime whose exact Company Name matches `<SVCURRENTCOMPANY>` inside the generated XML files (or update `<SVCURRENTCOMPANY>` to match your test company's name).
2. **Enable GST & Inventory** in TallyPrime (`F11` → Features → Enable Goods and Services Tax (GST) = Yes; Maintain Accounts & Inventory = Yes; set State = Rajasthan / matching state).
3. **Import Masters first**:
   - Press `Alt+O` (**Import**) → **Masters** (or Gateway of Tally → Import → Masters).
   - Choose File Format: **XML (Data Interchange)**.
   - Select `packages/tally-xml/samples/generated-kirana-masters.xml`.
   - Choose Treatment of entries already existing: **Combine Opening Balances** or **Ignore Duplicates** (safe for re-imports).
4. **Import Vouchers second**:
   - Press `Alt+O` (**Import**) → **Transactions** (or Gateway of Tally → Import → Vouchers).
   - Choose File Format: **XML (Data Interchange)**.
   - Select `packages/tally-xml/samples/generated-kirana-vouchers.xml`.
5. **Verify in TallyPrime**:
   - Open **Day Book** (`Display More Reports → Day Book`) to inspect the B2B GST Sales invoice, Daily Consolidated Cash Summary voucher, Udhaar Sales bill, Purchase restock, and Receipt entry.
   - Open **Stock Summary** and **GST Reports (GSTR-1)** to confirm stock quantities (including Alternate Unit boxes/pcs) and tax ledgers posted accurately.
   - Re-importing the same voucher XML is idempotent thanks to deterministic `<GUID>` and `<REMOTEID>` identifiers.
