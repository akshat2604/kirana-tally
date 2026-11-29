# Customer picker on the Bill tab

Date: 2026-11-29. Status: draft for owner approval.

## Why
The customer line ("Customer: Walk-in · change") is easy to miss. Make choosing a customer a clear, highlighted control.

## Goals
1. A searchable dropdown in the Bill screen body, following the owner's pasted idea.
2. A new name is saved only when the bill is finalized (owner decision).
3. A bill for a new customer syncs to the server (broken today, see below).

Non-goals: balances in the picker, a city field, other detail on the right of a row (owner: nothing for now), changes to the Khata screen's own add-customer form.
Anti-goals: a typo or abandoned bill creating a customer; udhaar landing on the wrong person.

## How it looks
- **Idle:** 48pt rounded box, person icon, placeholder "Walk-in · search or type customer name", chevron. An empty box means a cash walk-in bill.
- **Open:** card 6pt below, max height 240, scrolls. Rows 48pt: 32pt initials circle, name with the matching letters in bold. Tap outside closes.
- **Unknown name:** green row `+ Use "Mohan"` with a NEW pill, shown whenever the text does not exactly match a customer name.
- **Chosen:** name and a × to clear. A new customer also gets a green fill, green border and a NEW badge.
- Choosing Udhaar with no customer opens this picker.
- A name heard by voice still shows suggestion chips under the box. "+ New customer: X" sets the NEW state instead of saving at once.
- Search matches name, phone and aliases, as today. Suppliers are left out. All strings in `en` and `hi`.

## Sync bug found on the way (fixed 2026-11-30)
A bill for a customer added on the phone used to return `404 PARTY_NOT_FOUND`. The server now books it against the single customer with that name, or creates one under the phone's ID, and the create-customer API accepts that ID.

## Approaches
- **A. Save on tap (today).** Simple, leaves junk customers. Owner rejected it.
- **B. Hold the new customer on the open bill; save at finalize; the bill carries the ID to the server.** Chosen. Same rule as new items.

## How it works
- The not-yet-saved customer is part of the saved draft cart, so it survives an app restart.
- Finalize (GST bill or kacha slip) adds the customer locally in the same step as the bill.
- Clearing or cancelling the bill discards the unsaved customer.

## Left to the builder
- A separate component with its search logic in a pure, tested file, so other screens can reuse it.
- How the dropdown card is layered so taps work on both iOS and Android.

## Order
After the voice-parser work now landing on `main`, which edits the same store and Bill screen files.
