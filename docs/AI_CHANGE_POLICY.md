# How we change the AI (prompts, models) without overfitting

Applies to voice, photo and WhatsApp reading (Gemini). Decided with the owner on 1 Dec 2026, after a review of
5 real bill photos. Parts marked **proposed** are my numbers for the owner to confirm.

## The problem

A new bad bill is easy to fix by adding a line to the prompt. Do that every time and the prompt grows,
rules start to clash, Gemini follows each one less reliably, and a fix for one bill quietly breaks another.
Nobody notices, because only the latest bill gets checked. Five bills are a drop in the sea.

## Where a fix goes (try in this order)

1. **A check the app always applies.** Gemini will keep inventing new mistakes; the app should test every reading
   against rules that cannot be wrong, whatever the bill looks like. Examples already in code:
   an item name must appear on the line it came from (`photoLines.ts`), HSN must be 4/6/8 digits,
   qty × rate must equal the amount, new items and unusual prices are marked Check, nothing unread is dropped.
   Anything that fails goes to the shopkeeper as "check this". Prefer rules about *what must be true*
   over word lists. A list ("paid", "jama", "baki"…) only catches words already seen; it is the weakest kind.
2. **Learning from the shop's own corrections, not from the prompt.** A correction becomes an alias for that shop
   (Dukaan Dictionary) and is written to the correction log. Corrections should improve results while the
   prompt stays the same.
3. **A prompt line**, only when the case below is met.
4. **A stronger model or another setting**, tested the same way.

## What is eligible for a prompt change

All of these, not some:

- **A pattern, not one bill.** It has shown up in **at least 3 different bills**, ideally from 2 shops or 2 kinds
  of paper (printed, handwritten, voice). One-off cases go to rule 1 or 2 above. *(proposed)*
- **A check cannot catch it.** If a rule of the kind in step 1 can catch or contain it, write that instead.
- **The wording is general.** It states a rule about the task ("itemText must be visible on that line"), never a
  name of an item, shop, brand or bill.
- **The whole test set agrees.** Run the fixed set before and after. The mean must go up **and no case may get
  worse**. Differences of about 0.03 on 5 bills are noise: do not act on them. *(proposed: needs ≥ 0.03 more
  on at least 10 cases)*
- **The prompt does not grow for free.** Each line must show what it earns on the set. When code starts covering a
  line, delete the line.

## What happens to every new bad bill

1. It is added to the fixed test set (`apps/api/tests/photo-replay/`, voice: `apps/api/tests/voice-replay/`) as
   `status: draft` with the right answer. The owner confirms the answer. Customer names and phone numbers are
   masked before anything is committed.
2. It is fixed by step 1 or 2 if possible.
3. Only if it fits the list above does the prompt change, and the change is judged on the **whole** set.

## How to run it

```bash
npm run photo:replay -- --runs 3                      # today's settings
npm run photo:replay -- --runs 3 --no-photo-rules     # without the three photo-rule prompt lines
npm run photo:replay -- --runs 3 --temperature 0
npm run replay:live -- --live-only                    # voice cases against real Gemini
```

Photos, customer names and the shop's item list stay in the git-ignored `data/` folder. Photos go only to Gemini,
as they do when the shopkeeper uploads them.

## What we measured (1 Dec 2026, 5 bills, 3 runs each)

| Setting | Score | Difference between reads |
|---|---|---|
| Today (temperature 0.1, three photo rules) | 0.95 | 0.02 |
| Without the three photo rules | 0.92 | 0.03 |
| Temperature 0 | 0.95 | 0.01 |

Result: the three photo rules stay (without them Gemini again took the salesman column as HSN, picked up a tailor
note as an item, and read the price before tax). Temperature stays at 0.1: 0 ties it, and 5 bills cannot show
that less spread is real. Test again when there are more photos.

## Track progress with corrections, not with the latest bad bill

Count corrections per shop per week from the correction log (`data/corrections/`). If that number falls, the
system is improving. A single bad bill is a test case, not a verdict.

## Before spending on more computing

Settings first (temperature, image size), then a stronger model for photos (the cheapest model reads both voice and
photos today), judged on the same set. A bigger model is a change like any other.

## Known open points

- Gemini's photo `paymentMode` is not used (only `paymentCue`); UPI or udhaar printed on a bill reads as cash.
- The same photo can give different lines on two reads (seen on identical bytes).
- The payment-note rule is a word list; it is the part most likely to need a general check instead.
- The photo set is 5 bills, all printed. Handwritten kacha slips are not in it yet. Add them first.
