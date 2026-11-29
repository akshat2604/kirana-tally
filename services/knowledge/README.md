# @kirana/knowledge

Learning and recommendations for Kiran, kept separate so it can become its own repo/service.

- `src/voice-log/` — every voice/photo order: audio, transcript, raw AI output, parsed lines, and the
  final bill lines the owner approved (the label). Exported as JSONL for training/evaluation.
- `src/kb/` — shop and global knowledge base built from Kiran sales and TallyPrime (masters + vouchers):
  how often an item is billed, usual rate, usual GST slab, whether it usually goes on a pakka bill.
- `src/reco/` — recommendations served to the app (rate/GST fill, "usually not on pakka bill", …).

Depends only on `@kirana/shared`. apps/api implements the storage ports in `src/ports.ts`
(`VoiceLogStore` is implemented by `FileVoiceLogStore` in `apps/api/src/services/voiceLogStore.ts`).

## Voice training log

Every voice order (`POST /ai/parse-voice`) and photo (`POST /ai/parse-image`, channel `PHOTO`) writes one
record. When the owner finalizes the bill on the counter phone, the phone sends the record ids with the
invoice (`voiceLogIds`), and the server attaches a label: the final bill lines and how each heard line
changed.

**Privacy:** recordings contain real customer voices. Keep the voice-log folder private, tell customers,
and never commit it. `VOICE_LOG=off` disables logging; `VOICE_LOG_DIR` sets the folder (default
`<repo>/data/voice-log`, git-ignored).

### Storage layout (`FileVoiceLogStore`)

```text
<VOICE_LOG_DIR>/
  audio/<shopId>/<yyyy-mm>/<id>.<ext>    recording (m4a, ogg, …) or photo (jpg, png, …)
  records/<shopId>/<yyyy-mm>.jsonl       append-only; one JSON object per line
```

A line in `records/*.jsonl` is either a record (a `VoiceLogRecord` object) or a label line:

```json
{"type":"label","id":"<record id>","label":{ ...VoiceLogLabel }}
```

Label lines go to the file of the month they were added. `list` and `get` fold them into their record
(last label wins). Torn lines (a crash mid-write) are skipped.

### `VoiceLogRecord`

| Field | Meaning |
|---|---|
| `id`, `shopId`, `createdAt` | record id (UUID), shop, ISO time |
| `channel` | `COUNTER_APP` \| `WHATSAPP` \| `PHOTO` |
| `language?` | optional hint from the client |
| `audio?` | `{ path, mimeType, bytes, sha256 }`; `path` is relative to the log root |
| `inputText?` | typed text sent with the request |
| `transcript` | transcript returned by the parser |
| `parserSource?` | `GEMINI` (live model) or `FALLBACK` (offline deterministic parser) |
| `model` | `GEMINI_MODEL` value, or `deterministic-fallback` |
| `rawModelOutput?` | the model JSON after schema validation |
| `parsedLines` | `{ itemText, qty, unit, spokenAmount, unitRate, action, status, matchedItemId, matchedItemName, isNewItem }[]` |
| `currentCartContext?` | cart lines already on the bill before this recording |
| `catalogVersion?` | `{ count, hash }` of the item ids at parse time |
| `label?` | see below |

### `VoiceLogLabel`

`{ labeledAt, source: 'FINAL_BILL', invoiceId, invoiceNumber, finalLines, diffs, addedByOwner }`

- `finalLines`: `{ itemId, itemName, qty, unit, rate, lineTotal }` of the approved bill.
- `diffs`: one entry per parsed line, `{ parsedIndex, diff, finalIndex? }`, where `diff` is
  `KEPT`, `EDITED_QTY`, `EDITED_RATE`, `CHANGED_ITEM` or `REMOVED`. Pairing: same item id, then same
  name, then (for leftovers) same qty and unit.
- `addedByOwner`: indexes into `finalLines` that did not come from the voice order.

### Training export

`GET /api/shops/:shopId/voice-log/export?since=YYYY-MM-DD&labeledOnly=true` (primary counter only)
returns `application/x-ndjson`, produced by `toTrainingJsonl`. Each line:

```json
{
  "id": "...", "shopId": "...", "createdAt": "...", "channel": "COUNTER_APP", "language": "hi",
  "audio": { "path": "audio/<shopId>/2026-11/<id>.m4a", "mimeType": "audio/mp4", "sha256": "..." },
  "inputText": "...", "transcript": "...", "parserSource": "GEMINI", "model": "gemini-3.5-flash-lite",
  "rawModelOutput": { }, "parsedLines": [ ], "currentCartContext": [ ], "catalogVersion": { "count": 0, "hash": "" },
  "labeled": true,
  "target": { "invoiceId": "...", "invoiceNumber": "26-27/C-0007", "labeledAt": "...",
              "lines": [ ], "diffs": [ ], "addedByOwner": [ ] }
}
```

`audio` and `target` are `null` when absent. The audio itself is not in the export: join by `audio.path`
under the voice-log folder. Before writing, the export redacts phone numbers (`<PHONE>`) and the shop's
customer and supplier names (`<CUSTOMER>`) from the transcript, typed input, raw model output and cart
names (`redactForExport`). Pass `redact: false` to `toTrainingJsonl` only for private analysis.
