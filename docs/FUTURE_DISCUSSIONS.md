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
