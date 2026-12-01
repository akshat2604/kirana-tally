import { AppError, type DraftBillRecord, type DraftClarificationMeta } from '../../types.js';
import { type AiLineSnapshot, type KachaBillResult, type PaymentMode, todayIsoDate } from '@kirana/shared';
import { type BillingDeps, ensureShop } from './common.js';
import { DRAFT_REF_COUNTER_SERIES, DRAFT_REF_COUNTER_YEAR } from './draftRefs.js';
import { type DraftStoredLine } from './draftGst.js';
import { returnKachaStock } from './drafts.js';

export const MERGE_MIN_DRAFTS = 2;
export const MERGE_MAX_DRAFTS = 10;
/** Phone-generated id for the merged draft; the server stores it as given, so a retry finds it again. */
export const MERGE_DRAFT_ID_RE = /^merge_[A-Za-z0-9-]{1,60}_[A-Za-z0-9-]{1,60}$/;

export interface MergeDraftsInput {
  mergedDraftId: string;
  draftIds: string[];
}

export type MergeRefusalReason =
  | 'TOO_FEW'
  | 'TOO_MANY'
  | 'DUPLICATE'
  | 'MISSING'
  | 'BILLED'
  | 'CANCELLED'
  | 'NOT_SALES'
  | 'CHANNEL_MISMATCH'
  | 'NO_LINES'
  | 'NO_CUSTOMER'
  | 'CUSTOMER_MISMATCH';

function refuse(reason: MergeRefusalReason, message: string, details: Record<string, unknown> = {}): never {
  throw new AppError(409, 'DRAFT_MERGE_REFUSED', message, { reason, ...details });
}

/** Who the bill is for: a named party, or an explicit walk-in. Null when nobody has been chosen. */
function customerKey(draft: DraftBillRecord): string | null {
  if (draft.partyId) return `party:${draft.partyId}`;
  if (draft.walkIn) return 'walk-in';
  return null;
}

/** Shared mode when all agree; otherwise Udhaar if any original is Udhaar; otherwise the oldest's mode. */
function mergedPaymentMode(originals: readonly DraftBillRecord[]): PaymentMode {
  const modes = new Set(originals.map((d) => d.paymentMode));
  if (modes.size === 1) return originals[0]!.paymentMode;
  if (modes.has('CREDIT')) return 'CREDIT';
  return originals[0]!.paymentMode;
}

function mergedClarifications(
  originals: readonly DraftBillRecord[],
  offsets: readonly number[],
): DraftClarificationMeta | undefined {
  const lineClarifications = originals.flatMap((d, i) =>
    (d.clarificationMeta?.lineClarifications ?? []).map((c) => ({ ...c, lineIndex: c.lineIndex + offsets[i]! })),
  );
  const partyCandidateIds = [
    ...new Set(originals.flatMap((d) => d.clarificationMeta?.partyCandidateIds ?? [])),
  ];
  const rawPartyText = originals.map((d) => d.clarificationMeta?.rawPartyText).find(Boolean);
  const meta: DraftClarificationMeta = {
    ...(rawPartyText ? { rawPartyText } : {}),
    ...(partyCandidateIds.length > 0 ? { partyCandidateIds } : {}),
    ...(lineClarifications.length > 0 ? { lineClarifications } : {}),
  };
  return Object.keys(meta).length > 0 ? meta : undefined;
}

/** Slip readings of every original, renumbered, so unpriced slip amounts still block the bill. */
function mergedKachaResult(originals: readonly DraftBillRecord[]): KachaBillResult | undefined {
  const results = originals.map((d) => d.kachaBillResult).filter((r): r is KachaBillResult => Boolean(r));
  if (results.length === 0) return undefined;
  const lines = results.flatMap((r) => r.lines).map((l, i) => ({ ...l, lineIndex: i }));
  const sum = (key: 'resolvedCount' | 'needsClarificationCount' | 'priceOnlyCount' | 'unknownItemCount') =>
    results.reduce((n, r) => n + r[key], 0);
  return {
    instantGrandTotal: Math.round(results.reduce((n, r) => n + r.instantGrandTotal * 100, 0)) / 100,
    lineCount: lines.length,
    resolvedCount: sum('resolvedCount'),
    needsClarificationCount: sum('needsClarificationCount'),
    priceOnlyCount: sum('priceOnlyCount'),
    unknownItemCount: sum('unknownItemCount'),
    isGstReady: results.every((r) => r.isGstReady),
    lines,
  };
}

function joinNonEmpty(values: readonly (string | undefined)[]): string | undefined {
  const parts = values.filter((v): v is string => Boolean(v && v.trim()));
  return parts.length > 0 ? parts.join('\n') : undefined;
}

/**
 * Merges 2-10 open sales drafts of one customer into a new draft (id given by the phone). The
 * originals are cancelled. Kacha stock moves once: if every original already took stock the merged
 * draft keeps it; if none did nothing moves; if some did, those are put back and the merged draft
 * deducts when billed. Repeating the call with the same mergedDraftId returns the stored draft.
 */
export async function mergeDrafts(
  deps: BillingDeps,
  shopId: string,
  input: MergeDraftsInput,
): Promise<{ draft: DraftBillRecord; created: boolean }> {
  return deps.repo.withShopTransaction(shopId, async (tx) => {
    await ensureShop(tx, shopId);
    const already = await tx.getDraftForUpdate(shopId, input.mergedDraftId);
    if (already) return { draft: already, created: false };

    const ids = input.draftIds;
    if (ids.length < MERGE_MIN_DRAFTS) {
      refuse('TOO_FEW', `Pick at least ${MERGE_MIN_DRAFTS} bills to merge`);
    }
    if (ids.length > MERGE_MAX_DRAFTS) {
      refuse('TOO_MANY', `Merge at most ${MERGE_MAX_DRAFTS} bills at once`);
    }
    if (new Set(ids).size !== ids.length) {
      refuse('DUPLICATE', 'The same bill was picked twice');
    }

    const loaded: DraftBillRecord[] = [];
    for (const id of ids) {
      const draft = await tx.getDraftForUpdate(shopId, id);
      if (!draft) refuse('MISSING', `Draft "${id}" not found`, { draftId: id });
      if (draft.status === 'FINALIZED') refuse('BILLED', `Draft "${id}" is already billed`, { draftId: id });
      if (draft.status === 'CANCELLED') refuse('CANCELLED', `Draft "${id}" is cancelled`, { draftId: id });
      if (draft.voucherType !== 'SALES') refuse('NOT_SALES', `Draft "${id}" is not a sale`, { draftId: id });
      loaded.push(draft);
    }
    const originals = [...loaded].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || (a.shortRef ?? 0) - (b.shortRef ?? 0),
    );

    const channel = originals[0]!.channel;
    if (originals.some((d) => d.channel !== channel)) {
      refuse('CHANNEL_MISMATCH', 'Bills from different channels cannot be merged');
    }
    if (originals.some((d) => d.lines.length === 0)) {
      refuse('NO_LINES', 'A bill has no items yet');
    }
    const keys = originals.map(customerKey);
    if (keys.some((k) => k === null)) {
      refuse('NO_CUSTOMER', 'Every bill needs a customer (or a walk-in choice) to merge');
    }
    if (new Set(keys).size !== 1) {
      refuse('CUSTOMER_MISMATCH', 'Bills of different customers cannot be merged');
    }

    const now = new Date().toISOString();
    const taken = originals.filter((d) => d.stockDeductedOnKacha);
    const allTaken = taken.length === originals.length;
    if (!allTaken) {
      for (const draft of taken) {
        await returnKachaStock(deps, tx, draft, `kacha-merge-return:${draft.id}`, now);
      }
    }
    for (const draft of originals) {
      await tx.upsertDraft({
        ...draft,
        status: 'CANCELLED',
        ...(draft.stockDeductedOnKacha ? { stockDeductedOnKacha: false } : {}),
        updatedAt: now,
      });
    }

    const first = originals[0]!;
    const offsets: number[] = [];
    let lineCount = 0;
    for (const draft of originals) {
      offsets.push(lineCount);
      lineCount += draft.lines.length;
    }
    const aiLines: AiLineSnapshot[] | undefined = originals.every(
      (d) => d.aiLines && d.aiLines.length === d.lines.length,
    )
      ? originals.flatMap((d) => d.aiLines!)
      : undefined;
    const sameKind = originals.every((d) => d.documentKind === first.documentKind);
    const sameDeduct = originals.every((d) => d.deductStockOnKacha === first.deductStockOnKacha);
    const shortRef = await tx.allocateSequence(shopId, DRAFT_REF_COUNTER_YEAR, DRAFT_REF_COUNTER_SERIES);
    const clarificationMeta = mergedClarifications(originals, offsets);
    const rawInputText = joinNonEmpty(originals.map((d) => d.rawInputText));
    const narration = joinNonEmpty(originals.map((d) => d.narration));
    const kachaBillResult = mergedKachaResult(originals);

    const merged: DraftBillRecord = {
      id: input.mergedDraftId,
      shopId,
      channel,
      voucherType: 'SALES',
      invoiceDate: todayIsoDate(),
      ...(first.partyId
        ? {
            partyId: first.partyId,
            ...(first.partyName ? { partyName: first.partyName } : {}),
            ...(first.partyGstin ? { partyGstin: first.partyGstin } : {}),
            ...(first.partyStateCode ? { partyStateCode: first.partyStateCode } : {}),
          }
        : { walkIn: true }),
      paymentMode: mergedPaymentMode(originals),
      lines: originals.flatMap((d) => d.lines) as DraftStoredLine[],
      ...(rawInputText ? { rawInputText } : {}),
      ...(narration ? { narration } : {}),
      status: 'DRAFT',
      ...(sameKind && first.documentKind ? { documentKind: first.documentKind } : {}),
      ...(sameDeduct && first.deductStockOnKacha !== undefined
        ? { deductStockOnKacha: first.deductStockOnKacha }
        : {}),
      ...(allTaken ? { stockDeductedOnKacha: true } : {}),
      ...(clarificationMeta ? { clarificationMeta } : {}),
      ...(kachaBillResult ? { kachaBillResult } : {}),
      ...(aiLines ? { aiLines } : {}),
      shortRef,
      createdAt: now,
      updatedAt: now,
    };
    const saved = await tx.upsertDraft(merged);
    return { draft: saved, created: true };
  });
}
