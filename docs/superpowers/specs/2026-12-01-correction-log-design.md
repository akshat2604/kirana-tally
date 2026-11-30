# Collect corrections for analytics and training (approved 2026-12-01)

## Why
Owner: the app's data is needed for **analytics** (sales, items, prices across shops) and
**training** (better slip/voice reading, customer and item matching). Every correction the
shopkeeper makes is a labelled example; collect all of them from now on.

## Design (approved as proposed)
1. **Slip and batch-voice pairs.** Photos and recordings are already in the voice log with the AI
   reading (`captureVoiceLog`, record id = `draft.mediaRef`). On draft confirm (and batch approve),
   write the existing voice-log **label** for that record: final lines (item id/name/tallyName, qty,
   unit, rate, gstSlab, onPakkaBill), party, paymentMode, walkIn, invoiceDate, invoice number.
   Same mechanism as counter bills → admin review, `kacha:score`, `replay:pull` see them.
2. **Correction log**: append-only, server-side, never rewritten. One JSON line per event:
   `{id, shopId, at, deviceId?, kind, entity: {type, id}, before, after, context?}`.
   Kinds:
   - customers: `PARTY_MERGED`, `PARTY_NOT_DUPLICATE` (new server endpoint; phone sends it with
     its local dismissal), `PARTY_RENAMED`, `PARTY_ALIAS_ADDED` (incl. "Use as customer" and a
     written/spoken name chosen for a slip), `PARTY_CREATED_ON_PHONE`;
   - items: `ITEM_CREATED_AT_COUNTER`, `ITEM_RENAMED`, `ITEM_MERGED`, `ITEM_ALIAS_ADDED`,
     `LINE_CORRECTED` (unit / rate / GST / qty / item changed on a draft line vs the AI reading),
     `LINE_PAKKA_TOGGLED` (moved in or out of the GST bill).
   Store: same pattern as the voice log (files under `data/corrections/<shopId>/<yyyy-mm>.jsonl`,
   git-ignored), behind a port so a Postgres table can replace it later. A failed log write never
   fails the user's action (like price observations).
3. **Export**: admin route (owner-only, `ADMIN_PASSWORD`) streaming JSONL for a shop and date
   range with sections: corrections, slip/voice pairs, items, customers, bills. Real names kept
   (owner decision 30 Nov); privacy questions in `docs/FUTURE_DISCUSSIONS.md` still apply.
4. Out of scope: analytics charts/dashboards (later, reading this data).

## Constraints
- Core rules in AGENTS.md §1 unchanged; logging is a side effect only.
- Tests use synthetic data; never read `data/`.
- Every user-facing string (if any) in `en` and `hi`.
