# Voice parser: the AI understands, the app checks

Date: 2026-11-29. Status: draft for owner approval.
Background: design review https://claude.ai/artifact/RM8DA5XbtT1EAybndvqC3T and `docs/FUTURE_DISCUSSIONS.md`.

## 1. Why

New ways of speaking keep breaking the parser. Today three places interpret speech: the AI prompt, about 660 lines of server patterns that re-read the phrase after the AI (`postProcessRawLines` in `apps/api/src/services/gemini.ts`), and a separate offline parser on the phone (`parseQuickOrderText` in `apps/mobile/src/store/billingLogic.ts`). A new phrasing can need changes in all three, and a new pattern can silently break an old one. The village rate phrase "3 kilo kele, 1 kilo kela 50 rupe" (3 kg at ₹50/kg = ₹150) is the owner's confirmed example of what fails today.

Success: a new way of speaking is handled by adding one saved recording plus a prompt example, and every earlier saved recording still produces its correct bill.

## 2. Goals, non-goals, anti-goals

Goals
1. **Split the job.** The AI decides what was meant: which words form one item, its quantity, rate, total, and whether it adds, changes or removes. The app decides everything with money or stock: item matching, units and packs, arithmetic, GST, price checks, and what needs a Check.
2. **Never lose a recording.** One bad value from the AI affects only that line. Words or numbers no line used are shown as text ("Not understood") for the shopkeeper to fix.
3. **A replay test set** of real recordings with correct bills, run before any parser or prompt change ships.
4. Owner decisions of 29 Nov in this round: no silent 5% GST at the counter; customer names and GSTINs no longer sent to the AI; recordings capped at 100.

Non-goals (this round)
- Sending the AI a shortlist of likely items for big shops (later; see `FUTURE_DISCUSSIONS.md`).
- The kacha review tab for Tally (separate design).
- Any new language rules in the phone's offline parser or the server's typed-text fallback. Both are frozen as they are.
- WhatsApp changes beyond what it gets for free from the shared server code.

Anti-goals (failure even if it "works")
- The app bills a confident wrong item because the AI swapped the spoken word for a shop item name.
- A spoken number or item silently disappears.
- The AI's arithmetic reaches a bill.
- Any of today's 528 tests are deleted to make room. Expectations may change only where this design changes behaviour on purpose, and each such change is listed in the commit message.

## 3. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Rule book: one shared list of named phrase patterns, used by server and phone | Predictable and offline, but every new phrasing is code, and Hindi/Mewari phrasing has no end |
| B | AI does everything, including item choice and maths | Little code, but money decisions move into an unpredictable model and testing costs money |
| **C (chosen by owner)** | AI understands the speech; app checks and decides money | Language lives in one place (prompt + examples); money stays in tested code; needs the replay set to trust prompt changes |

## 4. Design

### 4.1 What the AI returns (schema v2)

Backward compatible with today's `RawGeminiExtractionSchema`; new fields are optional.

Per line:
- `rawText` (required): the exact words from the transcript this line came from.
- `itemText`: the item **as heard**, including any size ("16 mm sariya", "500 ml tel"). Never replaced with a shop item name.
- `qty`, `unit`: how much was bought.
- `unitRate` and new `rateUnit`: a price per unit, and the unit it is per ("1 kilo kela 50 rupe": `unitRate` 50, `rateUnit` "Kg").
- `spokenAmount`: a rupee total, only if said.
- `action`: ADD / SET / REMOVE (unchanged).

Top level: `transcript`, `partyText` (name as spoken), `paymentMode`, `voucherType`, `invoiceDate`, and new `unreadText: string[]` for parts the AI heard but could not turn into a line.

Prompt changes:
- Remove the customer/supplier list and GSTINs entirely (voice and image prompts).
- Items: send names and aliases only, as a spelling hint (no prices, units or packs). Rule: "write itemText as heard; never replace it with a dictionary name". *My call:* a spelling hint helps brand names be written consistently; prices and packs are app decisions and the AI does not need them.
- Add the village rate pattern and "char char sau" as worked examples. Examples live in one list in code so the replay set can point to them.

### 4.2 Lenient reading of the AI reply

- Each field is checked on its own. A bad value (0, text instead of a number, an unknown payment word, an odd date, an empty phrase) becomes empty, not an error. Today any one of these throws away the whole recording (reproduced five ways in the review).
- A line with no usable item, quantity, rate or total becomes a "Not understood" entry carrying its `rawText`.
- A reply that is not JSON at all: the transcript, if it can be recovered, becomes one "Not understood" entry. If not even that, the phone shows the existing "didn't catch that" card. A malformed reply is never queued for automatic retry.

### 4.3 App-side checking (server)

For AI-sourced lines, `postProcessRawLines` stops re-reading the phrase with patterns when the AI gave a value. It keeps:
- Item matching and its thresholds, generic-word rule, aliases, new items (unchanged rules).
- Rate with `rateUnit`: total = qty converted into the rate's unit × rate ("3 kilo" at ₹50/Kg = ₹150). A mismatch with a spoken total keeps qty and rate and marks Check (current rule).
- Pack and unit conversion against the item's own alternate units; weight-for-sealed-pack rules (unchanged).
- Price source order, unusual-price flags, GST lookup.
- Corrections and duplicate removal (unchanged).
- Customer matching: the app matches the AI's `partyText` against the shop's customers with today's `resolvePartyDeterministically` rules (auto-set only at 0.85 or more with a cue word or exact name; chips from 0.6; cue words stay in app code). Only the AI stops seeing the list.
- A rate whose unit cannot be converted to the line's unit (₹50 per Kg for an item sold by the piece with no weight per piece): no total is computed, the line is ₹0 and marked Check, so it blocks the bill until fixed (*my call*).

The phrase patterns are kept only for lines where the AI left a field empty, and for the typed-text fallback. *My call:* deleting them outright would break typed input without a key; freezing them is enough to stop the drift.

### 4.4 Coverage check ("Not understood" lines)

After the lines are built, the app compares the transcript with what was used:
- Every number (digits or Hindi/Mewari number words) and every other word must fall inside some line's `rawText`, the `partyText`, the AI's `unreadText`, or a short filler list (greetings such as "ram ram sa", "aur", "ji", payment and customer cue words, "add", "items", "price per").
- Leftover runs become "Not understood" entries, merged with the AI's `unreadText`.
- The filler list is tuned on the replay set so normal speech produces no false entries.
- Matching (*my call*): both sides are lower-cased, Devanagari digits turned into 0-9, punctuation removed; a word counts as used if it or its sound-alike skeleton (`phoneticSkeleton` in `@kirana/shared`) appears in a used span. The prompt tells the AI to copy `rawText` from its own transcript, in the same script.
- Applies to AI-sourced results on the server (counter voice, and WhatsApp drafts through the same code). Not to the phone's offline parser or the typed-text fallback, which are frozen.

### 4.5 Phone

- A "Not understood" row shows the words as heard. Tapping it opens the item editor with that text as the name, so it becomes a line. A second action dismisses it.
- **The bill cannot be made while a "Not understood" row is open**, the same as other unverified lines (existing rule: nothing guessed reaches a pakka bill). *My call*, following that rule.
- The full transcript stays visible under the bill, as "Heard" already is.
- Voice requests wait up to 30 s (today 12 s for every request); other requests keep 12 s. The server retries the AI once on a timeout or a 5xx error. A queued recording is retried at most 3 times and then shown as failed with its transcript. A queued recording that later succeeds goes back into the current cart if that bill is still open, otherwise into Orders as today. In the cart, its ADD lines arrive marked Check; its SET and REMOVE lines are not applied but shown as "Not understood" rows with their words, because the cart may have changed since (*my call*: a late correction must never edit the wrong line).

### 4.6 GST for new items at the counter

Remove the silent 5% (`PROVISIONAL_DEFAULT_GST_SLAB` in `packages/shared/src/provisional-item.ts`). When neither the item, learned knowledge nor the HSN table gives a rate, the new-item line shows "GST?" and cannot be verified until a slab is picked (0/5/18/40 chips already exist in the item editor). A learned or table rate is shown pre-selected but still needs one tap. Drafts already work this way.

### 4.7 Recording cap

Keep at most 100 audio files per shop in `data/voice-log`. When a new one arrives, the oldest audio not used by a replay case is deleted. Text records are kept; deletion of text is a later discussion.

### 4.8 Replay test set

Two kinds of case, stored under `apps/api/tests/voice-replay/`:
- **App cases** (run in `npm test`, free): a saved AI reply plus the correct bill. Tests the app-side checking. Each case is scored per line (item, qty, unit, rate, total, action), plus customer, payment and "Not understood" entries.
- **Live cases** (run by hand with `npm run replay:live`, costs Gemini calls): the recording plus the correct bill. Tests the prompt. The report gives a per-line score and lists every case that got worse. Run before any prompt change ships.

The source is the 18 logged recordings. The correct bills are written in a plain list for the owner to check (see §6). Committed case files hold transcripts and AI replies with real names replaced by placeholders; audio stays in the git-ignored voice-log folder.

Workflow for any new failure: save the case → label where it failed (misheard / misunderstood / wrong item / wrong maths) → fix only that step (prompt for the first two, app code for the last two) → all cases must pass.

## 5. Order of work

1. Lenient reading, the `unreadText` field, and "Not understood" (4.2, 4.4, phone row 4.5). Highest value: nothing is lost. It uses today's per-line `rawText`, which already exists; only `unreadText` is new in this step.
2. Timeouts and retries (rest of 4.5).
3. The rest of schema v2 (`rateUnit`) and the prompt (4.1), with app-side checking (4.3).
4. Replay set (4.8), first app cases, then the live script.
5. GST ask (4.6), privacy (prompt part of 4.1), recording cap (4.7).

Execution: a Sonnet orchestrator splits these into Haiku worker tasks in separate worktrees, reviews and merges them, and runs `npm run typecheck && npm test` once after merging.

## 6. Owner answers

- **Correct bills for the replay set (owner, 29 Nov):** the agent drafts the correct bill for each logged recording from its transcript; the owner corrects the drafts. Of 18 records, 14 have audio and about 13 have usable speech. Until the admin tool exists, the drafts are a plain list in `apps/api/tests/voice-replay/EXPECTED.md`; the admin tool's parser review page (separate design) will replace it.

## 7. Left to the builder

Exact names of new fields and files, the filler word list's first version, how to word "Not understood" in Hindi and English (both required in `translations.ts`), and the scoring format of the replay report.
