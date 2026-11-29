# Kiran: decisions and future discussions

Source: the design review of 29 November 2026 (https://claude.ai/artifact/RM8DA5XbtT1EAybndvqC3T).

## Decided on 29 November 2026 (voice parser split built 29-30 November 2026, not verified on a device; the kacha review tab is not built)

| Question | Decision |
|---|---|
| A line the app cannot understand | Show it as transcript text for the shopkeeper to fix. Do not guess an item. (built) |
| New item with unknown GST | The counter asks before billing. No silent 5%. (built) |
| Customer names and GSTINs sent to the AI | Stop sending them. (built) |
| Kacha sales and Tally | NOT BUILT. Build a review tab. Once the entries are approved, they are passed to Tally. |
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
