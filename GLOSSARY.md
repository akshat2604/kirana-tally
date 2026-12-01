# Kiran

Kiran sits between a small Indian **Shop**'s counter and its accountant's TallyPrime: the **Shopkeeper** bills by voice, photo or taps in Hindi, Mewari or English, and Kiran turns that into GST-correct **Bills** and Tally vouchers. One context; the words below are the shop's own, and code, docs and agents use them.

## People and devices

**Shop**:
One business with one GSTIN (or none), its own **Items**, **Customers**, **Invoice series** and Tally company.
_Avoid_: store, tenant, company (except "Tally company")

**Owner**:
The person who runs Kiran for a set of **Shops**: adds **Members**, approves AI guesses that need a decision, uses the admin tool.
_Avoid_: admin, superuser

**Shopkeeper**:
The person billing at the counter of one **Shop**; designs are judged by what a busy **Shopkeeper** can do.
_Avoid_: user, merchant, cashier

**Member**:
A phone number the **Owner** has allowed into a **Shop**, with a role: **Counter phone** or **Staff phone**.
_Avoid_: user account, login

**Counter phone**:
The one device per **Shop** that may create or change anything (bills, stock, **Udhaar**).
_Avoid_: primary device, master phone, POS

**Staff phone**:
A device of a **Member** that can only look, never change.
_Avoid_: read-only user, viewer

**Accountant**:
The **Shop**'s CA or bookkeeper, who keeps working in TallyPrime and decides GST questions.
_Avoid_: CA (when meaning the role in Kiran)

## Billing

**Bill**:
A finished, numbered GST invoice from one **Invoice series**; once made it is never edited, only cancelled or returned against.
_Avoid_: invoice (in UI and docs), pakka bill (fine in Hindi UI), receipt, order

**Kacha slip**:
A sale recorded without a GST invoice: stock and **Udhaar** move, but it has no number and never goes to Tally.
_Avoid_: kacha bill (means the handwritten paper), estimate, rough bill

**Parchi**:
The handwritten paper slip a **Shopkeeper** or customer brings; Kiran reads it from a **Slip photo** into a **Draft**.
_Avoid_: kacha bill, chit

**Draft**:
A bill that is not finished yet: made from a **Recording**, **Slip photo**, typed text or WhatsApp, waiting for every **Check** to be cleared before it becomes a **Bill** or **Kacha slip**.
_Avoid_: order, pending bill, cart (the **Cart** is the counter's open draft)

**Cart**:
The **Draft** open on the Bill tab of the **Counter phone** right now.
_Avoid_: basket, current order

**Line**:
One **Item** on a **Draft**, **Bill** or **Kacha slip**, with quantity, **Unit**, rate and GST.
_Avoid_: row, entry, product line

**Check**:
A reason a **Line** or **Draft** cannot be billed yet (a **New item**, an AI guess, ₹0, a GST rate to approve, a customer to choose); every **Check** must be cleared by a person.
_Avoid_: warning, flag, error

**Not understood**:
Words from a **Recording** that no **Line** used; each blocks the bill until it is made into a **Line** or dismissed.
_Avoid_: unread text (in UI), unparsed

**Correction**:
A change the **Shopkeeper** or **Owner** makes to what the AI read (item, quantity, unit, price, customer); every **Correction** is kept as a lesson.
_Avoid_: edit, fix, override

**Kacha batch**:
A sitting where the **Shopkeeper** turns a pile of **Parchis** or dictated bills into **Drafts** and approves the ready ones together.
_Avoid_: bulk upload, import

**Invoice series**:
The numbering a **Bill** gets from where it started: counter `C`, WhatsApp `W`, credit note `CN`, each counting up on its own per financial year.
_Avoid_: bill number format, prefix

**Walk-in**:
A cash sale with no named **Customer**; never allowed for **Udhaar**.
_Avoid_: anonymous customer, cash customer

## Items and units

**Item**:
Something the **Shop** sells, with its own **Unit**, price, GST rate and HSN code.
_Avoid_: product, SKU, stock item (in docs)

**New item**:
An **Item** first heard or read on a **Line** and not yet in the **Shop**'s list; it is billed, then added to the list with its GST still to be confirmed.
_Avoid_: unknown item, provisional item (in UI)

**Alias**:
Another name the **Shop** uses for an **Item** ("forchun" for Fortune Oil), learned when a **Shopkeeper** confirms a guess.
_Avoid_: synonym, nickname, Dukaan Dictionary entry (the whole set is the Dukaan Dictionary)

**Generic word**:
A bare word like "chai", "tel" or "atta" that fits many **Items**; it never picks one silently unless the **Shop** taught it as an **Alias**.
_Avoid_: category, keyword

**Loose item**:
An **Item** sold by weight or volume, often asked for by money ("₹50 ki cheeni").
_Avoid_: bulk item, open item

**Unit**:
How a quantity is counted on a **Line** (Kg, Pcs, Bag, Box…); the spoken **Unit** stays as said.
_Avoid_: UOM, measure

**Pack**:
A larger **Unit** of an **Item** with its own size and price (1 Box = 12 Pcs); stock always counts the smallest **Unit**.
_Avoid_: alternate unit (in UI), case, carton (unless the shop calls it that)

**Pakka class**:
Whether an **Item** usually goes on a **Bill** (pakka) or a **Kacha slip** (kacha), learned from the **Shop**'s own Tally history.
_Avoid_: GST item, taxable flag

**Usual price**:
What this **Shop** normally charges for an **Item**, from its own past **Bills**; a price far from it is billed but marked as a **Check**.
_Avoid_: average price, MRP, list price

## Customers and money

**Customer**:
Someone the **Shop** sells to, known by name and usually village; may owe **Udhaar**.
_Avoid_: party (in UI), client, buyer, debtor

**Supplier**:
Someone the **Shop** buys from.
_Avoid_: party, vendor, creditor

**Party**:
The Tally word for a **Customer** or **Supplier** ledger; use only when talking about Tally.
_Avoid_: using it for a **Customer** in UI or product docs

**Udhaar**:
Money a **Customer** owes the **Shop**, kept as a running list of amounts added and paid (khata).
_Avoid_: credit, balance, dues, receivable

**Receipt**:
Money a **Customer** pays towards **Udhaar**.
_Avoid_: payment (alone), collection

**Village**:
Where a **Customer** lives; the way a **Shopkeeper** groups and finds **Customers**.
_Avoid_: area, location, address

## Input

**Recording**:
A voice order spoken into the app or sent on WhatsApp.
_Avoid_: voice note (WhatsApp only), audio, dictation

**Slip photo**:
A photo of a **Parchi** or a supplier bill, read into a **Draft**.
_Avoid_: image, scan, upload

## Tally

**Tally sync**:
Sending finished **Bills** and **Receipts** to the **Shop**'s TallyPrime, and reading its **Items**, **Parties** and sales back.
_Avoid_: export (unless a file), integration

**Practice mode**:
A **Shop** state where **Bills** are made but held back from Tally until the **Owner** switches sending on.
_Avoid_: test mode, sandbox, dry run

**Kiran Bridge**:
The small program on the **Shop**'s Windows PC that carries **Bills** into TallyPrime there.
_Avoid_: connector, agent, Tally client

## Relationships

- A **Draft** becomes exactly one **Bill**, one **Kacha slip**, or both (split by **Pakka class**); never two **Bills**.
- A **Bill** belongs to one **Shop**, one **Invoice series** and at most one **Customer**; a **Walk-in** **Bill** has none.
- **Udhaar** changes only through **Bills**, **Kacha slips**, **Receipts** and returns, each adding an amount, never overwriting a total.
- Only a **Counter phone** turns a **Draft** into a **Bill**; a **Staff phone** sees the result.

## Example dialogue

> **Owner:** "Ramesh ji's **Parchi** came in as a **Draft** with two **Checks**: 'tel' is a **Generic word** and one **Line** is a **New item**."
> **Shopkeeper:** "Tel means Fortune 1L here, teach it as an **Alias**. The new one is a 16 mm sariya."
> **Owner:** "Done. Its **Pakka class** says kacha, so it goes on a **Kacha slip**; the rest becomes a `C` **Bill**, and his **Udhaar** goes up by the total."

## Flagged ambiguities

- "Kacha bill" was used for both the handwritten paper and the un-invoiced sale: resolved as **Parchi** (paper) and **Kacha slip** (sale).
- "Party" in code means **Customer** or **Supplier**; product words are **Customer** and **Supplier**, and "party" stays a Tally word.
- "Invoice" in code is a **Bill** in the product.
