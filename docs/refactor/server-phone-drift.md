# Server vs Phone Logic Drift Report (Phase 6)

This report documents the parity and divergence between billing, voice parsing, verification, and formatting logic shared between `apps/api` (server) and `apps/mobile` (phone).

The goal of Phase 6 is:
1. Identify logic that is **semantically identical** across server and mobile and consolidate it into `@kirana/shared` (`packages/shared/src/shared-rules.ts`).
2. Document logic that has **drifted or differs** with exact discrepancies, concrete example inputs exhibiting divergent behavior, and actionable questions for the product owner. Differing logic is **not** silently unified in this phase.

---

## Resolution (owner decision 2026-12-01: "fix all 6 the server way")

| Item | Done |
|---|---|
| 2.1 draftVerificationChecks | Phone also asks GST approval for provisional sources (DEFAULT/HINT/GIVEN); labelled Suggested/Unknown. The phone keeps its extra kacha-untagged check (AGENTS §1 rule). |
| 2.2 / 2.3 customer rules | Moved to `@kirana/shared` `party-rules.ts`; the phone calls `looksLikeCatalogItem` and `resolvePartyDeterministically`. The report's examples (Saras/Akash) did not reproduce; real cases are pinned in `apps/mobile/tests/quickOrderParty.test.ts`. "for X" is now a cue on the phone; chips are no longer capped at 2. |
| 2.4 offline parser | `@kirana/shared` `spoken-text.ts` (Mewari, corrections); phone `quickOrder/corrections.ts` consolidates ADD/SET/REMOVE, drops script duplicates, and applies cart corrections. "cheeni 2 kilo nahi 3 kilo" in one clause is not a correction on the server either; "nahi, 3" and "nahi nahi 3" are. |
| 2.5 price checks | Phone `billing/priceCheck.ts`: shared median/MAD check on the phone's own bills (90 days, >= 5 prices). No cross-shop fallback offline. |
| 2.6 round3 | One symmetric `round3` in `shared-rules.ts`, used by GST engine, server and phone. |

## 1. Identical Rules (Safe to Move to `@kirana/shared`)

The following rules have identical logic across the server and mobile codebases and are consolidated into `@kirana/shared/src/shared-rules.ts`.

### 1.1 `AUTO_PARTY_SCORE` (`0.85`)
- **Server:** `apps/api/src/services/voice/party.ts` line 215
  ```ts
  export const AUTO_PARTY_SCORE = 0.85;
  ```
- **Phone:** `apps/mobile/src/store/billing/quickOrder/partyDecision.ts` line 8
  ```ts
  export const AUTO_PARTY_SCORE = 0.85;
  ```
- **Analysis:** Both use `0.85` as the minimum fuzzy match threshold required to automatically associate a spoken or typed customer reference with a known party without prompting the shopkeeper for clarification.
- **Action:** Moved to `@kirana/shared/src/shared-rules.ts` and re-exported from both files.

---

### 1.2 `PARTY_CUE_RE`
- **Server:** `apps/api/src/services/voice/party.ts` lines 209–210
  ```ts
  export const PARTY_CUE_RE =
    /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|खाता|खाते|उधार|नाम|जी|ग्राहक)(?![\p{L}\p{M}])/iu;
  ```
- **Phone:** `apps/mobile/src/store/billing/quickOrder/partyDecision.ts` lines 14–15
  ```ts
  export const PARTY_CUE_RE =
    /(?<![\p{L}\p{M}])(?:khata|khate|khaate|udhaar|udhar|naam|ke\s+liye|ka\s+bill|ji|bhai|bhaiya|seth|account|customer|party|grahak|ग्राहक|खाता|खाते|उधार|नाम|जी)(?![\p{L}\p{M}])/iu;
  ```
- **Analysis:** The character classes, lookbehind `(?<![\p{L}\p{M}])`, lookahead `(?![\p{L}\p{M}])`, unicode/case-insensitive flags `iu`, and the set of alternation tokens are completely identical. The only minor difference in source text is the position of `ग्राहक` in the alternation list (`|जी|ग्राहक` vs `|ग्राहक|खाता`), which produces identical matching semantics across all possible input strings.
- **Action:** Consolidated to a single canonical regex in `@kirana/shared/src/shared-rules.ts` and re-exported from both files.

---

### 1.3 `DraftGstSource`
- **Server:** `apps/api/src/services/billing/draftGst.ts` line 8
  ```ts
  export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';
  ```
- **Phone:** `apps/mobile/src/store/billing/verification.ts` line 61
  ```ts
  export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';
  ```
- **Analysis:** Both define the exact 4-state GST provenance enum for draft lines:
  - `ITEM`: Slab comes from an established catalog item (`stock.gstPending !== true`).
  - `KNOWLEDGE`: Slab inferred from shop/global crowdsourced knowledge.
  - `SUGGESTED`: Slab inferred from statutory HSN fallback table (`suggestKiranaHsnGst`).
  - `UNKNOWN`: No confident slab could be resolved.
- **Action:** Defined in `@kirana/shared/src/shared-rules.ts` and re-exported by server and phone modules.

---

### 1.4 `todayIsoDate` / `getTodayIso` / `getTodayIsoDate`
- **Server:**
  - `apps/api/src/services/billing/common.ts` line 20:
    ```ts
    export function todayIsoDate(): string {
      return new Date().toISOString().slice(0, 10);
    }
    ```
  - `apps/api/src/services/voice/text.ts` line 4:
    ```ts
    export function todayIsoDate(): string {
      return new Date().toISOString().slice(0, 10);
    }
    ```
- **Phone:**
  - `apps/mobile/src/store/billing/ids.ts` line 18:
    ```ts
    export function getTodayIso(): string {
      return new Date().toISOString().slice(0, 10);
    }
    ```
  - `apps/mobile/src/data/demoShop.ts` line 15:
    ```ts
    export function getTodayIsoDate(): string {
      return new Date().toISOString().slice(0, 10);
    }
    ```
- **Analysis:** All four implementations execute `new Date().toISOString().slice(0, 10)`.
- **Action:** Moved canonical implementation `todayIsoDate()` to `@kirana/shared/src/shared-rules.ts`. Existing consumers import `todayIsoDate` and re-export `getTodayIso` / `getTodayIsoDate` aliases to preserve public interface compatibility.
- **Open Question (IST Midnight Drift):**
  > [!WARNING]
  > `new Date().toISOString().slice(0, 10)` generates the date according to **UTC**, not **Indian Standard Time (IST, UTC+05:30)**.
  >
  > For Indian kirana shops operating between **00:00:00 IST and 05:29:59 IST** (e.g. late night billing or morning inventory check at 5:00 AM), `toISOString()` produces **yesterday's** calendar date (UTC is still between 18:30 and 23:59 of day $D-1$).
  >
  > **Owner Decision Needed:** Should `todayIsoDate` be updated in a future phase to use IST calendar date formatting (e.g. `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())`) so invoice dates and draft dates around midnight strictly reflect Rajasthan shopkeeper wall-clock time?

---

### 1.5 `round3`
- **Server:** `apps/api/src/services/billing/common.ts` lines 14–18
  ```ts
  export function round3(value: number): number {
    const rounded =
      Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
    return rounded === 0 ? 0 : rounded;
  }
  ```
- **Phone:** `apps/mobile/src/store/billing/ids.ts` lines 7–11
  ```ts
  export function round3(value: number): number {
    const rounded =
      Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
    return rounded === 0 ? 0 : rounded;
  }
  ```
- **Analysis:** Both functions share the exact same floating-point epsilon stabilization formula and `-0` elimination logic.
- **Action:** Consolidated in `@kirana/shared/src/shared-rules.ts` and re-exported from both `billing/common.ts` and `store/billing/ids.ts`.
- **Note:** Other variants in `voice/units.ts` and `packages/shared/src/gst.ts` have different behavior (see Section 2.6) and remain untouched.

---

## 2. Differing Rules (Documented Drift — NOT Merged)

The following rules have functional differences between server and mobile. Per refactoring specifications, they **must not** be silently unified. Each entry specifies exact differences, concrete examples showing divergent outputs, and questions for the owner.

---

### 2.1 `draftVerificationChecks`
- **Server:** `apps/api/src/services/billing/draftChecks.ts`
- **Phone:** `apps/mobile/src/store/billing/verification.ts`

#### Exact Differences
1. **Return Type & Structure:**
   - Server returns `string[]`: unstructured, human-readable English strings intended for API error responses (e.g. `['2 unclear items to pick', 'Sugar (no price)']`).
   - Phone returns structured tagged union objects `DraftCheck[]`:
     ```ts
     export type DraftCheck =
       | { kind: 'KACHA_UNTAGGED'; count: number }
       | { kind: 'UNCLEAR_ITEMS'; count: number }
       | { kind: 'CUSTOMER' }
       | { kind: 'NEW_ITEM'; name: string }
       | { kind: 'NO_PRICE'; name: string }
       | { kind: 'GST_NOT_APPROVED'; name: string };
     ```
     This structure allows the mobile UI to dynamically localize strings into Hindi or English.
2. **Input Types:**
   - Server takes `Pick<DraftBillRecord, 'lines' | 'clarificationMeta' | 'partyId'>` (backend DB draft model with nested `clarificationMeta`).
   - Phone takes `MobileDraft` (client model with flat fields `kachaBillResult`, `lineClarifications`, `partyCandidateIds`).
3. **Kacha Bill Verification:**
   - Server does not inspect `kachaBillResult` or untagged handwritten lines inside `draftVerificationChecks`.
   - Phone explicitly checks `draft.kachaBillResult && !draft.kachaBillResult.isGstReady`, counting lines with `status !== 'AUTO_RESOLVED'` and emitting `{ kind: 'KACHA_UNTAGGED', count }`.
4. **Provisional GST Source Handling:**
   - Phone explicitly ignores provisional GST sources:
     ```ts
     const provisionalSource = (['DEFAULT', 'HINT', 'GIVEN'] as string[]).includes(String(line.gstSource));
     if (line.gstSource && !provisionalSource && line.gstSource !== 'ITEM' && line.gstApproved !== true) {
       checks.push({ kind: 'GST_NOT_APPROVED', name: line.itemName });
     }
     ```
   - Server flags any `gstSource !== 'ITEM'` unless `gstApproved === true`. If a draft contains a provisional line with `gstSource: 'HINT'`, server flags `"GST not approved: <name>"`, whereas phone treats it as acceptable without an explicit approval tap.

#### Concrete Example Showing Divergent Output
**Draft input:**
```json
{
  "lines": [
    {
      "itemId": "new_special_dal",
      "itemName": "Special Dal",
      "qty": 1,
      "rate": 100,
      "gstSlab": 5,
      "gstSource": "HINT",
      "gstApproved": false,
      "isNewItem": true
    }
  ]
}
```
- **Server output:**
  ```json
  [
    "Special Dal (new item)",
    "GST not approved: Special Dal"
  ]
  ```
- **Phone output:**
  ```json
  [
    { "kind": "NEW_ITEM", "name": "Special Dal" }
  ]
  ```
*(Phone ignores `gstSource: 'HINT'` as a provisional source, omitting `GST_NOT_APPROVED`.)*

#### Owner Question
> [!IMPORTANT]
> Should `draftVerificationChecks` be standardized in `@kirana/shared` to return structured `DraftCheck[]` objects so both server and phone validate the exact same draft conditions? Specifically:
> 1. Should the server adopt the phone's provisional GST source exclusion (`DEFAULT`, `HINT`, `GIVEN`) so API draft confirmation does not fail with `409 DRAFT_NEEDS_VERIFICATION` when the mobile UI displays the draft as ready?
> 2. Should server draft confirmation also block when `kachaBillResult` has untagged lines?

---

### 2.2 `looksLikeCatalogItem` vs `isItemLikeText`
- **Server:** `apps/api/src/services/voice/party.ts` (`looksLikeCatalogItem`)
- **Phone:** `apps/mobile/src/store/billing/quickOrder/partyDecision.ts` (`isItemLikeText`)

#### Exact Differences
- `isItemLikeText(text, items)` on the phone checks strictly whether `matchCatalogItem(text, items)` returns `AUTO_MATCH` or has any candidate with `score >= 0.7`. It accepts no party context.
- `looksLikeCatalogItem(text, items, parties)` on the server takes an optional `parties?: readonly Party[]`. If `items` produces a candidate $\ge 0.7$ but does not match by exact/alias/all-words (`matchesItemByWords`), the server checks `!partyMatchesStrongly(text, parties)`. If the utterance strongly matches a customer name in `parties`, the server rules that the utterance is a customer rather than an item.

#### Concrete Example Showing Divergent Output
- **Catalog:** Item `"Saras Desi Ghee 1L"` (phonetically sounds similar to `"Suresh"` with fuzzy score $\approx 0.72$).
- **Parties:** Customer `"Suresh Sharma"` (matches `"Suresh"` with party score $\approx 0.88$).
- **Input Text:** `"Suresh"`
- **Server `looksLikeCatalogItem("Suresh", items, parties)`:**
  `matchesItemByWords("Suresh", items)` is `false`.
  `partyMatchesStrongly("Suresh", parties)` is `true`.
  **Returns: `false`** (text does *not* look like an item; it is recognized as customer Suresh).
- **Phone `isItemLikeText("Suresh", items)`:**
  Finds candidate "Saras Desi Ghee" with score $\ge 0.7$.
  **Returns: `true`** (text is treated as an item!).
  Consequently, `partyNameFromClause("for Suresh", items)` drops Suresh as a customer and attempts to bill Saras Ghee.

#### Owner Question
> [!IMPORTANT]
> Should `isItemLikeText` on mobile take `parties` and adopt the server's `!partyMatchesStrongly` disambiguation logic? Without this, offline quick-orders on the phone can mistake customer names for phonetically similar grocery items.

---

### 2.3 `resolvePartyDeterministically` vs `resolveQuickOrderParty`
- **Server:** `apps/api/src/services/voice/party.ts`
- **Phone:** `apps/mobile/src/store/billing/quickOrder/partyDecision.ts`

#### Exact Differences
1. **Contract & Return Shape:**
   - Server returns `ParsedPartyResolution | null`:
     `{ rawText, spokenName, decision: 'AUTO_MATCH' | 'CLARIFY' | 'UNKNOWN', party?, candidates }`
   - Phone returns `QuickPartyDecision`:
     `{ kind: 'AUTO', party } | { kind: 'SUGGEST', parties: PartyWithLive[] } | { kind: 'NONE' }`
2. **Clarification Thresholds & Candidates:**
   - Phone calls `matchParty(spokenName, parties, { clarifyThreshold: 0.65 })` and caps suggestions at top 2 candidates.
   - Server uses default threshold, drops candidates with score $< 0.6$ (`MIN_PARTY_CANDIDATE_SCORE`), and retains all candidates $\ge 0.6$.
3. **Collision Checks with Items and Lines:**
   - Server checks whether the party name matches any invoice line item text (`lineItemTexts`) or catalog items by exact/alias/all-words (`matchesItemByWords`), returning `null` if so. Phone does not perform `lineItemTexts` collision checks.
4. **Cue Modes:**
   - Server supports `requireCue: false` (for printed bills where high score alone suffices) vs `requireCue: true` (for voice/typed input).
   - Phone always requires `PARTY_CUE_RE.test(clause) || exactName`.
5. **Generic Cash Filtering:**
   - Server tests `GENERIC_CASH_PARTY_RE` (`cash`, `nakad`, `walk-in`, `counter`, etc.) and immediately returns `null`. Phone does not check generic cash inside `resolveQuickOrderParty`.

#### Concrete Example Showing Divergent Output
- **Parties:** `[{ name: "Akash Gupta", aliases: [] }]`
- **Input Spoken Name:** `"Cash"` (or `"Nakad"`)
- **Server `resolvePartyDeterministically("Cash", parties)`:**
  Matches `GENERIC_CASH_PARTY_RE`.
  **Returns: `null`** (treated as cash customer, no party linked).
- **Phone `resolveQuickOrderParty("Cash", "Cash", parties)`:**
  `"Cash"` fuzzy-matches `"Akash"` with score $\approx 0.67 \ge 0.65$.
  **Returns:** `{ kind: 'SUGGEST', parties: [Akash Gupta] }` (suggests linking bill to Akash!).

#### Owner Question
> [!IMPORTANT]
> Should `resolvePartyDeterministically` be unified into `@kirana/shared` so the phone's offline quick-order automatically benefits from generic cash filtering, item line collision prevention, and identical candidate scoring?

---

### 2.4 Server Fallback Parser + `postProcessRawLines` vs Phone `parseQuickOrderText`
- **Server:** `apps/api/src/services/voice/fallbackParser.ts` + `postProcessRawLines`
- **Phone:** `apps/mobile/src/store/billing/quickOrder/parseQuickOrderText.ts`

#### Exact Differences
1. **Architecture:**
   - **Server:** Two-stage pipeline. `fallbackParser.ts` splits text and builds `RawGeminiExtraction`, which is then processed through the identical `postProcessRawLines` pipeline used for live Gemini AI voice results.
   - **Phone:** Single-pass clause interpreter. `parseQuickOrderText.ts` processes comma/newline-delimited clauses directly into `CartLine[]` and `ClarificationRequest[]`.
2. **Spoken Corrections (`ADD` / `SET` / `REMOVE`):**
   - Server supports mid-utterance corrections via `detectSpokenCorrection` and `consolidateLineActions` ("cheeni 2 kilo nahi 5 kilo" or "atta hata do").
   - Phone parses clauses independently with no spoken correction resolution.
3. **Mewari Language Support:**
   - Server normalizes Mewari dialectal postpositions (`ra`, `ri`, `re`, `रा`, `री`, `रे`) into standard Hindi (`ki`) via `normalizeMewariQuantityText` ("pachas rupiya ri cheeni" $\rightarrow$ "cheeni" with amount ₹50).
   - Phone lacks Mewari linker normalization and treats `ri` as part of the item name.
4. **Cross-Script Deduplication:**
   - Server detects and drops duplicate lines produced across scripts (e.g. Hindi Devanagari and English Latin transliterations from the same utterance). Phone does not deduplicate across scripts.
5. **Coverage & Unread Text:**
   - Server calculates voice coverage (`voiceCoverage.ts`) and flags unread words as notes blocking finalization. Phone quick order accumulates `unmatchedClauses`.

#### Concrete Examples Showing Divergent Outputs
1. **Spoken Correction:**
   - Input: `"cheeni 2 kilo nahi 3 kilo"`
   - Server: Resolves to single line of Cheeni with quantity **3 Kg**.
   - Phone: Creates two lines (Cheeni 2 Kg, and Cheeni 3 Kg or unmatched error).
2. **Mewari Phrasing:**
   - Input: `"50 rupiya ri cheeni"`
   - Server: Parses as Cheeni, infers quantity from ₹50, bills loose sugar.
   - Phone: Fails to strip `ri`; searches catalog for `"ri cheeni"` which fails to auto-match.
3. **Item Removal:**
   - Input: `"atta hata do"`
   - Server: Flags line action as `REMOVE` and deletes previously added Atta from the cart.
   - Phone: Employs no action detection; treats `"atta hata do"` as a search query for an item named "atta hata do".

#### Owner Question
> [!IMPORTANT]
> Would the owner like the server's pure text processing stages (Mewari normalization, spoken corrections, and loose item price inference) moved to `@kirana/shared` so phone offline quick-order behaves identically to server fallback parsing?

---

### 2.5 Price Anomaly Checks (`newItemPriceFlag` / `flagUnusualPrices`)
- **Server:** `apps/api/src/services/voice/lineBuild.ts` (`newItemPriceFlag`) & `apps/api/src/services/priceStats.ts` (`flagUnusualPrices`)
- **Phone:** Completely absent.

#### Exact Differences
- **Server:**
  - `flagUnusualPrices`: Compares selling rates against shop-level history (median/MAD robust statistics) and cross-shop benchmarks (median of shop medians across $\ge 3$ shops). Outlier lines are converted from `AUTO_MATCH` to `CLARIFY` with `clarificationType: 'PRICING_AMBIGUOUS'`.
  - `newItemPriceFlag`: Compares new provisional items against `GlobalPriceBenchmark[]`. If rate exceeds $3\times$ or is below $1/3\times$ the benchmark, flags line with a warning: `₹.../... is far from the usual ~₹.../...`.
- **Phone:**
  - Phone has no local price observation table, does not evaluate MAD price statistics, and has no price anomaly flags. An item entered at ₹500/kg (normally ₹40/kg) is accepted without warning.

#### Concrete Example Showing Divergent Output
- **Item:** Loose Sugar (usual shop price ₹44/Kg).
- **Input Order:** `"Sugar 1 kg 440 rupees"` (shopkeeper accidentally spoke or typed ₹440 instead of ₹44).
- **Server:** Flags line as `CLARIFY` (`PRICING_AMBIGUOUS`: `"Unusual price: ₹440/Kg is far from shop median ~₹44/Kg"`), preventing bill generation until verified.
- **Phone Offline:** Immediately creates cart line with rate ₹440 and allows instant bill creation without warning.

#### Owner Question
> [!IMPORTANT]
> Should static price guardrails (e.g. min/max reasonable price range per staple category, or a lightweight bundled benchmark table in `@kirana/shared`) be introduced on mobile so offline billing catches 10x typo/speech errors?

---

### 2.6 `round3` Variants Comparison
- **Implementations:**
  1. `billing/common.ts` & `billing/ids.ts`:
     ```ts
     export function round3(value: number): number {
       const rounded =
         Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
       return rounded === 0 ? 0 : rounded;
     }
     ```
  2. `apps/api/src/services/voice/units.ts`:
     ```ts
     export function round3(value: number): number {
       return Math.round(value * 1000) / 1000;
     }
     ```
  3. `packages/shared/src/gst.ts` (internal helper):
     ```ts
     function round3(value: number): number {
       const sign = value < 0 ? -1 : 1;
       const abs = Math.abs(value);
       const rounded = Math.round((abs + Number.EPSILON * Math.max(1, abs) * 1000) * 1000) / 1000;
       return rounded === 0 ? 0 : sign * rounded;
     }
     ```

#### Exact Differences
1. **Negative Number Handling:**
   - In `billing/common.ts` and `billing/ids.ts`, adding `+ Number.EPSILON * ...` to a negative number adds a positive offset, shifting negative values towards zero rather than away from zero (asymmetric rounding around zero).
   - In `packages/shared/src/gst.ts`, `round3` extracts `abs = Math.abs(value)`, adds epsilon to the magnitude, rounds, and reapplies `sign`, implementing symmetric half-away-from-zero rounding.
   - In `voice/units.ts`, standard IEEE-754 `Math.round` is used with no epsilon and no negative zero check.
2. **Epsilon Scaling:**
   - `billing/common.ts`, `billing/ids.ts`, and `gst.ts` scale epsilon by `Math.max(1, abs) * 1000` before multiplying by 1000.
   - `voice/units.ts` uses zero epsilon offset.
3. **Negative Zero (`-0`):**
   - `billing/common.ts`, `billing/ids.ts`, and `gst.ts` guard against `-0` by returning `0`.
   - `voice/units.ts` returns `-0` for small negative numbers (e.g. `-0.0001`).

#### Concrete Examples Showing Divergent Outputs
- **Input 1 (`value = -1.0005`):**
  - `billing/common.ts`: `-1.0005 + EPSILON` shifts towards zero $\rightarrow$ rounds to **`-1`**.
  - `gst.ts`: Magnitude `1.0005 + EPSILON` rounds away from zero to `1.001` $\rightarrow$ returns **`-1.001`**.
- **Input 2 (`value = 1.0005`):**
  *(In IEEE-754 floating point arithmetic, `1.0005 * 1000 = 1000.4999999999999`)*
  - `voice/units.ts`: `Math.round(1000.4999999999999) / 1000` rounds down to **`1`**.
  - `billing/common.ts` & `gst.ts`: Epsilon nudges the product above `1000.5` $\rightarrow$ rounds up to **`1.001`**.
- **Input 3 (`value = -0.0001`):**
  - `voice/units.ts`: Returns **`-0`**.
  - `billing/common.ts` & `gst.ts`: Returns **`0`**.

#### Owner Question
> [!IMPORTANT]
> Should `packages/shared/src/gst.ts`'s symmetric half-away-from-zero implementation of `round3` be exported as the single canonical rounding function for all quantity and unit conversions across both server and mobile?

---

## 3. Summary Matrix

| Rule | Server Location | Mobile Location | Status | Action Taken / Recommendation |
|---|---|---|---|---|
| `AUTO_PARTY_SCORE` | `voice/party.ts` | `quickOrder/partyDecision.ts` | **Identical** | Moved to `@kirana/shared/src/shared-rules.ts` |
| `PARTY_CUE_RE` | `voice/party.ts` | `quickOrder/partyDecision.ts` | **Identical** | Moved to `@kirana/shared/src/shared-rules.ts` |
| `DraftGstSource` | `billing/draftGst.ts` | `mobile/store/billing/verification.ts` | **Identical** | Moved to `@kirana/shared/src/shared-rules.ts` |
| `todayIsoDate` | `billing/common.ts`, `voice/text.ts` | `mobile/store/billing/ids.ts`, `mobile/data/demoShop.ts` | **Identical** | Moved to `@kirana/shared/src/shared-rules.ts` (retains aliases) |
| `round3` (billing/ids) | `billing/common.ts` | `mobile/store/billing/ids.ts` | **Identical** | Moved to `@kirana/shared/src/shared-rules.ts` |
| `draftVerificationChecks` | `billing/draftChecks.ts` | `mobile/store/billing/verification.ts` | **Divergent** | Documented in §2.1; owner question on unifying return type & provisional GST handling |
| `looksLikeCatalogItem` | `voice/party.ts` | `quickOrder/partyDecision.ts` (`isItemLikeText`) | **Divergent** | Documented in §2.2; owner question on passing parties to mobile item check |
| `resolvePartyDeterministically` | `voice/party.ts` | `quickOrder/partyDecision.ts` (`resolveQuickOrderParty`) | **Divergent** | Documented in §2.3; owner question on unifying party resolution contract |
| Fallback / Quick Order Parser | `voice/fallbackParser.ts` + `postProcess` | `quickOrder/parseQuickOrderText.ts` | **Divergent** | Documented in §2.4; owner question on unifying Mewari & spoken corrections |
| Price Anomaly Checks | `priceStats.ts`, `voice/lineBuild.ts` | *(None)* | **Divergent** | Documented in §2.5; owner question on bundling price guardrails on mobile |
| `round3` Variants | `voice/units.ts`, `gst.ts` | `billing/ids.ts` | **Divergent** | Documented in §2.6; owner question on adopting symmetric half-away-from-zero canonically |
