# @kirana/knowledge

Learning and recommendations for Kiran, kept separate so it can become its own repo/service.

- `src/voice-log/` — every voice/photo order: audio, transcript, raw AI output, parsed lines, and the
  final bill lines the owner approved (the label). Exported as JSONL for training/evaluation.
- `src/kb/` — shop and global knowledge base built from Kiran sales and TallyPrime (masters + vouchers):
  how often an item is billed, usual rate, usual GST slab, whether it usually goes on a pakka bill.
- `src/reco/` — recommendations served to the app (rate/GST fill, "usually not on pakka bill", …).

Depends only on `@kirana/shared`. apps/api implements the storage ports in `src/ports.ts`.
