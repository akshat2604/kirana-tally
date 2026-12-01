// Merging a customer's open drafts into one (see docs/superpowers/specs/2026-12-01-draft-merge-design.md).
// Pure rules only: the screen and the hook use these, and the server re-checks every merge.
import type { AppPersistedSnapshot, DraftEdit, MobileDraft, PartyWithLive } from '../types';
import { draftSummary } from '../components/drafts/draftSummary';

export const MERGE_MIN_DRAFTS = 2;
export const MERGE_MAX_DRAFTS = 10;
/** Same rule as the server's MERGE_DRAFT_ID_RE (apps/api/src/services/billing/draftMerge.ts). */
export const MERGE_DRAFT_ID_RE = /^merge_[A-Za-z0-9-]{1,60}_[A-Za-z0-9-]{1,60}$/;

export const NO_CUSTOMER_KEY = 'none';

export type MergeIneligibleReason =
  | 'CLOSED'
  | 'NOT_SALES'
  | 'NO_CUSTOMER'
  | 'OTHER_CUSTOMER'
  | 'NOT_UPLOADED'
  | 'PHOTO_UNREAD'
  | 'NO_ITEMS';

export type MergeBlockReason = 'READ_ONLY' | 'DEMO' | 'OFFLINE' | 'TOO_FEW' | 'TOO_MANY';

export function isOpenDraft(draft: Pick<MobileDraft, 'status'>): boolean {
  return draft.status !== 'FINALIZED' && draft.status !== 'CANCELLED';
}

/** Why a draft cannot be merged into the customer's merged draft, or null when it can. */
export function mergeEligibility(draft: MobileDraft, ctx: { customerId: string }): MergeIneligibleReason | null {
  if (!isOpenDraft(draft)) return 'CLOSED';
  if (draft.voucherType !== 'SALES') return 'NOT_SALES';
  if (!draft.partyId) return 'NO_CUSTOMER';
  if (draft.partyId !== ctx.customerId) return 'OTHER_CUSTOMER';
  if (draft.pendingUpload) return 'NOT_UPLOADED';
  if (draft.awaitingImageId) return 'PHOTO_UNREAD';
  if (draft.lines.length === 0) return 'NO_ITEMS';
  return null;
}

/** Why the Merge button is off, given how many drafts are ticked; null when merging is allowed. */
export function mergeBlockReason(ctx: {
  isWritable: boolean;
  isDemoMode: boolean;
  isOnline: boolean;
  ticked: number;
}): MergeBlockReason | null {
  if (!ctx.isWritable) return 'READ_ONLY';
  if (ctx.isDemoMode) return 'DEMO';
  if (!ctx.isOnline) return 'OFFLINE';
  if (ctx.ticked < MERGE_MIN_DRAFTS) return 'TOO_FEW';
  if (ctx.ticked > MERGE_MAX_DRAFTS) return 'TOO_MANY';
  return null;
}

export interface DraftCustomerGroup {
  /** The party id, or NO_CUSTOMER_KEY for drafts with no chosen customer. */
  key: string;
  partyId?: string;
  /** Party name (or the name heard on the draft); empty for the "No customer" group. */
  name: string;
  draftIds: string[];
  count: number;
  total: number;
}

/**
 * Open drafts grouped by customer, A-Z by name, with "No customer" (unchosen or unmatched names,
 * walk-ins) last. Closed drafts are left out. Pass `edits` to total each draft as its saved Bill-tab
 * changes show it (the By date rows do the same); without them the stored lines are used.
 */
export function groupDraftsByCustomer(
  drafts: readonly MobileDraft[],
  parties: readonly Pick<PartyWithLive, 'id' | 'name'>[],
  edits?: Readonly<Record<string, DraftEdit>>,
): DraftCustomerGroup[] {
  const byKey = new Map<string, DraftCustomerGroup>();
  for (const draft of drafts) {
    if (!isOpenDraft(draft)) continue;
    const key = draft.partyId ?? NO_CUSTOMER_KEY;
    let group = byKey.get(key);
    if (!group) {
      const partyName = draft.partyId ? parties.find((p) => p.id === draft.partyId)?.name : undefined;
      group = {
        key,
        ...(draft.partyId ? { partyId: draft.partyId } : {}),
        name: draft.partyId ? (partyName ?? draft.partyName ?? '') : '',
        draftIds: [],
        count: 0,
        total: 0,
      };
      byKey.set(key, group);
    }
    group.draftIds.push(draft.id);
    group.count += 1;
    group.total += draftSummary(draft, edits?.[draft.id]).total;
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.key === NO_CUSTOMER_KEY) return 1;
    if (b.key === NO_CUSTOMER_KEY) return -1;
    return a.name.localeCompare(b.name, 'en-IN');
  });
}

/**
 * The merged draft's id, `merge_<hash>_<first>`. Built from the sorted set of ids, so a retry of the
 * same merge after a failure asks for the same id and the server returns the draft it already made.
 */
export function mergedDraftIdFor(draftIds: readonly string[]): string {
  const sorted = [...draftIds].sort();
  const key = sorted.join('|');
  const hash = `${hex32(fnv1a(key, 0x811c9dc5))}${hex32(fnv1a(key, 0x9e3779b9))}`;
  const first = sorted[0]?.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) || 'x';
  return `merge_${hash}_${first}`;
}

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function hex32(n: number): string {
  return n.toString(16).padStart(8, '0');
}

/** Keeps the first of each key; a repeated key gets a "~n" suffix so no item is dropped. */
function uniqueBy<T>(items: T[], key: (item: T) => string, rename: (item: T, id: string) => T): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    const base = key(item);
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}~${n}`;
    seen.add(id);
    return id === base ? item : rename(item, id);
  });
}

/**
 * Moves the saved Bill-tab changes of the originals onto the merged draft, oldest draft first.
 * `originalIds` must already be oldest first. Nothing is lost: lines and notes keep their order, and
 * a repeated lineId or note id gets a suffix. The originals' entries are dropped.
 */
export function carryDraftEdits(
  originalIds: readonly string[],
  mergedId: string,
  edits: Record<string, DraftEdit>,
): Record<string, DraftEdit> {
  const originals = new Set(originalIds);
  const rest = Object.fromEntries(Object.entries(edits).filter(([id]) => !originals.has(id)));
  const saved = originalIds.map((id) => edits[id]).filter((edit): edit is DraftEdit => Boolean(edit));
  if (saved.length === 0) return rest;

  const cart = uniqueBy(
    saved.flatMap((e) => e.cart),
    (line) => line.lineId,
    (line, id) => ({ ...line, lineId: id }),
  );
  const unreadNotes = uniqueBy(
    saved.flatMap((e) => e.unreadNotes),
    (note) => note.id,
    (note, id) => ({ ...note, id }),
  );
  const voiceLogIds = [...new Set(saved.flatMap((e) => e.voiceLogIds))];
  const partyId = saved.find((e) => e.partyId)?.partyId;
  const paymentMode = saved.some((e) => e.paymentMode === 'CREDIT') ? 'CREDIT' : saved[0]!.paymentMode;

  return {
    ...rest,
    [mergedId]: {
      cart,
      ...(partyId ? { partyId } : {}),
      paymentMode,
      voiceLogIds,
      unreadNotes,
    },
  };
}

/** Oldest first by creation time (ISO strings sort by date). */
export function oldestFirst<T extends Pick<MobileDraft, 'createdAt'>>(drafts: readonly T[]): T[] {
  return [...drafts].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * The snapshot after the server made the merged draft: the originals leave the draft list, the
 * merged draft takes the place of the first original, and saved Bill-tab changes move across.
 */
export function applyMergedDraft(
  snapshot: AppPersistedSnapshot,
  merged: MobileDraft,
  originalIds: readonly string[],
): AppPersistedSnapshot {
  const originalOrder = oldestFirst(snapshot.drafts.filter((d) => originalIds.includes(d.id))).map((d) => d.id);
  const replaced = new Set([...originalIds, merged.id]);
  const drafts: MobileDraft[] = [];
  let placed = false;
  for (const draft of snapshot.drafts) {
    if (!replaced.has(draft.id)) {
      drafts.push(draft);
    } else if (originalIds.includes(draft.id) && !placed) {
      drafts.push(merged);
      placed = true;
    }
  }
  if (!placed) drafts.unshift(merged);
  return {
    ...snapshot,
    drafts,
    draftEdits: carryDraftEdits(originalOrder, merged.id, snapshot.draftEdits ?? {}),
  };
}
