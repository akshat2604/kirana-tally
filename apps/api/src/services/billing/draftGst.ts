import { type AdminStore } from '../../db/adminStore.js';
import { type KiranRepository, type KiranStoreOperations } from '../../db/repository.js';
import { AppError, type DraftBillRecord } from '../../types.js';
import { type UsualGstReading, readUsualGst } from '../knowledge.js';
import { type InvoiceLineInput, type StockItem, suggestKiranaHsnGst } from '@kirana/shared';

/** GST source of a draft line: ITEM = catalog item with its own GST (approved on read). */
export type DraftGstSource = 'ITEM' | 'KNOWLEDGE' | 'SUGGESTED' | 'UNKNOWN';

/** A draft line as stored. `gstApproved` is set by the owner's approve-GST action. */
export type DraftStoredLine = InvoiceLineInput & { gstApproved?: boolean };

/** A draft line as returned by the drafts routes (GST source and approval computed on read). */
export type DraftLineWithGst = InvoiceLineInput & {
  gstSource: DraftGstSource;
  gstApproved: boolean;
};

export type GstReadOps = Pick<KiranStoreOperations, 'listStockItems' | 'listShopKnowledge' | 'listGlobalKnowledge'>;

/** Pure: GST source and approval for one line, given its catalog item (if any) and usual GST. */
export function resolveDraftLineGst(
  line: DraftStoredLine,
  stock: StockItem | undefined,
  usual: UsualGstReading | null,
): DraftLineWithGst {
  if (stock && !stock.gstPending) {
    return { ...line, gstSource: 'ITEM', gstApproved: true };
  }
  const approved = line.gstApproved === true;
  const suggested = usual ? usual.slab : suggestKiranaHsnGst(line.itemName)?.gstSlab;
  const gstSource: DraftGstSource = usual ? 'KNOWLEDGE' : suggested !== undefined ? 'SUGGESTED' : 'UNKNOWN';
  const gstSlab = approved || suggested === undefined ? line.gstSlab : (suggested as InvoiceLineInput['gstSlab']);
  return { ...line, gstSlab, gstSource, gstApproved: approved };
}

/** Resolves GST source and approval for every line of a draft (read-only). */
export async function resolveDraftGst(
  ops: GstReadOps,
  shopId: string,
  lines: readonly DraftStoredLine[],
  adminStore: AdminStore,
): Promise<DraftLineWithGst[]> {
  const stockById = new Map((await ops.listStockItems(shopId)).map((i) => [i.id, i]));
  const out: DraftLineWithGst[] = [];
  for (const line of lines) {
    const stock = stockById.get(line.itemId);
    if (stock && !stock.gstPending) {
      out.push(resolveDraftLineGst(line, stock, null));
      continue;
    }
    const usual = await readUsualGst(
      ops,
      shopId,
      { itemId: line.itemId, itemName: line.itemName, unit: line.unit },
      adminStore,
    );
    out.push(resolveDraftLineGst(line, stock, usual));
  }
  return out;
}

/** A draft with its lines' GST source and approval filled in, for the drafts routes. */
export async function draftWithGst(
  repo: KiranRepository,
  shopId: string,
  draft: DraftBillRecord,
  adminStore: AdminStore,
): Promise<Omit<DraftBillRecord, 'lines'> & { lines: DraftLineWithGst[] }> {
  return { ...draft, lines: await resolveDraftGst(repo, shopId, draft.lines, adminStore) };
}

/**
 * Owner approves the GST rate of one draft line. Stores the rate on the line and marks it approved;
 * when the line's catalog item still has GST pending, that item takes the same rate and is cleared.
 */
export async function approveDraftLineGst(
  repo: KiranRepository,
  shopId: string,
  draftId: string,
  lineIndex: number,
  gstSlab: InvoiceLineInput['gstSlab'],
): Promise<DraftBillRecord> {
  return repo.withShopTransaction(shopId, async (tx) => {
    const draft = await tx.getDraftForUpdate(shopId, draftId);
    if (!draft) {
      throw new AppError(404, 'DRAFT_NOT_FOUND', `Draft "${draftId}" not found`);
    }
    if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
      throw new AppError(409, 'DRAFT_NOT_EDITABLE', `Draft "${draftId}" is no longer open`);
    }
    const target = draft.lines[lineIndex];
    if (!target) {
      throw new AppError(404, 'DRAFT_LINE_NOT_FOUND', `Draft line ${lineIndex} not found`);
    }
    const stock = await tx.getStockItem(shopId, target.itemId);
    if (stock && stock.gstPending) {
      await tx.upsertStockItem({ ...stock, gstSlab, gstPending: false });
    }
    const lines: DraftStoredLine[] = draft.lines.map((l, i) =>
      i === lineIndex ? { ...l, gstSlab, gstApproved: true } : l,
    );
    return tx.upsertDraft({ ...draft, lines, updatedAt: new Date().toISOString() });
  });
}

/**
 * Edited draft lines arrive without GST bookkeeping (the schema strips it). A line that keeps its
 * item and was already approved stays approved at its approved rate.
 */
export function carryGstApprovals(
  existing: readonly DraftStoredLine[],
  incoming: readonly InvoiceLineInput[],
): DraftStoredLine[] {
  return incoming.map((line, i) => {
    const before = existing[i];
    if (before?.gstApproved && before.itemId === line.itemId) {
      return { ...line, gstSlab: before.gstSlab, gstApproved: true };
    }
    return line;
  });
}

/** Strips the GST bookkeeping fields before lines go onto an invoice. */
export function stripDraftGstFields(line: DraftStoredLine): InvoiceLineInput {
  const { gstApproved: _approved, ...rest } = line;
  return rest;
}
