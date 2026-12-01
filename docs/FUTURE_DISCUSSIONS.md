# Kiran: decisions and future discussions

Source: the design review of 29 November 2026 (https://claude.ai/artifact/RM8DA5XbtT1EAybndvqC3T).

## Decided on 29 November 2026 (voice parser split built 29-30 November 2026, not verified on a device; the kacha review tab is not built)

| Question | Decision |
|---|---|
| A line the app cannot understand | Show it as transcript text for the shopkeeper to fix. Do not guess an item. (built) |
| New item with unknown GST | The counter asks before billing. No silent 5%. (built) |
| Customer names and GSTINs sent to the AI | Stop sending them. (built) |
| Kacha sales and Tally | Changed 30 Nov: kacha sales never go to Tally. Only items the customer gets a bill for are pakka and go to Tally. No review tab needed. |
| Voice recordings | Keep up to 100 for testing. Revisit when we scale. (built) |

## To discuss later

### Kacha review tab and Tally
- Confirm with the accountant how an approved kacha sale should appear in Tally (voucher type, ledger, GST treatment). Until then, kacha turnover is not in the Tally export and has to be reported another way.
- Does "once all are approved" mean the whole day or batch must be approved before anything is sent, or does each approved entry go on its own?
- Who may approve: only the owner, or anyone on the counter phone?
- Can an entry be edited or rejected in the review tab, and what happens to stock and udhaar if it is?

### Voice recordings
- Retention once there are more shops: how long, how many, and whether the shopkeeper consents.
- When the 101st recording arrives, which one goes? Should recordings used as test cases be kept regardless?
- The text records (transcripts, names) have no deletion rule yet.

### Privacy
- Owner (30 Nov 2026): real customer names stay unmasked in the local environment and the replay test files for debugging. Decide masking (and whether these files may sit in the GitHub repo) before real pilot shops' data arrives.
- Removing the customer list and GSTINs from the AI request does not remove names spoken aloud: the audio still goes to Google. Decide whether that is acceptable for the pilot.
- Photos of purchase bills show the supplier's name and GSTIN to the AI.

### Bill auditor (owner, 30 Nov 2026)
- An auditor that reviews every approved bill against the Kiran draft it came from, and again against Tally after the next sync, so no wrong data goes unnoticed.

### Parser and scale
- Send the AI a short list of likely items instead of the whole catalog (needed before shops reach about 2,000 items).
- Whether the phone's offline parser should grow at all, or stay basic.
- A real database before the pilot (today a server restart loses shop data). Local dev can use PGlite on disk (`DATABASE_URL=file:…`); the DigitalOcean pilot server uses managed Postgres.
- On a hosted server, the voice-log folder needs a persistent volume (or object storage), or recordings are lost on redeploy.

## Deferred on 30 November 2026 (owner: cut what can come later)

### Parser fixes (specs: end of `docs/superpowers/plans/2026-11-30-admin-tool.md`)
- Task 10 (spoken weight/volume never silently matches a packet item) was built (0cca343). Open: the mock Tally seed teaches "doodh" and "paneer" as aliases of packet items, and alias matches are exempt, so those two words still match the packets. Decide whether such aliases stay exempt.
- Admin tool gaps: audio playback likely fails (the audio tag cannot send the admin token; needs a short-lived `?token=` or blob fetch); `unreadText` not stored in voice-log records; knowledge rows show item ids, not names.
- Replay scorer accepts the catalog name of a correctly matched word ("shakkar" -> Sugar (Loose Cheeni)); replay seed gets the case customers; case files use real names.
- Live replay (30 Nov) with the new prompt: the AI read all 3 live cases correctly (banana rate phrase, "char char sau", sariya per-kg rate); remaining misses are the two items above. The banana recording's AI reply also returned a customer "Saurabh Patil" and unread "Hello My": listen to the audio to confirm.
- Only 8 of 15 replay cases have audio; the other confirmed live cases can only be checked from their transcripts.

### GST table (official chart: WB consolidated chart, GST 2.0 amended to 31 Mar 2026; sample in the session scratchpad)
- Kiran's table: 45 items, 53 rate checks; 50 match the official chart. For the CA: feeding bottles (Kiran HSN 3924, official row is 3926 at 5%), small packaged water 2201 (Kiran 18%; chart 5% or exempt), pan masala 2106 (Kiran 40%; chart 28% + compensation cess).
- Later: grow the table toward the official 1,373 rows so new items get a correct GST suggestion more often. No Gemini load: the app looks rates up itself.

### Staple price benchmark (Dept. of Consumer Affairs, 22 staples, ~180 centres)
- Not obtained: the CEDA mirror does not resolve (down or renamed); the CEDA API needs an email OTP and has only mandi data; the government portal (fcainfoweb.nic.in) needs a captcha. Owner option: download one Rajasthan retail report by hand.
- Use: a "government average" starting benchmark for loose staples; the shop's own prices still win. Stored as ~4,000 summary rows, never sent to Gemini.

### Other datasets looked at
- Open Food Facts India (~15K+ products, ODbL share-alike): later, for barcode scanning and pack sizes.
- BigBasket list: skip (non-commercial licence). IndicVoices / Vaani speech: skip for now (no Mewari, not shopping talk; Gemini does the listening).

## UI pointers (owner, 30 November 2026): Bill tab done 30 Nov (clean ledger redesign); other tabs still to do

- **Clear button for the Bill tab:** one tap resets the current bill (items, customer, payment) to empty, with a confirmation so a shopkeeper doesn't lose a bill by mistake.
- **More visible UI change:** the Bill tab feels like an old government website. Needs a visual pass: modern type and spacing, clearer hierarchy, bigger tap targets, friendlier colours, and a more obvious primary action. Judge it by a shopkeeper's first look, not by a checklist.

## Owner pointers for the future (1 December 2026) — not started

### 1. Customer profile / edit section (shop owner side)
One screen per customer the owner can edit: name, phone numbers (more than one), village, GSTIN,
and **all history in one place**: bills (pakka and kacha), purchases, receipts/payments, udhaar
ledger, Tally voucher numbers. Today this is spread over Khata, Past bills and Orders.

### 2. Customise Kiran per shop category
Kiran is built around kacha → pakka for a kirana/pan shop. Other categories (hardware, medical,
cloth, wholesale) write slips and abbreviations differently. The system must be teachable per shop:
- a per-shop **config file** (or admin-editable record) for slip conventions: how quantities, units
  and rates are written, common abbreviations ("TB" → Telephone Beedi, "ZB" → ZB pouch), and
  default units/GST per category;
- category **presets** a new shop starts from, then the shop's own learning (aliases, Dukaan
  Dictionary, price history) on top;
- the AI prompts read this config instead of hard-coded kirana assumptions.
Related today: aliases, `generic-words.ts`, knowledge service, Tally profile per shop.

### 3. One-time operations that can re-run (onboarding jobs)
Onboarding a shop = a set of named jobs: import Tally history (masters + transactions), apply the
category config, build knowledge (pakka/kacha classes, usual rates), find duplicate customers.
Each job should be re-runnable (idempotent, like `tally:import-history`), triggerable from the
server/admin tool, and schedulable (e.g. weekly Tally re-sync and knowledge refresh). Today these
are manual scripts run by hand with the API stopped (PGlite single-process).

### 4. App data for scale: analytics + training data (owner answer, 1 Dec 2026)
Capture and keep, structured and exportable, for **analytics** (sales, items, prices across shops)
and **training** (improving slip/voice reading and matching). Specifically:
- **Every correction the owner makes is a labelled example:** AI reading → final approved bill
  (slip photo ↔ approved draft, voice ↔ final bill); item picked or renamed; unit/price/GST fixed;
  "Use as customer"; customer chosen for a slip.
- **Customer-name corrections:** duplicate merges and "Not the same" choices, renamed customers,
  spoken/written name → chosen customer (aliases).
- **Item list and its changes:** catalog over time, new items created at the counter, renames,
  merges, aliases learned ("TB" → Telephone Beedi), pakka/kacha class.
- Analytics: bills, lines, prices, udhaar, per shop and across shops (median-of-medians already
  used for prices).
Today: voice log (records + labels, JSONL export), price observations, knowledge rows, merge
records exist; slip-photo corrections, customer-merge decisions and item renames are not yet logged
as training examples. Privacy rules (FUTURE_DISCUSSIONS "Privacy") apply before data leaves the shop.

### 5. Keep the code clean as it grows (standing rule)
Much has changed since the first commit. Refactor as part of normal work: when a file or function
gets too complicated (e.g. `useKiranStore.ts`, `BillingScreen.tsx`, `gemini.ts`, `KachaBatchScreen.tsx`
are very large), break it up behind the existing tests. Tests are the safety net; behaviour must not
change in a refactor.

### 6. Shared line rules for voice, photo, typed text and WhatsApp (owner, 1 Dec 2026) — queued
One `resolveLine(rawLine, shopCtx, policy)` used by every input source; what differs per source is a
`policy` object (fill unknown names as new items, price-only handling, ask-with-buttons, …) that
later also carries per-shop-category config (pointer 2). **Owner: done by session kirana-tally-13,
after the hotspot refactor's Phases 3–6 are merged** (spec
`docs/superpowers/specs/2026-12-01-hotspot-refactor-design.md`). Inputs: the named steps in
`apps/api/src/services/voice/postProcess/`, `docs/refactor/server-phone-drift.md` (server vs phone rule
differences are owner decisions for the policy, never merged silently), golden harnesses
`apps/api/tests/voice-golden.test.ts` and `apps/mobile/tests/offline-golden.test.ts`. Start each
source's policy from today's behaviour (snapshots identical), then one commit per intended change.

**Pending bug fix (after refactor Phase 3c):** a kacha slip line whose item is not in the catalog
(`UNKNOWN_ITEM` with a name) gets no bill line, so the draft has 0 lines and "Edit in cart" opens an
empty bill. Fix in `voice/parseImage.ts` + `voice/types.ts` + `routes/ai.ts`: opt-in
`fillUnresolvedLines` (counter app true, WhatsApp false) → `buildProvisionalInvoiceLine`, as voice does.
Test written (parked in the session scratchpad; rewrite if lost): 1 UNKNOWN_ITEM line → 1 provisional
line with rate = slip amount; no-fill → 0 lines; price-only line never becomes an item.

## Open from the offline and double-billing fixes (1 December 2026), not started

Found by reading the code, not reproduced.

1. **A second bill for a draft billed elsewhere.** A draft billed another way (for example through
   WhatsApp) while the phone is offline still gets a second bill when the phone's offline bill
   uploads, with no warning. The customer already holds that bill, so the app should accept it and
   warn the owner, not refuse it. Where: `apps/api/src/services/billing/counterSync.ts` (`draftId`
   pointing at a draft that is already `FINALIZED`).
2. **Voice training log misses some bills.** A dictated or photographed draft billed from the cart
   ("Load into cart") or approved offline is not labelled with its final lines; approving it online
   from Orders is. Label it in counter sync when `draftId` names a draft with a `mediaRef`.
