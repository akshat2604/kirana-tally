# Bill tab redesign ("clean ledger")

Date: 2026-11-30. Approved by the owner (variant B of https://claude.ai/artifact/Rq5FPV8DrctdnyETKs93qi, without the customer's due amount).
Reference markup: `docs/design/bill-tab-ledger.dc.html` (an HTML mockup at 390×844; colours, sizes and order of the screen).

## Why
The Bill tab "feels like an old government website". Owner wants WhatsApp familiarity with Khatabook simplicity: fewer screens to jump to, fewer links.

## What the screen is, top to bottom
1. **Header:** "Bill" title in the brand teal; **New bill** button top-right, shown only when the bill has anything on it. Tap → confirm "Clear this bill?" with **Clear** / **Keep**. Clear empties items, customer, payment mode and "Not understood" rows (the existing `clearCart` plus those); saved bills are untouched.
2. **Customer box** (already bordered): avatar initials, "Customer" label, name. No due amount.
3. **Item search inline:** a search field with a scan icon button inside it, results drop down below it. Replaces the separate "+ search or scan" sheet (the sheet's search/scan/photo actions move here; photo stays reachable from the scan button's menu or an icon next to it, builder's call).
4. **Items as a plain list with dividers:** name (16, semibold), "qty × rate" + small heard text (13, grey) under it, total right (16, tabular). New item / check lines: pale yellow row tint + "New item · GST?" pill. "Not understood" rows: red info icon, the words, **Add** and a dismiss ✕ (existing behaviour). Collapsed "Not on pakka bill · N items ₹X ›" line as today.
5. **No Past bills link** on this tab.
6. **Total bar (fixed):** small line "N lines to check before billing" when anything blocks; one wide teal button **Make bill · N items** with the total on its right. Disabled look while blocked (same rule as today).
7. **Bottom bar (fixed, WhatsApp style):** text field "Type order, e.g. 2 kilo cheeni" + round 64 px teal mic button (the biggest button on screen). Replaces the separate mic and ⌨ buttons; typing + send uses the existing typed-order path.

## Look
- Brand teal `#008069` (buttons, title), dark teal `#075E54`, text `#111B21`, secondary text `#54656F`, borders `#D1D7DB`, dividers `#E9EDEF`, check tint `#FFFBEF` / pill `#FFF4D6` text `#7A4F00`, error/udhaar red `#B3261E`, money green only for money received. Put these in `apps/mobile/src/theme/colors.ts` so other tabs pick them up.
- Sizes stay 13/16/18/24 (`theme/typography.ts`); spacing on the 4/8 grid; touch targets ≥ 44.

## Not in this round
Other tabs' layouts (they only get the new colours), the chat-style variant, showing a customer's due amount.
