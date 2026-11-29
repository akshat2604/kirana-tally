/**
 * Knowledge changes: every write the knowledge base makes to a shop is recorded in `knowledge_changes`
 * with before/after and evidence. Aliases and usual rates apply at once (undoable). GST-related and
 * pakka changes wait for the owner's approval; the shop keeps its current value until then.
 */
import type { AdminStore, KnowledgeChangeInput, KnowledgeChangeKind, KnowledgeChangeRow } from '../db/adminStore.js';
import type { KiranRepository } from '../db/repository.js';
import { AppError } from '../types.js';

export interface KnowledgeChangeDeps {
  repo: KiranRepository;
  adminStore: AdminStore;
  now?: () => Date;
}

/** What a caller proposes. The status is decided here: ALIAS and USUAL_RATE apply, the rest wait. */
export type KnowledgeChangeProposal = Omit<KnowledgeChangeInput, 'status' | 'at' | 'decidedAt'>;

export type UndoResult = { ok: true } | { ok: false; code: 'CHANGED_SINCE' | 'NOT_APPLIED' };
export type DecideResult = { ok: true } | { ok: false; code: 'CHANGED_SINCE' | 'NOT_PENDING' };

const APPLIES_AT_ONCE: ReadonlySet<KnowledgeChangeKind> = new Set<KnowledgeChangeKind>(['ALIAS', 'USUAL_RATE']);

function nowIso(deps: KnowledgeChangeDeps): string {
  return (deps.now?.() ?? new Date()).toISOString();
}

/** Compares two stored values; a missing value and null count as the same. */
function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** The most recently decided APPLIED row for a shop (or global, when shopId is null) and item. */
async function latestApplied(
  adminStore: AdminStore,
  shopId: string | null,
  kind: KnowledgeChangeKind,
  itemId: string | undefined,
): Promise<KnowledgeChangeRow | null> {
  const rows = (await adminStore.listKnowledgeChanges({ shopId, status: 'APPLIED', kind }))
    .filter((r) => r.itemId === itemId)
    .sort((a, b) => (a.decidedAt ?? a.at).localeCompare(b.decidedAt ?? b.at));
  return rows[rows.length - 1] ?? null;
}

/** The GST slab the owner has approved for an item (shop or global), or null. Only approved rows count. */
export async function approvedUsualGst(
  adminStore: AdminStore,
  shopId: string | null,
  itemId: string,
): Promise<{ slab: number } | null> {
  const row = await latestApplied(adminStore, shopId, 'USUAL_GST', itemId);
  return row ? (row.after as { slab: number }) : null;
}

/** The value the shop currently has for a change's target. */
async function currentValue(
  deps: KnowledgeChangeDeps,
  shopId: string | null,
  kind: KnowledgeChangeKind,
  itemId: string | undefined,
): Promise<unknown> {
  if (kind === 'ALIAS' || kind === 'PAKKA_FLAG') {
    if (shopId === null || itemId === undefined) return null;
    const item = await deps.repo.getStockItem(shopId, itemId);
    if (!item) return null;
    return kind === 'ALIAS' ? item.aliases : (item.onPakkaBillByDefault ?? null);
  }
  const row = await latestApplied(deps.adminStore, shopId, kind, itemId);
  return row ? row.after : null;
}

/** Writes an item field (aliases or the on-pakka-bill default) for a change that applies to the item. */
async function writeItemField(
  deps: KnowledgeChangeDeps,
  shopId: string,
  itemId: string,
  kind: 'ALIAS' | 'PAKKA_FLAG',
  value: unknown,
): Promise<void> {
  const item = await deps.repo.getStockItem(shopId, itemId);
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', `Stock item "${itemId}" not found`);
  if (kind === 'ALIAS') {
    await deps.repo.upsertStockItem({ ...item, aliases: (value as string[] | null) ?? [] });
  } else {
    await deps.repo.upsertStockItem({ ...item, onPakkaBillByDefault: (value as boolean | null) ?? undefined });
  }
}

/**
 * Records a knowledge change. ALIAS and USUAL_RATE are applied and recorded as APPLIED. Other kinds are
 * recorded as PENDING_APPROVAL without applying; a pending change for the same target is replaced in
 * place (no second row).
 */
export async function proposeChange(
  deps: KnowledgeChangeDeps,
  c: KnowledgeChangeProposal,
): Promise<KnowledgeChangeRow> {
  if (APPLIES_AT_ONCE.has(c.kind)) {
    if (c.kind === 'ALIAS' && c.shopId !== null && c.itemId !== undefined) {
      await writeItemField(deps, c.shopId, c.itemId, 'ALIAS', c.after);
    }
    const at = nowIso(deps);
    return deps.adminStore.recordKnowledgeChange({ ...c, status: 'APPLIED', at, decidedAt: at });
  }

  const pending = await deps.adminStore.findPendingChange(c.shopId, c.kind, c.itemId);
  if (pending) {
    if (sameValue(pending.after, c.after)) return pending;
    await deps.adminStore.replacePendingAfter(pending.id, c.after, c.evidence);
    return { ...pending, after: c.after, evidence: c.evidence };
  }
  return deps.adminStore.recordKnowledgeChange({ ...c, status: 'PENDING_APPROVAL' });
}

async function findChange(adminStore: AdminStore, id: string): Promise<KnowledgeChangeRow | null> {
  return (await adminStore.listKnowledgeChanges({})).find((r) => r.id === id) ?? null;
}

/**
 * Undo an applied change. Restores `before` (aliases, pakka flag) only when the current value still equals
 * `after`; otherwise nothing is changed and the caller is told the value changed since.
 */
export async function undoChange(deps: KnowledgeChangeDeps, id: string): Promise<UndoResult> {
  const row = await findChange(deps.adminStore, id);
  if (!row || row.status !== 'APPLIED') return { ok: false, code: 'NOT_APPLIED' };
  const current = await currentValue(deps, row.shopId, row.kind, row.itemId);
  if (!sameValue(current, row.after)) return { ok: false, code: 'CHANGED_SINCE' };
  if ((row.kind === 'ALIAS' || row.kind === 'PAKKA_FLAG') && row.shopId !== null && row.itemId !== undefined) {
    await writeItemField(deps, row.shopId, row.itemId, row.kind, row.before);
  }
  await deps.adminStore.setChangeStatus(id, 'UNDONE', nowIso(deps));
  return { ok: true };
}

/**
 * Owner decision on a pending change. Approve applies `after` only when the current value still equals
 * `before`; otherwise the row is closed as REJECTED and nothing is applied.
 */
export async function decideChange(
  deps: KnowledgeChangeDeps,
  id: string,
  decision: 'APPROVE' | 'REJECT',
): Promise<DecideResult> {
  const row = await findChange(deps.adminStore, id);
  if (!row || row.status !== 'PENDING_APPROVAL') return { ok: false, code: 'NOT_PENDING' };
  const at = nowIso(deps);
  if (decision === 'REJECT') {
    await deps.adminStore.setChangeStatus(id, 'REJECTED', at);
    return { ok: true };
  }
  const current = await currentValue(deps, row.shopId, row.kind, row.itemId);
  if (!sameValue(current, row.before)) {
    await deps.adminStore.setChangeStatus(id, 'REJECTED', at);
    return { ok: false, code: 'CHANGED_SINCE' };
  }
  if (row.kind === 'PAKKA_FLAG' && row.shopId !== null && row.itemId !== undefined) {
    await writeItemField(deps, row.shopId, row.itemId, 'PAKKA_FLAG', row.after);
  }
  await deps.adminStore.setChangeStatus(id, 'APPLIED', at);
  return { ok: true };
}
