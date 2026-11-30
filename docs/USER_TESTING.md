# Kiran — Testing From the Shopkeeper's Point of View

This is the playbook for agents (and humans) testing Kiran **as a real kirana shopkeeper would use it**. Read [`../AGENTS.md`](../AGENTS.md) first for context.

## 1. Who you are pretending to be

**Mahesh-ji**, 55, runs a kirana shop in Udaipur. Speaks Hindi and Mewari, reads some English, uses WhatsApp daily but not a computer. His son set up Kiran on the shop's phone. The counter is busy: he bills while talking to customers, often one-handed. His CA imports the data into TallyPrime at month end.

Judge every screen by these questions:

- Could Mahesh-ji finish this **in under 10 seconds** at a busy counter?
- Is it clear **what happened** after each tap (saved? synced? failed?)?
- Does it work in **Hindi** as well as English (no missing or English-only text)?
- Is anything **wrong with money** (totals, GST, udhaar balance, stock)? Money bugs are always top severity.
- What happens when the **internet drops** in the middle?

## 2. Setup

```bash
cd ~/.gemini/antigravity/scratch/kirana-tally
npm install
npm run dev:api        # terminal 1: API on :4000, demo shop seeded
npm run dev:mobile     # terminal 2: Expo; press "i" for the iOS Simulator
```

- **Offline demo (no server):** on the login screen tap **Try Offline Demo Shop**. Uses the "Shree Balaji Kirana Store" data in `apps/mobile/src/data/demoShop.ts`.
- **Against the API:** phone `9829012345`; the 6-digit OTP shows on screen as "Dev OTP" in development. Server URL: `http://localhost:4000` in the Simulator, `http://<Mac LAN IP>:4000` on a real phone (`ipconfig getifaddr en0`). The default in the box is a placeholder.
- **Staff role:** log in a second time choosing **Read-Only Staff** to test permissions.
- **API-only agents** (no simulator) can run every scenario below over HTTP; `apps/api/tests/core.test.ts` shows the login → token → request pattern with `app.inject`.

Reset: restart `npm run dev:api` (in-memory data is wiped). For the offline demo, log out from the Tally tab and start the demo again.

## 3. Scenarios

Run each one in **English and Hindi** (toggle in the header or the Tally tab). Record pass/fail for every numbered check.

### S1. First-time login
1. Wrong phone (`12345`) shows a clear error.
2. Valid phone → OTP sent; wrong OTP shows an error and doesn't log in.
3. Correct OTP lands on the **Bill** tab with the shop name in the header.
4. Kill and reopen the app: still logged in.

### S2. Quick cash bill (most common flow)
1. Search "atta", tap it: it appears in the cart.
2. Tap "+" twice: qty 3, line total = 3 × rate.
3. Add Maggi and Tata Salt.
4. Check CGST + SGST shown (intra-state), grand total is a whole rupee, and round-off is shown when non-zero.
5. Payment **Cash** → Finalize. Expect a bill number like `26-27/C-0001` and the share sheet.
6. Next bill gets `C-0002`. Numbers never repeat or skip.
7. Stock tab: each item's stock dropped by exactly the billed quantity.

### S3. Loose item by rupee amount
1. Tap Loose Cheeni (₹ Amt badge) and enter ₹50.
2. Qty = 50 ÷ rate per Kg, shown sensibly (e.g. `1.11 Kg`, not `1.1111111`).
3. Line total is exactly ₹50.
4. Try ₹0, a negative amount and an empty amount: all blocked.

### S4. Packs vs pieces
1. Tap Lux Soap or Maggi (Pack badge), pick the box/carton unit, qty 1.
2. Line rate = pack price, not piece price × factor (unless that is the configured price).
3. Stock drops by the **base** quantity (1 Box of 12 → −12 Pcs).

### S5. Voice / typed Hinglish order
1. Open **Voice**, type `50 rs ki cheeni, 2 forchun tel, 1 box lux` and tap **Add to Bill**.
2. Expected: cheeni ₹50, 2 × Fortune Oil (alias "forchun"), 1 box Lux.
3. Try nonsense (`asdf qwer`): a friendly "could not recognize" message, nothing added.
4. Try an ambiguous customer: "Suresh ko udhaar" should ask **which Suresh** (Suresh Sharma vs Suresh Kirana). Picking one should remember the alias.

### S6. Udhaar (credit) bill and payment
1. Make a bill with payment **Udhaar** and no customer: Finalize must be blocked.
2. Pick Ramesh Sharma, finalize. Khata tab: his balance goes up by the bill total, shown as **Lena (Dr)**.
3. **Record Payment** ₹200 cash: balance goes down by exactly ₹200.
4. Totals at the top of Khata (Total Lena / Total Dena) match the sum of the rows.

### S7. WhatsApp / kacha drafts
1. Drafts tab: pending drafts show a channel badge (WhatsApp / Counter).
2. In demo mode tap **+ Demo Kacha Slip**. The **Kacha Instant Total** appears immediately.
3. Price-only lines show "Price Only" and price hints; **Confirm as Pakka Bill** stays disabled until every line is tagged.
4. Tag each line with a hint, then confirm. You get a bill number and stock drops.
5. **Discard** removes a draft without touching stock.
6. Edit in Cart moves the lines into the Bill tab correctly.

### S8. Read-only staff phone
1. Log in as **Read-Only Staff**. A red "Read-Only Staff Mode" banner is visible.
2. Can search items, see stock, see khata balances, export Tally XML.
3. Cannot: add to cart / finalize, add item or party, record payment, confirm a draft, change GST mode. Each is disabled or rejected with a clear message, never a crash.
4. Over the API, every write route returns `403 READ_ONLY_STAFF_FORBIDDEN`.

### S9. Offline counter
1. Stop the API (or turn on Airplane mode) and make 2 bills.
2. Bills still finalize with C-series numbers; the header shows "N pending".
3. Restart the API and tap **Sync**: pending goes to 0, the bills appear in `GET /invoices`, and there are no duplicates even if you tap Sync twice.

### S10. Inventory & Dukaan Dictionary
1. **+ Add Item**: name, unit, price, GST slab. It appears in search immediately.
2. Add alias "chini" to Cheeni; searching "chini" on the Bill tab finds it.
3. **Purchase Stock-In** 10: stock goes up by 10.
4. **Merge Duplicates**: merge a duplicate item into its primary. Aliases and stock are combined and the duplicate is gone.
5. Low-stock badge shows at ≤ 5.

### S11. Tally export (what the CA receives)
1. Tally tab → **Export Tally Masters XML**, then **Export Tally Vouchers XML**. The share sheet opens with `.xml` files.
2. The files are well-formed XML (`xmllint --noout file.xml`) and contain the bills you made.
3. Switch Tally cash mode to **Daily Cash Summary** and export again: cash bills become one consolidated voucher per day.
4. The outbox list shows events as Pending → Exported.
5. Optional (needs TallyPrime): import into a **test company** as described in `README.md`; Day Book and Stock Summary must match.

### S12. GST modes
1. Switch to **Composition**: totals show no CGST/SGST split; A4 invoice says "Bill of Supply".
2. Switch to **Non-GST**: no tax lines at all.
3. Customer with an out-of-state GSTIN (e.g. starts with `27`, Maharashtra): **IGST** instead of CGST + SGST.

### S13. Bill sharing
1. After finalizing, share the **thermal (80 mm)** PDF and the **A4 GST invoice**. Both open, show the shop name, GSTIN, bill number, items, tax and total, and the amount in words.
2. **Share Summary on WhatsApp** opens WhatsApp with readable text.

### S14. Language
1. Toggle Hindi everywhere: no untranslated keys (like `billingSearchPlaceholder`) and no cut-off text.
2. Numbers and ₹ amounts format correctly in both languages.

### S15. Kacha to Pakka batch
Needs a shop with Tally history imported (`npm run tally:import-history`). Until the owner switches Tally sending on, the screen shows the banner "Practice: bills are not sent to Tally".
1. More tab -> **Kacha → Pakka (photos and dictation)**. Tap **Photo** and shoot two or three slips in a row (repeat camera), or tap **Bolo** and dictate one bill with no slip.
2. Each capture appears in the review list as a draft. Check the date, customer (Cash or Udhaar), item names, qty, rate and total against the slip.
3. Fix every row with a check badge: pick the right item, fill the rate, or approve the GST. Nothing unverified can be approved.
4. Tap **Approve all ready (N)** and confirm. Bills with checks are skipped and stay in the list. The practice banner stays on until sending is switched on.
5. Edge: a customer not in the list shows "Customer?" with candidates; a price-only line shows the usual rate as a suggestion.

## 4. Edge cases worth trying

Very long item names; 100+ cart lines; qty 0.001 Kg; price ₹0.50; comma amounts like `1,500`; emoji in a party name; the same `clientEventId` synced twice; two devices both logging in as Primary Counter (the older one must lose write access: `PRIMARY_DEVICE_ROTATED`); an expired token; airplane mode while confirming a draft; rotating the phone; system font size set to largest.

## 5. How to report findings

One finding per entry, appended to `docs/TEST_FINDINGS.md` (create it if missing), newest first:

```markdown
### [S6.3] Udhaar balance off by round-off amount
- Severity: critical | major | minor | polish   (anything wrong with money = critical)
- Build: <git short sha>  Device: iOS Simulator iPhone 17 / API only
- Language: hi | en    Role: PRIMARY_COUNTER | READ_ONLY_STAFF
- Steps: 1… 2… 3…
- Expected: …
- Actual: … (paste exact error text / response body)
- Owner: mobile-app | api-core | api-ai-wa-pdf | shared   (see AGENTS.md §7)
```

Then message the owner. Testers never fix the code themselves; the owner fixes it, adds a regression test, and marks the finding **Fixed in `<sha>`**.

## 6. Test run summary template

At the end of a run, add to the top of `docs/TEST_FINDINGS.md`:

```markdown
## Run 2026-MM-DD — <agent name> — build <sha>
Scenarios: S1 ✅ S2 ✅ S3 ❌(S3.2) … | Critical: n  Major: n  Minor: n
```
