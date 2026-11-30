# Kacha → Pakka Batch Conversion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The shopkeeper photographs kacha slips (or dictates a bill), reviews them as a batch on the phone, and Kiran produces Tally sales vouchers that import into his own Tally company, using his real October items, customers and prices.

**Architecture:** A one-time import turns the shop's Tally export (`Master.xml` + `Transactions.xml`) into parties, items, price history, Tally voucher lines and a per-shop Tally profile (voucher type and ledger names). Photos and dictations become server drafts tagged with a batch; confirm splits pakka/kacha lines, and the voucher exporter uses the shop's profile. A per-shop practice switch keeps everything out of Tally until the reading is proven.

**Tech Stack:** TypeScript ESM, npm workspaces; Zod (`@kirana/shared`), fast-xml-parser (`@kirana/tally-xml`), Fastify + Drizzle/PGlite (`@kirana/api`), Expo SDK 58 React Native (`@kirana/mobile`), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-kacha-to-pakka-design.md`

## Global Constraints

- Real shop data (`data/tally/*`) is never committed, never read by tests, never sent to the AI. Tests use synthetic fixtures with the same XML shape (UTF-16LE, `ENVELOPE/BODY/IMPORTDATA/REQUESTDATA/TALLYMESSAGE/VOUCHER`).
- Money is paise-exact; every exported voucher must pass `validateTallyVoucherBalance` (0.00 difference).
- Every finalized invoice still writes a `tally_sync_outbox` row (core rule); practice mode only changes its status.
- No line that is unverified (new item, `needsCheck`, ₹0, unanswered question) is finalized — existing `draftVerificationChecks` stays in force for every new path.
- Kacha lines never reach Tally (owner, 30 Nov 2026).
- Every new user-facing string goes into both `en` and `hi` in `apps/mobile/src/i18n/translations.ts`.
- Bill date priority: date written on the slip → capture date of the photo/recording.
- Shared contract changes (`packages/shared/src/schemas.ts`, `apps/api/src/types.ts`) are optional fields only (backward compatible); rebuild shared after editing (`npm run build --workspace=@kirana/shared`).
- After `apps/api/src/db/schema.ts` changes: `npm run db:generate --workspace=@kirana/api`, commit the migration.
- Helper agents: `model: haiku`, own worktree, ~80 tool calls per task (AGENTS.md §7.8). Run only the touched workspace's tests while working.

## Facts from the real export (for fixtures)

- Sales vouchers: `VCHTYPE="Sales Gst All"`, `<VOUCHERTYPENAME>Sales Gst All`, `<GUID>`, `<VOUCHERNUMBER>918`, `<DATE>20261001`, `<PARTYLEDGERNAME>` (`Cash`, `DEBTORS`, or a party), `ISCANCELLED`/`ISOPTIONAL`/`ISDELETED`.
- Purchases: `Purchases Gst All`. Other types (Receipt, Payment, Contra, Journal) are ignored.
- Inventory line (`ALLINVENTORYENTRIES.LIST`): `STOCKITEMNAME`, `GSTHSNNAME` (HSN, e.g. `33074100`), `RATE` `104.76/Pkt` (tax-exclusive), `INCLVATRATE` `110.00/Pkt` (tax-inclusive, may be absent), `AMOUNT` `523.80`, `ACTUALQTY` ` 5 Pkt`, `RATEDETAILS.LIST` with `GSTRATEDUTYHEAD` `IGST` + `GSTRATE` ` 5` (total slab; CGST/SGST give halves), `ACCOUNTINGALLOCATIONS.LIST/LEDGERNAME` `Sales GST`.
- Ledger entries on sales: `Sales GST`, `CGST`, `SGST`, `Round Off`, party/`Cash`.
- Units seen: Pkt, Pic, Doz, jar, BOTTLE, Beg, TIN, SET, Crt, kg, Box.
- Masters: ledgers whose `<PARENT>` is `Sundry Debtors` or a group whose own parent is `Sundry Debtors` (e.g. group `Sundry Debtors Dhariawad` → parent `Sundry Debtors`); `GSTREGISTRATIONTYPE`, `PARTYGSTIN`, `LEDSTATENAME`.

## Review Focus

1. **Re-importing the same or an overlapping export** must not duplicate parties, items, price observations or voucher lines — expected: counts unchanged on a second run. (Task 4)
2. **A slip whose lines are all kacha** must produce no invoice number and no outbox row, but still stock and udhaar — expected: `ConfirmDraftResult.invoice` undefined, kacha slip recorded. (Task 7)
3. **Udhaar for a customer who is not a Tally ledger** must post to the profile's generic credit ledger (`DEBTORS`), never to `Cash` and never invent a ledger. (Task 8)
4. **An interstate party when the profile has no IGST ledger** must fail the export loudly with a clear error code, not write a voucher Tally rejects. (Task 8)
5. **"Approve all ready"** must skip every draft that still has any verification check — expected: only clean drafts confirmed. (Task 10)
6. **Tax-exclusive `RATE` vs tax-inclusive price history** — price observations must be tax-inclusive per unit (`INCLVATRATE`, or `RATE × (1 + slab/100)` when absent). (Task 4)

---

### Task 1: Contracts and storage for profile, batch and practice mode

**Files:**
- Modify: `packages/shared/src/schemas.ts` (ShopSchema ~98, PartySchema ~182, DraftBillSchema ~292, TallySyncStatusSchema ~429, InvoiceLineInputSchema)
- Modify: `packages/shared/src/price-stats.ts:9-24`
- Modify: `apps/api/src/types.ts` (FinalizedInvoice record type)
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/db/repository.ts` (memory impl), `apps/api/src/db/postgres-repository.ts`
- Create: migration via `npm run db:generate --workspace=@kirana/api`
- Test: `packages/shared/tests/schemas.test.ts` (or the existing schema test file), `apps/api/tests/postgres.test.ts`

**Interfaces:**
- Produces (shared):
  ```ts
  export const ShopTallyProfileSchema = z.object({
    salesVoucherTypes: z.array(z.string().min(1)).min(1),   // e.g. ['Sales Gst All']
    purchaseVoucherTypes: z.array(z.string().min(1)).default([]),
    salesVoucherTypeForExport: z.string().min(1),            // 'Sales Gst All'
    salesLedger: z.string().min(1),                          // 'Sales GST'
    cgstLedger: z.string().min(1).optional(),                // 'CGST'
    sgstLedger: z.string().min(1).optional(),                // 'SGST'
    igstLedger: z.string().min(1).optional(),
    roundOffLedger: z.string().min(1).optional(),            // 'Round Off'
    cashLedger: z.string().min(1),                           // 'Cash'
    genericCreditLedger: z.string().min(1).optional(),       // 'DEBTORS'
  });
  export type ShopTallyProfile
  ShopSchema += tallyProfile: ShopTallyProfileSchema.optional(), tallySendEnabled: z.boolean().optional()  // undefined/false = practice mode
  PartySchema += group: z.string().min(1).optional()          // Tally group, e.g. 'Sundry Debtors Dhariawad'
  DraftBillSchema += inputSource: z.enum(['PHOTO','VOICE']).optional(), batchId: z.string().min(1).optional(),
                     capturedAt: z.string().min(1).optional(), mediaRef: z.string().min(1).optional() // voiceLogId
  InvoiceLineInputSchema += onPakkaBill: z.boolean().optional()  // per-line override; undefined = item default
  TallySyncStatusSchema += 'HELD_PRACTICE'
  PriceObservationSource += 'TALLY_SALE'; PriceObservation += partyId?: string
  ```
- Produces (api): `FinalizedInvoice` gains `tallyVoucherNumber?: string`. New drafts columns, shop columns (`tally_profile` jsonb, `tally_send_enabled` boolean), party `group` text, invoice `tally_voucher_number` text, price observation `party_id` text — all nullable.

- [ ] **Step 1: Failing tests.** Schema test: `ShopSchema.parse({...validShop, tallyProfile: {salesVoucherTypes:['Sales Gst All'], salesVoucherTypeForExport:'Sales Gst All', salesLedger:'Sales GST', cashLedger:'Cash'}})` keeps the profile; a shop without it still parses; `DraftBillSchema` keeps `batchId`/`inputSource`/`capturedAt`/`mediaRef`; `TallySyncStatusSchema.parse('HELD_PRACTICE')` ok. Postgres test (`postgres.test.ts`): round-trip a shop with `tallyProfile` + `tallySendEnabled:false`, a party with `group`, a draft with `batchId`, an invoice with `tallyVoucherNumber`, a price observation with `partyId`.
- [ ] **Step 2:** Run `npm test --workspace=@kirana/shared` and `npm test --workspace=@kirana/api -- postgres` → FAIL.
- [ ] **Step 3:** Add the fields above; store/read them in both repositories; generate the migration.
- [ ] **Step 4:** Build shared, re-run both → PASS; `npx tsc --noEmit` in `apps/api` and `apps/mobile` clean.
- [ ] **Step 5:** Commit `feat(shared,api): tally profile, practice mode, batch fields on drafts`.

### Task 2: Parse a full Tally transactions export

**Files:**
- Create: `packages/tally-xml/src/transactions.ts` (export from `src/index.ts`)
- Create: `packages/tally-xml/tests/fixtures/transactions-sample.ts` (builds a small synthetic export string; encode to UTF-16LE in the test)
- Test: `packages/tally-xml/tests/transactions.test.ts`

**Interfaces:**
- Consumes: `decodeTallyXmlBuffer`, `sanitizeTallyXmlForImport`, existing tree helpers in `xml-utils.ts`.
- Produces:
  ```ts
  export interface ParsedTallyLine {
    stockItemName: string; hsnCode?: string; qty: number; unit: string;
    rateExclPaise: number;          // from RATE
    rateInclPaise?: number;         // from INCLVATRATE when present
    amountPaise: number;            // |AMOUNT|
    gstSlab?: number;               // IGST GSTRATE, else CGST+SGST
    ledgerName?: string;            // ACCOUNTINGALLOCATIONS ledger
  }
  export interface ParsedTallyVoucher {
    guid: string; voucherType: string; voucherNumber: string; date: string /* YYYY-MM-DD */;
    partyLedgerName: string; isInvoice: boolean;
    ledgerNames: string[];          // every LEDGERNAME on ALLLEDGERENTRIES/LEDGERENTRIES
    lines: ParsedTallyLine[];
  }
  export function parseTallyTransactionsXml(input: string | Buffer | Uint8Array): ParsedTallyVoucher[];
  export function inferShopTallyProfile(vouchers: ParsedTallyVoucher[]): ShopTallyProfile;
  ```
  `inferShopTallyProfile`: sales types = voucher types whose name starts with "sales" (case-insensitive) and that have inventory lines; export type = the most frequent; `salesLedger` = most frequent line `ledgerName` on sales; tax/round-off/cash/generic-credit = ledger names on sales vouchers matching `/^(output )?cgst$/i`, `/^(output )?sgst$/i`, `/^(output )?igst$/i`, `/round ?off/i`, `/^cash$/i`, `/^(sundry )?debtors$/i`; purchase types = names starting with "purchase".

- [ ] **Step 1: Failing tests** (fixture: 3 sales `Sales Gst All` incl. one `ISCANCELLED Yes`, 1 `Purchases Gst All`, 1 `Receipt`):
  - `parseTallyTransactionsXml(utf16Buffer)` returns 4 vouchers (cancelled and deleted skipped; Receipt returned with `lines: []`).
  - first sales line equals `{stockItemName:'ZB POUCH SMALL MIX 5/-', hsnCode:'33074100', qty:5, unit:'Pkt', rateExclPaise:10476, rateInclPaise:11000, amountPaise:52380, gstSlab:5, ledgerName:'Sales GST'}`.
  - a line with only CGST 9 + SGST 9 gives `gstSlab: 18`.
  - `inferShopTallyProfile(...)` equals `{salesVoucherTypes:['Sales Gst All'], purchaseVoucherTypes:['Purchases Gst All'], salesVoucherTypeForExport:'Sales Gst All', salesLedger:'Sales GST', cgstLedger:'CGST', sgstLedger:'SGST', roundOffLedger:'Round Off', cashLedger:'Cash', genericCreditLedger:'DEBTORS'}` (no `igstLedger`).
- [ ] **Step 2:** `npm test --workspace=@kirana/tally-xml` → FAIL.
- [ ] **Step 3:** Implement in `transactions.ts`.
- [ ] **Step 4:** → PASS; `npx tsc --noEmit` in `packages/tally-xml`.
- [ ] **Step 5:** Commit `feat(tally-xml): parse full transactions export and infer shop profile`.

### Task 3: Masters import keeps village sub-groups

**Files:**
- Modify: `packages/tally-xml/src/importer.ts` (party role resolution in `parseTallyMastersXml` / `toSharedParties` ~825)
- Test: `packages/tally-xml/tests/importer.test.ts`

**Interfaces:**
- Produces: `ImportedParty.group?: string`; `toSharedParties` sets `Party.group`. A ledger is a CUSTOMER when its parent group chain (via GROUP masters in the same file) reaches `Sundry Debtors`, SUPPLIER for `Sundry Creditors`.

- [ ] **Step 1: Failing test:** masters fixture with `GROUP NAME="Sundry Debtors Dhariawad"` (parent `Sundry Debtors`) and ledger `Test Kirana` under it → party `{role:'CUSTOMER', group:'Sundry Debtors Dhariawad'}`; ledgers under `Sales Accounts`/`Duties & Taxes` are not parties.
- [ ] **Step 2:** FAIL. **Step 3:** Resolve group chains. **Step 4:** PASS. **Step 5:** Commit `feat(tally-xml): parties under debtor sub-groups`.

### Task 4: Import the shop's Tally history (service + CLI)

**Files:**
- Create: `apps/api/src/services/tallyHistoryImport.ts`
- Create: `apps/api/scripts/import-tally-history.ts`; root `package.json` script `"tally:import-history": "npm run build --workspace=@kirana/shared --workspace=@kirana/tally-xml && npx tsx apps/api/scripts/import-tally-history.ts"`
- Test: `apps/api/tests/tally-history-import.test.ts`

**Interfaces:**
- Consumes: Task 2 `parseTallyTransactionsXml`, `inferShopTallyProfile`; Task 3 parties; repo `upsertParty`, `upsertStockItem`, `findStockItemByTallyIdentity`, `findPartyByTallyIdentity`, `addPriceObservations`, `upsertTallyVoucherLines`, `updateShop`; `createKnowledgeService(...).refreshShopKnowledge(shopId)`.
- Produces:
  ```ts
  export interface TallyHistoryImportResult {
    parties: { created: number; updated: number };
    items: { created: number; updated: number };
    priceObservations: number; voucherLines: number; profile: ShopTallyProfile;
  }
  export async function importTallyHistory(
    repo: KiranRepository, shopId: string,
    files: { mastersXml: string | Buffer; transactionsXml: string | Buffer },
  ): Promise<TallyHistoryImportResult>;
  ```
  CLI: `npm run tally:import-history -- --shop <shopId> <Master.xml> <Transactions.xml>` with `DATABASE_URL` from env; prints the result as JSON.
- Rules:
  - Items from sales + purchase lines, keyed by `tallyName` = `stockItemName`: `baseUnit` = most frequent unit; `gstSlab` = most frequent slab; `hsnCode` = most frequent HSN; `sellingPrice` = median tax-inclusive sales rate in rupees (`isTaxInclusive: true`); `onPakkaBillByDefault: true` (seen on a Tally sales or GST purchase voucher = pakka, spec 6.7); never overwrite an existing item's `onPakkaBillByDefault` if already set (owner choice); `gstPending` false when slab known.
  - Price observations: one per sales line, `source:'TALLY_SALE'`, `partyId` (unless party is cash/generic credit), `ratePaise` tax-inclusive per unit (`rateInclPaise ?? round(rateExclPaise × (1 + slab/100))`), `invoiceId = 'tally:' + guid`, `id = 'tally:' + guid + ':' + lineIndex` (deterministic → idempotent; repo must ignore duplicate ids).
  - Voucher lines → `upsertTallyVoucherLines` (sales types from profile), then `refreshShopKnowledge`.
  - Shop: `tallyProfile` set; `tallySendEnabled` untouched (stays practice).
  - Lines with a unit different from the item's base unit are kept as observations only if units match; others skipped (pilot call: no alternate-unit guessing).

- [ ] **Step 1: Failing tests** with the Task 2/3 fixtures on a memory repo seeded with an empty shop:
  - result counts: parties created = fixture debtors + creditors; items created = distinct item names; `profile.salesLedger === 'Sales GST'`.
  - item `ZB POUCH SMALL MIX 5/-` → `{baseUnit:'Pkt', gstSlab:5, hsnCode:'33074100', sellingPrice:110, onPakkaBillByDefault:true, isTaxInclusive:true}`.
  - an observation from a line without `INCLVATRATE`, rate 100.00 excl, slab 18 → `ratePaise: 11800`.
  - **second run on the same files:** `parties.created === 0`, `items.created === 0`, `listPriceObservations` length unchanged, voucher line count unchanged.
  - an item pre-set with `onPakkaBillByDefault:false` stays false.
- [ ] **Step 2:** `npm test --workspace=@kirana/api -- tally-history` → FAIL.
- [ ] **Step 3:** Implement service + CLI (memory repo duplicate-id guard in `addPriceObservations` if missing; Postgres uses `on conflict do nothing`).
- [ ] **Step 4:** PASS; tsc clean.
- [ ] **Step 5:** Commit `feat(api): import shop Tally history (parties, items, prices, profile)`.

### Task 5: Live pulls understand the shop's voucher types; Tally number map

**Files:**
- Modify: `apps/api/src/tally/voucherRegister.ts:47` (`parseVoucherRegisterXml`)
- Create: `apps/api/src/services/tallyNumberLink.ts`
- Modify: `apps/api/src/services/tallyHistoryImport.ts` (call the linker after import)
- Test: `apps/api/tests/tally-number-link.test.ts`, extend the existing voucher register test

**Interfaces:**
- Consumes: Task 1 `ShopTallyProfile`, `FinalizedInvoice.tallyVoucherNumber`; Task 2 `ParsedTallyVoucher`.
- Produces:
  ```ts
  parseVoucherRegisterXml(xml: string, shopId: string, profile?: ShopTallyProfile): TallyVoucherLine[]
  // sales if type === 'sales' OR in profile.salesVoucherTypes (case-insensitive); slab falls back to line RATEDETAILS GSTRATE
  export async function linkTallyVoucherNumbers(
    repo: KiranRepository, shopId: string, vouchers: ParsedTallyVoucher[],
  ): Promise<{ linked: number }>;
  // matches voucher.guid (GUID or REMOTEID) to the outbox tallyGuid of a Kiran invoice; sets invoice.tallyVoucherNumber
  ```
  Repo addition: `setInvoiceTallyVoucherNumber(shopId, invoiceId, voucherNumber): Promise<void>` (memory + postgres).

- [ ] **Step 1: Failing tests:** register XML with `Sales Gst All` + profile → lines returned, `gstSlab` from GSTRATE; without profile → none (old behaviour). Linker: invoice whose outbox `tallyGuid` = `G1`, voucher `{guid:'G1', voucherNumber:'921'}` → `getInvoice(...).tallyVoucherNumber === '921'`, `linked === 1`; unknown guid → 0.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; pass `shop.tallyProfile` from the connector call site. **Step 4:** PASS. **Step 5:** Commit `feat(api): shop voucher types in Tally pulls; link Tally numbers to Kiran invoices`.

### Task 6: Suggestions and slip reading on drafts

**Files:**
- Modify: `apps/api/src/services/priceStats.ts`
- Modify: `apps/api/src/routes/ai.ts` (parse-image ~297, parse-voice; body schemas)
- Modify: `apps/api/src/services/gemini.ts` (kacha image prompt ~2428: ask for `paymentCue`)
- Create: `apps/api/src/services/slipDefaults.ts`
- Test: `apps/api/tests/slip-defaults.test.ts`, extend `apps/api/tests/ai-wa-pdf.test.ts`

**Interfaces:**
- Consumes: Task 1 fields; Task 4 observations with `partyId`.
- Produces:
  ```ts
  export function suggestLineRate(
    q: { itemId: string; unit: string; partyId?: string },
    observations: PriceObservation[],
  ): { ratePaise: number; source: 'CUSTOMER' | 'USUAL' } | undefined;
  // CUSTOMER = median of that party's last 5 matching obs (≥1); else USUAL = median of all (≥3); else undefined
  export function decidePaymentMode(input: {
    slipCue?: 'PAID' | 'CREDIT';  partyId?: string;
    history: PriceObservation[];   // party's past observations; invoice payment not stored → see below
  }): { mode: PaymentMode; source: 'SLIP' | 'HISTORY' | 'DEFAULT' };
  export function slipInvoiceDate(slipDate: string | undefined | null, capturedAt: string): string; // YYYY-MM-DD, IST
  ```
  History rule: a party with any `TALLY_SALE` observation where the voucher party was a named ledger was billed on credit → `CREDIT`; no party → `CASH`. (`DEFAULT` when neither.)
  Parse routes accept optional `batchId`, `capturedAt` (ISO), `asDraft: boolean` (voice only; true = create a draft like parse-image instead of returning cart lines). Drafts created get `inputSource`, `batchId`, `capturedAt`, `mediaRef = voiceLogId`, `invoiceDate = slipInvoiceDate(parsed.invoiceDate, capturedAt)` (the parser must report "no date read" as null, not today), `paymentMode` from `decidePaymentMode`, and for lines with no rate: the suggested rate with `needsCheck: true` + a reason `'SUGGESTED_RATE'`. Lines get `onPakkaBill` from the item's `onPakkaBillByDefault` (new items → `false`, spec 6.7).

- [ ] **Step 1: Failing tests:** `suggestLineRate` → CUSTOMER when the party has obs at ₹110 while median of all is ₹105; USUAL with 3 obs and no party; undefined with 2 obs and no party. `slipInvoiceDate(null,'2026-12-03T18:40:00Z')` → `'2026-12-04'` (IST); `slipInvoiceDate('2026-12-01', …)` → `'2026-12-01'`. `decidePaymentMode({slipCue:'PAID'})` → `CASH/SLIP`. Route test: parse-image with `batchId:'b1', capturedAt` and a fake Gemini reply with no date and a line without rate → draft has `batchId:'b1'`, `inputSource:'PHOTO'`, `invoiceDate` = capture day, line rate = suggested, line flagged.
  Slip photos (spec 8a): confirm the PHOTO media written by `captureVoiceLog` is pruned by the same per-shop cap as audio (`pruneAudio`); if not, extend it — test: 101 photo records → oldest photo file removed.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS (`npm test --workspace=@kirana/api`). **Step 5:** Commit `feat(api): slip date, payment and rate suggestions on photo/voice drafts`.

### Task 7: Draft confirm splits pakka and kacha lines; practice mode

**Files:**
- Modify: `apps/api/src/services/billing.ts` (`confirmDraft` ~1087, reuse `recordKachaSlipInTx` ~759; outbox enqueue)
- Modify: `apps/api/src/types.ts` (`ConfirmDraftResult.invoice` optional, add `kachaSlipId?`)
- Test: `apps/api/tests/draft-kacha-split.test.ts`

**Interfaces:**
- Consumes: Task 1 `onPakkaBill`, `tallySendEnabled`, `HELD_PRACTICE`.
- Produces: a line is kacha when `line.onPakkaBill === false`, or `line.onPakkaBill === undefined && item.onPakkaBillByDefault === false`. Pakka lines → invoice as today; kacha lines → `recordKachaSlipInTx`. All-kacha draft → no invoice number allocated, no outbox row, draft `FINALIZED`. Outbox status = `PENDING` when `shop.tallySendEnabled === true`, else `HELD_PRACTICE`. `exportVouchersXml(..., {pendingOnly:true})` and the connector ignore `HELD_PRACTICE`. Draft verification checks run on all lines (kacha included) before anything is written.

- [ ] **Step 1: Failing tests:** mixed draft (1 pakka, 1 kacha) → invoice with 1 line, kacha slip with 1 line, one outbox row `HELD_PRACTICE` (practice default); all-kacha draft → `result.invoice` undefined, sequence not advanced (next pakka confirm still gets `C-0001`), zero outbox rows, stock ledger has the kacha deduction; shop with `tallySendEnabled:true` → outbox `PENDING`; `exportVouchersXml(pendingOnly)` with only a held row → no vouchers.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** full `npm test --workspace=@kirana/api` PASS (existing confirm tests unchanged). **Step 5:** Commit `feat(api): draft confirm splits kacha lines; practice mode holds Tally rows`.

### Task 8: Voucher export uses the shop's Tally names

**Files:**
- Modify: `packages/tally-xml/src/exporter.ts` (`ExportVouchersOptions` ~50, sales voucher builder ~650-840)
- Modify: the API Tally service that calls `exportVouchersToTallyXml` (pass `shop.tallyProfile`)
- Test: `packages/tally-xml/tests/exporter.test.ts`

**Interfaces:**
- Consumes: Task 1 `ShopTallyProfile`; `FinalizedInvoice.paymentMode`, `partyId`, Kiran `invoiceNumber`.
- Produces: `ExportVouchersOptions.profile?: ShopTallyProfile`. When set: `VCHTYPE`/`VOUCHERTYPENAME` = `profile.salesVoucherTypeForExport`; every sales inventory allocation ledger = `profile.salesLedger`; tax ledgers = `cgstLedger`/`sgstLedger`/`igstLedger`; round-off = `roundOffLedger`; party ledger = the party's `tallyName` when the invoice has a party that came from Tally, else `cashLedger` for CASH/UPI, else `genericCreditLedger` for CREDIT; no `<VOUCHERNUMBER>` element (Tally numbers it); `<NARRATION>` begins with `Kiran <invoiceNumber>`. Missing ledger needed by an invoice (e.g. IGST bill, no `igstLedger`; CREDIT with no party and no `genericCreditLedger`) → throw `TallyProfileMissingLedgerError` with `{ invoiceNumber, ledgerRole }`. Without `profile`: output byte-identical to today.

- [ ] **Step 1: Failing tests:** with profile, a 5% intrastate cash invoice → XML contains `VCHTYPE="Sales Gst All"`, `<LEDGERNAME>Sales GST</LEDGERNAME>`, `<LEDGERNAME>CGST</LEDGERNAME>`, no `<VOUCHERNUMBER>`, `<NARRATION>Kiran 26-27/C-0001`, `validateTallyVoucherBalance` ok; CREDIT invoice with a non-Tally party → party ledger `DEBTORS`; interstate invoice, profile without IGST → throws `TallyProfileMissingLedgerError` (`ledgerRole:'igstLedger'`); existing snapshot tests (no profile) unchanged.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; API passes `profile: shop.tallyProfile`; the preflight route reports the error as `{ready:false}` with the ledger role. **Step 4:** PASS in tally-xml and api. **Step 5:** Commit `feat(tally-xml): export vouchers with the shop's own Tally names`.

### Task 9: Mobile client and batch logic

**Files:**
- Modify: `apps/mobile/src/services/api.ts` (`parseImage` ~679, `parseVoice` ~644, `MobileDraft` type)
- Create: `apps/mobile/src/store/kachaBatch.ts`
- Modify: `apps/mobile/src/store/useKiranStore.ts` (batch state + capture queue persisted like `failedAiInputs`)
- Test: `apps/mobile/tests/kachaBatch.test.ts`

**Interfaces:**
- Consumes: Task 6 route params; Task 7 `ConfirmDraftResult` (invoice optional).
- Produces:
  ```ts
  parseImage(shopId, payload, opts?: { batchId?: string; capturedAt?: string })
  parseVoice(shopId, payload, opts?: { batchId?: string; capturedAt?: string; asDraft?: boolean })
  export interface BatchRow { draftId: string; date: string; customer: string; totalPaise: number;
    status: 'READY' | 'CHECK' | 'DONE'; checks: number; source: 'PHOTO'|'VOICE'; tallyNumber?: string }
  export function summarizeBatch(drafts: MobileDraft[], invoices: FinalizedInvoice[]): BatchRow[]; // newest first
  export function readyToApprove(rows: BatchRow[]): string[];   // draftIds with status READY only
  export interface PendingCapture { id: string; batchId: string; kind: 'PHOTO'|'VOICE'; uri: string;
    capturedAt: string; tries: number }
  export function nextCaptureToSend(queue: PendingCapture[]): PendingCapture | undefined; // tries < 3, oldest first
  ```
  `checks` counts the mobile mirror of `draftVerificationChecks` in `billingLogic.ts`; `totalPaise` excludes kacha lines; `tallyNumber` from the linked invoice.

- [ ] **Step 1: Failing tests:** a draft with one `needsCheck` line → `CHECK, checks:1`; a clean draft → `READY`; a finalized draft whose invoice has `tallyVoucherNumber:'921'` → `DONE, tallyNumber:'921'`; `readyToApprove` returns only READY ids; queue skips items with `tries >= 3`.
- [ ] **Step 2:** `npm test --workspace=@kirana/mobile` → FAIL. **Step 3:** Implement. **Step 4:** PASS + tsc. **Step 5:** Commit `feat(mobile): batch client and logic for kacha to pakka`.

### Task 10: Kacha → Pakka screen

**Files:**
- Create: `apps/mobile/src/screens/KachaBatchScreen.tsx`
- Modify: `apps/mobile/src/screens/MoreScreen.tsx` (entry row), `apps/mobile/App.tsx` if navigation needs it
- Modify: `apps/mobile/src/i18n/translations.ts` (en + hi)
- Reuse: `apps/mobile/src/components/bill/BillItemEditor.tsx`, `PaymentSheet.tsx`, existing camera/photo picker and recorder used by the Bill tab
- Test: `apps/mobile/tests/translations.test.ts` (keys exist in both), extend `kachaBatch.test.ts` for approve-all

**Interfaces:**
- Consumes: Task 9 everything; existing `confirmDraft`, `updateDraft`, `deleteDraft`.
- Produces (UI, clean-ledger style, spec 6.2/6.4):
  - Header "Kacha → Pakka"; practice banner when `shop.tallySendEnabled !== true` ("Practice: bills are not sent to Tally").
  - 📷 Photo (camera stays open: each shot queued with a new `PendingCapture`, same `batchId` for this sitting) and 🎤 Bolo (one recording → `parseVoice(..., {asDraft:true})`).
  - List of `BatchRow`: date · customer · ₹total · ✓ Ready / ⚠ N to check / Tally #921; queued captures show "Reading…".
  - Detail: photo (pinch zoom) or "Heard" text; lines via `BillItemEditor`; "Not in Tally" section listing kacha lines with "Include in bill" (sets `onPakkaBill:true` via `updateDraft`) and a row action to move a pakka line down (`onPakkaBill:false`); customer; Cash/Udhaar one-tap; date field. Approve disabled while checks > 0. Delete = discard.
  - "Approve all ready (N)" confirms only `readyToApprove(rows)`.
- New string keys (both languages): `kachaBatch.title`, `.practiceBanner`, `.photo`, `.speak`, `.reading`, `.ready`, `.toCheck`, `.tallyNumber`, `.notInTally`, `.includeInBill`, `.keepOutOfTally`, `.approve`, `.approveAll`, `.discard`, `.cash`, `.udhaar`, `.billDate`.

- [ ] **Step 1: Failing tests:** translations test lists the new keys in `en` and `hi`; batch test: approve-all over rows [READY, CHECK, READY] calls confirm for exactly the two READY ids.
- [ ] **Step 2:** FAIL. **Step 3:** Build the screen. **Step 4:** PASS + tsc; launch in the iOS Simulator and confirm the screen opens from More (note in the report if not possible). **Step 5:** Commit `feat(mobile): Kacha to Pakka batch screen`.

### Task 11: Accuracy score against real Tally bills

**Files:**
- Create: `apps/api/scripts/kacha-score.ts`; root script `"kacha:score": "npx tsx apps/api/scripts/kacha-score.ts"`
- Create: `apps/api/src/services/kachaScore.ts`
- Test: `apps/api/tests/kacha-score.test.ts`

**Interfaces:**
- Consumes: Task 2 `parseTallyTransactionsXml`; finalized practice invoices (`HELD_PRACTICE`) from the repo.
- Produces:
  ```ts
  export interface KachaScoreRow { invoiceId: string; tallyVoucherNumber?: string;
    matched: boolean; lineAccuracy: number /*0..1*/; totalDiffPaise: number; diffs: string[] }
  export function scoreAgainstTally(invoices: FinalizedInvoice[], vouchers: ParsedTallyVoucher[]): KachaScoreRow[];
  ```
  Match: same date, same party ledger (Kiran party `tallyName`, or Cash/DEBTORS), grand total within ₹1; best unused match first. A line is correct when item `tallyName`, qty and line amount (±₹0.50) agree. CLI: `npm run kacha:score -- --shop <id> <Transactions.xml>` prints rows + overall line accuracy and exact-bill rate.

- [ ] **Step 1: Failing tests:** one invoice identical to a voucher → `matched, lineAccuracy 1, totalDiffPaise 0`; one with a wrong qty on 1 of 2 lines → `lineAccuracy 0.5`, a diff naming the item; one with no voucher that day → `matched:false`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat(api): score practice bills against real Tally bills`.

### Task 12: Docs and full verification

**Files:**
- Modify: `AGENTS.md` §6 (new item: kacha → pakka batch, practice mode, import script, gaps; update item 21 "server draft confirm does not split kacha lines" as fixed), §3 commands (`tally:import-history`, `kacha:score`)
- Modify: `docs/USER_TESTING.md` (batch flow steps), `docs/PILOT_PLAN.md` (step 7 now "Tally history import")
- Modify: spec §6.1 note: HSN *is* available on lines (`GSTHSNNAME`)

- [ ] **Step 1:** Write the doc changes, including how to switch practice off: `PATCH /api/shops/:shopId {tallySendEnabled:true}` (add the field to the shop PATCH schema in `apps/api/src/routes/core.ts` with a test in `core.test.ts` if not already accepted).
- [ ] **Step 2:** In the main checkout after all merges: `npm run typecheck && npm test` → all pass; report counts.
- [ ] **Step 3:** Run the real import locally against a PGlite copy: `DATABASE_URL=file:../../data/kiran-db npm run tally:import-history -- --shop <pilot shop id> data/tally/Master.xml data/tally/Transactions.xml`; record counts (expect ~690 debtors, 117 creditors, ~163 items, ~930 sales observations) in the handover — never paste customer names.
- [ ] **Step 4:** Commit `docs: kacha to pakka batch flow`.
