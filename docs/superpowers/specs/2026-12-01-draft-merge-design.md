# Merge a customer's drafts: design

Status: waiting for owner approval.

## Why

A customer collects goods over several visits, leaving several drafts. The shopkeeper wants to see them together and turn them into one bill.

## Goals

- See drafts grouped by customer.
- Merge a customer's drafts into one saved draft, billed now or later.
- Show a customer's drafts and past bills on one page.

Not goals: merging, editing or cancelling made bills (they have numbers, stock and udhaar entries); merging purchases; a new tab; undo.

Failure even if it "works": a line, a check or an edit is lost, stock moves twice, or a draft is billed twice.

## Approaches

| | Trade-off |
|---|---|
| **A. Merge into one saved draft (chosen by owner)** | Merge now, bill later, add more later. Needs the server; no one-tap undo. |
| B. Combine only when billing | Nothing changes until billed and works offline, but no saved combined draft. |

## Screens

**Orders tab:** a switch, **By date** (today's list, unchanged) / **By customer**. By customer shows one group per customer with draft count and total. Tapping the name opens the customer page. Drafts without a chosen customer (including a heard but unmatched name) are in a "No customer" group.

**Customer page:** opened from Khata (any customer) or from a group in Orders.
- Name, village, balance, **Receive payment** (replaces today's tap-to-pay; shown when the balance is not zero).
- Open drafts with tick boxes, and **Merge** (enabled with 2 or more ticked).
- Past bills and kacha slips, view only.

**Merge confirm:** "Merge 3 drafts of Ramesh, ₹840? The 3 drafts will be replaced by one." Cancel / Merge.

## What can be merged

Open SALES drafts of the same customer that the server already has. Not: drafts waiting to upload, photos not read yet, purchases, drafts with no customer. A draft that can't be merged shows why and has no tick box. Merge is unavailable offline, in the demo shop, and on Read-Only phones. At most 10 drafts at once.

## The merged draft

- All lines of the originals, oldest draft first. The same item twice stays two lines.
- Every check stays: unverified lines, unapproved GST, unanswered questions, unpriced slip amounts and "Not understood" rows. A merged draft is never more approved than its sources.
- Changes made on the Bill tab to an original (saved on the phone only) are carried into the merged draft's saved changes.
- Date: today (IST); it can be changed at payment.
- Payment mode: the shared one; if they differ, Udhaar if any is udhaar. The payment sheet still asks.
- Originals become CANCELLED. If one of them is open on the Bill tab, the bill is cleared after merging.

## Server

`POST /api/shops/:shopId/drafts/merge` `{ mergedDraftId, draftIds }`, primary counter only, one transaction:
1. Refuse (409, nothing changed) if any draft is missing, already billed or cancelled, not SALES, or the customers differ.
2. Create the merged draft; cancel the originals.
3. Stock: if **every** source had taken stock (kacha slips), the merged draft counts as having taken it and no stock moves. Otherwise slip stock is put back and everything is taken when billed.
4. Repeating the call with the same `mergedDraftId` returns the existing draft.

Consequences: with a mix of slips and ordinary drafts, shelf stock goes up again until billing. A WhatsApp reply to a replaced draft's message no longer edits anything.

## Errors

A refused or failed merge leaves all drafts as they were and shows the reason; the phone then syncs.

## Tests

Server: lines, checks and customer rules; each refusal changes nothing; the three stock cases (all slips, none, mixed) including billing and cancelling afterwards; repeated call. Phone: grouping, eligibility, carrying saved changes, offline disabled. All strings in English and Hindi. `npm run typecheck && npm test`.

## Order of work

1. Server merge. 2. Customer page with merge. 3. By-customer switch in Orders.

## Left to the builder

Layout details within the current wallet style, file split, how merged check flags are stored on the server.
