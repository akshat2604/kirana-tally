# Photo replay

A fixed set of bill photos with the expected answers, so a prompt or model change is judged on
every photo, not only the latest bad one.

- `cases/<id>.json`: one case per distinct photo. `recordId` is the voice-log record (channel PHOTO).
  `printedText` is what the photo prints (used to check that a matched catalog name is on the bill).
  `expected` holds the date, payment mode (one value or a list), lines (item as printed, qty, unit,
  rate, total, hsn) and `notLines` (words that must not form a line, e.g. handwritten "Paid").
- `score.ts`: the pure scorer (unit tests in `tests/photo-replay.test.ts`).
- `scripts/photo-replay-live.ts`: runs the cases through the real Gemini (`npm run photo:replay`).

## Run

    npm run photo:replay -- --runs 3
    npm run photo:replay -- --runs 3 --temperature 0
    npm run photo:replay -- --runs 3 --no-photo-rules
    npm run photo:replay -- --only=groom-store-1650

Needs `GEMINI_API_KEY` in the root `.env`. Each run calls Gemini once per case. The shop catalog is
read from `data/voice-log/photo-replay-catalog.json` (git-ignored; made from the latest backup).

## Add a case

1. Find the photo's record id (`channel: "PHOTO"` in `data/voice-log/records/<shop>/*.jsonl`).
   Skip records whose photo bytes are identical to a case already here (same `sha256`).
2. Write `cases/<short-name>.json`. The file name must equal `id`. Copy the printed numbers
   exactly; use `null` for an HSN the bill does not print, and omit a field you cannot read.
3. Keep `status: "draft"` until the owner has checked the expected answers.

## Scoring

Per case, 0 to 1: line recall x 0.4, field accuracy (qty, unit, rate, total, hsn) x 0.3,
date and payment mode x 0.1, and clean lines x 0.2 (extra lines, junk lines and unsupported matched
names each count against the case). The overall score is the mean over cases.
The script also prints the spread across runs: same photo, different answers.

## Rule

Change the prompt or the model only when the whole-set mean goes up, and the spread does not.
Compare at least 3 runs of each setting. A single case going up is not enough.
