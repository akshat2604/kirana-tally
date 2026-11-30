# Kacha → Pakka batch conversion (pilot 1)

Date: 2026-11-30. Status: draft for owner approval.

## 1. Why

At a busy counter the pilot shop writes a **kacha slip** by hand, and the payment goes into **Khatabook** (or memory). 1–4 times a week the shopkeeper (owner's father) sits down and types those slips into **TallyPrime** as pakka GST bills. That typing is the hassle. Pilot 1 removes it: he photographs slips (or dictates a bill when there is no slip), reviews what Kiran read, and Kiran produces the Tally sales vouchers.

Shops that already bill live on a computer are **not** the target of pilot 1.

The real Tally data (October 2026, `data/tally/Master.xml` + `Transactions.xml`, git-ignored, real customer data) is the fuel: real item names, rates, GST rates, customers and each customer's prices, so reading a slip turns into matching against what this shop actually sells.

## 2. Goals, non-goals, anti-goals

**Goals**
- Batch flow on the phone: add many bills in a row (photo or voice), review them as a list, approve, send to Tally.
- A slip read "perfectly" in the sense that matters: every approved bill is what he would have typed, to the rupee. Anything uncertain is shown, never guessed into a pakka bill.
- Suggestions from real history: usual rate per item, the customer's own rate, items that match a price-only line, unusual-price flags.
- Vouchers that import into **their** Tally company without edits (their voucher type and ledger names).

**Non-goals (pilot 1)**
- Live counter billing for shops already on computer billing.
- Importing Khatabook data; payments/receipts from Khatabook into Tally.
- Purchases, payments, receipts, contra, journals from the export (read but unused, except as noted).
- WhatsApp channel.

**Anti-goals (a failure even if it "works")**
- A wrong item, qty, rate or GST slab reaching Tally without his eyes on it.
- Reviewing a bill takes longer than typing it into Tally himself.
- Kiran's invoice numbers clashing with numbers he still makes directly in Tally.

## 3. What the data shows (Oct 2026 export)

- `Master.xml` (UTF-16): 44 groups, 1,019 ledgers, **no stock items, units or HSN**. ~690 Sundry Debtors split into village groups ("Sundry Debtors <village>"), 117 creditors; 48 parties carry a GSTIN (41 Regular, 7 Composition).
- `Transactions.xml` (UTF-16): 1–31 Oct 2026. 221 `Sales Gst All`, 42 `Purchases Gst All`, 106 Receipt, 90 Payment, 15 Contra, 2 Journal. All sales are Invoice Voucher View.
- Sales: ~7 bills/day, avg 4.2 lines (max 15). 108 to `Cash`, 113 to a party; 30 of those to a generic `DEBTORS` ledger (small credit customers whose khata lives in Khatabook).
- Sales posting: one `Sales GST` ledger for all slabs, `CGST`, `SGST`, `Round Off`. Invoice numbers are plain integers (918, 919…).
- 163 distinct stock item names with rate + unit (`423.73/Box`, `157.14/kg`, `38.10/Pic`) and GST rate (2.5/9 per half → 5% / 18%). Names are trade-style ("ZB POUCH MEDIUM 10/-", "TATA SALT (1KG*30)"); top sellers are beedi, ZB/Zipper pouches, tea, salt, ghee.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Each photo/dictation becomes a server **draft**; a new phone screen batches them; confirm uses the existing draft → invoice → Tally outbox path. | Reuses the verification rules we trust. Needs internet while reading, acceptable for a sit-down weekly job. |
| B | Load each slip into the counter cart, bill, next. | Works offline, most UI reuse; one at a time with waits, not a batch. |
| C | Review on a computer next to Tally. | Big screen; but a new surface for a user not confident with computers, photos still come from the phone. Can be added on top of A later. |

Owner picked **A** (2026-11-30).

## 5. Decisions made with the owner

1. Batch flow, done by the shopkeeper 1–4×/week.
2. Input: photo of a slip, or voice dictation when there is no slip. Both land in the same review list.
3. Cash vs credit comes from the slip, else his memory: Kiran reads it from the slip when written; otherwise a one-tap **Cash / Udhaar** choice, pre-set from the customer's October habit.
4. **Bill date:** date written on the slip first; else the day the photo/recording was taken.
5. Suggestions from history (all approved): usual rate fill-in, customer-specific rate, price-only → matching items, unusual-price flag. October sales are loaded into price history once.
6. No old slips exist. From now on he photographs each slip before entering it in Tally as usual; after 2–3 weeks those pairs (slip photo ↔ his real Tally bill) become the accuracy test set.

## 6. Design

### 6.1 One-time import of the shop's Tally data
A script/route that reads both UTF-16 files and writes into the shop:
- **Parties** from `Master.xml` ledgers under Sundry Debtors (incl. village subgroups) and Sundry Creditors: name, group (village kept as a searchable tag), GSTIN, registration type, state. Existing `parseTallyMastersXml` / `toSharedParties` (`packages/tally-xml/src/importer.ts`) handles ledgers; extend if village subgroups or fields are missed.
- **Items** derived from sales + purchase inventory lines (masters have none): name exactly as in Tally (`tallyItemName`), unit(s) seen, GST slab from the line's GST rate, last/median sale rate. **HSN stays empty** *(Note 2026-12-01: HSN is available on lines as `GSTHSNNAME`, so the import fills it when present.)* → `gstPending` is *not* set when the slab is known from real bills (the GST slab is what the bill needs; HSN is asked by the Tally preflight only if the export requires it — builder to confirm against our exporter).
- **Price history**: one `price_observations` row per October sales line (item, party, qty, unit, rate, date), so median/MAD stats and per-customer rates exist on day one.
- **Tally mapping profile** (new, per shop): voucher type name (`Sales Gst All`), sales ledger (`Sales GST`), tax ledgers (`CGST`, `SGST`, IGST if seen), round-off ledger, cash ledger (`Cash`), generic credit ledger (`DEBTORS`). Read from the export, editable later.
- Idempotent: re-running with a newer export updates, never duplicates.

### 6.2 Adding bills to a batch (phone)
New screen "Kacha → Pakka" (Hindi + English strings). Two buttons: 📷 Photo, 🎤 Bolo. Photo opens the camera in a repeat mode (shoot, shoot, shoot); each capture uploads in the background to `/ai/parse-image` and creates a draft. Voice uses the existing recording path but creates a draft instead of filling the counter cart. Captures taken offline wait in a local queue and upload when online.

Each draft remembers: source (photo/voice), the photo or audio reference, capture time, and a batch marker so the screen can list "this sitting".

### 6.3 Reading a slip
Existing `parse-image` + `reconcileKachaBill` + draft verification, now with the real catalog and price history, plus:
- **Date** read from the slip (prompt asks for it); else capture date.
- **Customer** read from the slip and matched to parties (village tag helps disambiguate). Unmatched → "Customer?" with candidates, or Cash.
- **Payment**: slip cues (paid / jama / udhaar / baki / name present) → Cash or Udhaar; else default from that customer's October mode, shown and changeable in one tap. Udhaar for a named ledger party → that party; Udhaar for anyone else → the shop's generic credit ledger (`DEBTORS`).
- **Rates**: if a line has no rate → customer's own recent rate, else item's usual rate, marked as a suggestion. If a line has only a price → candidates by usual rate (existing price hints, now fed by real history). Unusual rate → check flag.
- Same rules as today: nothing guessed reaches a pakka bill; ₹0 lines, new items, unclear words block approval.

### 6.4 Review list
List of the batch: date, customer, total, status (✓ ready / ⚠ N to check). Tap → photo on top (zoomable) or "Heard" text, editable lines below (reuse `BillItemEditor`), customer, Cash/Udhaar, date. Approve one, or "Approve all ready". Deleting a draft discards it.

### 6.5 Sending to Tally
Approve = existing draft confirm → invoice number, stock ledger, `tally_sync_outbox` row. Voucher export uses the shop's **Tally mapping profile** (6.1) instead of the built-in names, so the XML imports into their company as-is. Delivery for pilot 1: export XML file shared from the phone / admin (exact path decided in planning; the live connector is Phase 2).

### 6.6 Collecting the test set
A simple "photo only" mode (or the normal flow with "don't send") so he can start photographing slips this week before the feature is trusted. Later, match each photo's draft to the real Tally voucher he made (same date, party, total) and score per line. Builds on the existing replay set idea (`apps/api/tests/voice-replay/`).

### 6.7 Which lines go to Tally
Each item carries a pakka class (existing `onPakkaBillByDefault` / Pakka-Kacha class):
- **Pakka** if the item appears on any Tally sales voucher or `Purchases Gst All` voucher in the imported data. One month is not enough on purchases alone: of 145 items sold on October Tally bills, only 81 were GST-purchased in October; the rest were bought earlier. So sales on Tally count as proof too.
- **Kacha** (not in Tally) for an item never seen in Tally, e.g. a new name read from a slip. *Claude's call:* default it out of Tally, owner taps "Include in bill" to move it in (as the counter cart does).
- The owner's explicit choice on an item is never overwritten (existing rule).
On approval a draft splits like the counter cart: pakka lines → Tally sales voucher; kacha lines → `KachaSlip` (stock + udhaar, no Tally row). A slip with only kacha lines produces no Tally voucher. The server's draft confirm must learn this split (today only counter sync splits; AGENTS §6 item 21 gap).
*Recommendation to owner:* get a full financial-year export (Apr 2026 onward) so purchases from earlier months count.

### 6.8 Kiran ↔ Tally invoice map
- Exported vouchers carry Kiran's deterministic GUID/REMOTEID (existing outbox rule) and no forced voucher number; Tally numbers them in its own `Sales Gst All` series. Kiran's internal number goes in the reference/narration field so a human can find it.
- Kiran records the Tally voucher number against its invoice by matching REMOTEID when it next reads Tally data (a later export upload in pilot 1; the Voucher Register pull once the live connector exists).
- Review list and bill detail show "Tally #921" once known, "Not in Tally yet" before.
- Builder to verify that Tally keeps REMOTEID and auto-numbers on XML import for this voucher type.

## 7. Constraints
- Paise-exact totals; Tally import must balance (`0.00` difference).
- All existing core rules in `AGENTS.md` §1 hold (drafts first, no unverified line finalized, no customer list/GSTIN/price sent to the AI).
- Real shop data never committed; tests use a small synthetic fixture with the same structure.
- Every new string in `en` and `hi`.

## 8. Owner answers (2026-11-30)
1. **Only GST-backed items go to Tally.** The shop puts on the pakka bill only items it bought with a GST purchase bill; items bought without one stay out of Tally. This matches the 30 Nov rule (kacha never goes to Tally) and the existing "Not on pakka bill" section. See 6.7.
2. **Numbering: Kiran keeps its own series and a map to the Tally invoice.** Tally stays the invoice of record with its own numbers (918, 919…). Kiran's draft/invoice id is internal; Kiran stores which Tally voucher each bill became. See 6.8.

## 8a. Calls made by Claude (owner may override)
- **Practice mode first.** The first release has the full flow but "Send to Tally" off; he keeps typing into Tally as usual, so nothing lands twice. Once the test set (6.6) shows the reading is right, sending is switched on per shop and he stops typing. No duplicate guard beyond this in pilot 1.
- **Stock:** no opening stock in pilot 1 (the export has no stock items). Approvals still write stock deltas (append-only) and may go negative; nothing is blocked on stock.
- **Slip photos:** kept on the server like voice audio (owner-only admin access, capped per shop like `pruneAudio`), used for the accuracy test set; never sent anywhere else.

## 9. Left to the builder
- Exact UI layout (follow the clean-ledger Bill tab style).
- How the batch marker is stored; offline queue shape for captures.
- Whether item import also uses purchase lines for items never sold in October.
- Delivery mechanism of the voucher XML for pilot 1.
