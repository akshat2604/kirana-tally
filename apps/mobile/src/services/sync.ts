import type { FinalizedInvoice, InvoiceLineInput } from '@kirana/shared';
import type { KiranStorage } from '../db/storage';
import { canWrite } from '../store/billingLogic';
import type {
  AppPersistedSnapshot,
  PendingAiInput,
  PendingSyncInvoice,
  PendingSyncReceipt,
  SyncFlushReport,
  PartyWithLive,
  PendingSyncParty,
  MobileDraft,
} from '../types';
import { KiranApiError, VOICE_TIMEOUT_MS } from './api';
import type { CounterSyncInvoicePayload, KiranApiClient } from './api';

/** A queued voice/photo recording is tried at most this many times, then shown as failed (spec 4.5). */
export const MAX_AI_ATTEMPTS = 3;

export interface SyncRunResult {
  snapshot: AppPersistedSnapshot;
  report: SyncFlushReport;
  isOnline: boolean;
}

function toCounterSyncPayload(pending: PendingSyncInvoice): CounterSyncInvoicePayload {
  return { ...toBillPayload(pending), ...(pending.draftId ? { draftId: pending.draftId } : {}) };
}

function toBillPayload(pending: PendingSyncInvoice): CounterSyncInvoicePayload {
  const inv = pending.invoice;
  const slip = pending.kachaSlip;
  const kachaLines = slip?.lines.map(toSyncLine);
  const kachaPart = kachaLines && kachaLines.length > 0 ? { kachaLines } : {};

  if (inv) {
    return {
      clientEventId: pending.clientEventId,
      voucherType: inv.voucherType,
      invoiceDate: inv.invoiceDate,
      invoiceNumber: inv.invoiceNumber,
      ...(inv.partyId ? { partyId: inv.partyId } : {}),
      partyName: inv.partyName,
      ...(inv.partyGstin ? { partyGstin: inv.partyGstin } : {}),
      ...(inv.partyStateCode ? { partyStateCode: inv.partyStateCode } : {}),
      paymentMode: inv.paymentMode,
      ...(pending.voiceLogIds?.length ? { voiceLogIds: pending.voiceLogIds } : {}),
      lines: inv.lines.map(toSyncLine),
      ...kachaPart,
      ...(inv.narration ? { narration: inv.narration } : {}),
    };
  }

  // Kacha-only bill: no GST lines and no invoice number; the server records stock and udhaar only.
  if (!slip) {
    throw new Error(`Pending bill ${pending.clientEventId} has neither invoice nor kacha lines`);
  }
  return {
    clientEventId: pending.clientEventId,
    voucherType: 'SALES',
    invoiceDate: slip.date,
    ...(slip.partyId ? { partyId: slip.partyId } : {}),
    ...(slip.partyName ? { partyName: slip.partyName } : {}),
    paymentMode: slip.paymentMode,
    lines: [],
    kachaLines: kachaLines ?? [],
  };
}

function toSyncLine(line: InvoiceLineInput): InvoiceLineInput {
  return {
    itemId: line.itemId,
    itemName: line.itemName,
    tallyItemName: line.tallyItemName,
    ...(line.hsnCode ? { hsnCode: line.hsnCode } : {}),
    qty: line.qty,
    unit: line.unit,
    ...(line.conversionFactor !== undefined ? { conversionFactor: line.conversionFactor } : {}),
    ...(line.baseUnit ? { baseUnit: line.baseUnit } : {}),
    ...(line.baseQty !== undefined ? { baseQty: line.baseQty } : {}),
    rate: line.rate,
    isTaxInclusive: line.isTaxInclusive,
    gstSlab: line.gstSlab,
  };
}

export function mergeInvoicesById(
  local: readonly FinalizedInvoice[],
  synced: readonly FinalizedInvoice[],
): FinalizedInvoice[] {
  const byEvent = new Map<string, FinalizedInvoice>();
  for (const inv of local) {
    byEvent.set(inv.clientEventId, inv);
  }
  for (const inv of synced) {
    byEvent.set(inv.clientEventId, inv);
  }
  return Array.from(byEvent.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * Puts a finished sync on top of the app's current state. A sync starts from `base` and returns
 * `synced`; meanwhile the app may have moved on to `latest` (a capture sent, a bill queued).
 * Fields the sync changed come from `synced`; every other field keeps `latest`. Queue entries
 * added while the sync ran (in `latest`, not in `base`) are kept, so nothing new is lost and
 * nothing already removed comes back.
 */
export function mergeSyncedSnapshot(
  base: AppPersistedSnapshot,
  synced: AppPersistedSnapshot,
  latest: AppPersistedSnapshot,
): AppPersistedSnapshot {
  const b = base as unknown as Record<string, unknown>;
  const s = synced as unknown as Record<string, unknown>;
  const merged = { ...latest } as unknown as Record<string, unknown>;
  for (const key of Object.keys(s)) {
    if (s[key] !== b[key]) merged[key] = s[key];
  }
  const keepAdded = <T>(key: string, idOf: (entry: T) => string) => {
    if (s[key] === b[key]) return; // sync left it alone: `latest` already won
    const before = new Set(((b[key] as T[] | undefined) ?? []).map(idOf));
    const added = ((latest as unknown as Record<string, T[] | undefined>)[key] ?? []).filter(
      (entry) => !before.has(idOf(entry)),
    );
    if (added.length === 0) return;
    const current = (merged[key] as T[] | undefined) ?? [];
    const present = new Set(current.map(idOf));
    merged[key] = [...current, ...added.filter((entry) => !present.has(idOf(entry)))];
  };
  keepAdded<{ clientEventId: string }>('pendingInvoices', (e) => e.clientEventId);
  keepAdded<{ clientEventId: string }>('pendingReceipts', (e) => e.clientEventId);
  keepAdded<{ id: string }>('pendingAiQueue', (e) => e.id);
  keepAdded<{ id: string }>('pendingParties', (e) => e.id);
  keepAdded<{ clientEventId: string }>('invoices', (e) => e.clientEventId);
  keepAdded<{ id: string }>('parties', (e) => e.id);
  keepAdded<{ id: string }>('drafts', (e) => e.id);
  return merged as unknown as AppPersistedSnapshot;
}

/** A phone-only draft still worth sending: not billed or cancelled on the phone meanwhile. */
function awaitsUpload(draft: MobileDraft): boolean {
  return Boolean(draft.pendingUpload) && draft.status !== 'FINALIZED' && draft.status !== 'CANCELLED';
}

/** Server body for a slip saved on the phone; its id makes a repeated upload harmless. */
export function draftUploadPayload(draft: MobileDraft): Parameters<KiranApiClient['createDraft']>[1] {
  return {
    id: draft.id,
    channel: draft.channel,
    voucherType: draft.voucherType,
    invoiceDate: draft.invoiceDate,
    ...(draft.partyId ? { partyId: draft.partyId } : {}),
    ...(draft.partyName ? { partyName: draft.partyName } : {}),
    paymentMode: draft.paymentMode,
    lines: draft.lines,
    ...(draft.narration ? { narration: draft.narration } : {}),
    status: draft.status,
    ...(draft.documentKind ? { documentKind: draft.documentKind } : {}),
    ...(draft.deductStockOnKacha !== undefined ? { deductStockOnKacha: draft.deductStockOnKacha } : {}),
  };
}

/**
 * The server's drafts plus what only the phone knows: slips and photos still waiting to upload,
 * and drafts already billed on the phone whose bill has not reached the server.
 */
function mergeDrafts(next: AppPersistedSnapshot, server: readonly MobileDraft[]): MobileDraft[] {
  const unreadImages = new Set(
    [...next.pendingAiQueue, ...(next.failedAiInputs ?? [])].map((q) => q.id),
  );
  const phoneOnly = next.drafts.filter(
    (d) =>
      (awaitsUpload(d) || (d.awaitingImageId !== undefined && unreadImages.has(d.awaitingImageId))) &&
      !server.some((s) => s.id === d.id),
  );
  const billed = new Set(next.pendingInvoices.map((p) => p.draftId));
  return [
    ...phoneOnly,
    ...server.map((d) => (billed.has(d.id) ? { ...d, status: 'FINALIZED' as const } : d)),
  ];
}

function unsentParties(
  snapshot: AppPersistedSnapshot,
  serverParties: readonly PartyWithLive[],
): PartyWithLive[] {
  const unsent = new Set((snapshot.pendingParties ?? []).map((p) => p.id));
  const onServer = new Set(serverParties.map((p) => p.id));
  return snapshot.parties.filter((p) => unsent.has(p.id) && !onServer.has(p.id));
}

/**
 * Offline-First Background Sync Engine:
 * 1. Pushes offline `pendingInvoices` idempotently via `POST /api/shops/:shopId/sync/counter`
 *    (treats both `CREATED` and `DUPLICATE` as safely synced!).
 * 2. Pushes `pendingReceipts` idempotently via `POST /api/shops/:shopId/receipts`.
 * 3. Replays queued offline voice/photo AI inputs (`pendingAiQueue`).
 * 4. Uploads slips saved on the phone (`pendingUpload` drafts).
 * 5. Pulls fresh catalog items (with live stock), parties (with live udhaar),
 *    concurrent WhatsApp Bot drafts, and Tally outbox status.
 * 6. Persists everything atomically into `KiranStorage`.
 */
export async function runOfflineSync(params: {
  snapshot: AppPersistedSnapshot;
  apiClient: KiranApiClient;
  storage: KiranStorage;
  /** Reads a queued voice recording (file URI) as base64; injected so this module stays RN-free. */
  readFileBase64?: (uri: string) => Promise<string | undefined>;
}): Promise<SyncRunResult> {
  const { apiClient, storage } = params;
  let next: AppPersistedSnapshot = { ...params.snapshot };

  const report: SyncFlushReport = {
    syncedInvoiceIds: [],
    failedInvoiceIds: [],
    syncedReceiptIds: [],
    processedAiIds: [],
    pulledDraftsCount: 0,
    pulledItemsCount: 0,
    pulledPartiesCount: 0,
    errors: [],
  };

  const session = next.session;
  if (!session || session.isDemoMode) {
    return {
      snapshot: next,
      report,
      isOnline: false,
    };
  }

  const shopId = session.shopId;
  const writable = canWrite(session.role);
  let reachedServer = false;

  // 0. Push parties added on the phone first, so bills and receipts find them.
  if (writable && next.pendingParties?.length) {
    const localIds = new Set(next.parties.map((p) => p.id));
    const remaining: PendingSyncParty[] = [];
    for (const pending of next.pendingParties) {
      if (!localIds.has(pending.id)) continue; // merged into another party since it was added
      try {
        await apiClient.createParty(shopId, { ...pending.payload, id: pending.id });
        reachedServer = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Customer sync failed';
        report.errors.push(msg);
        remaining.push({ ...pending, attempts: pending.attempts + 1, lastError: msg });
      }
    }
    next = { ...next, pendingParties: remaining };
  }

  // A bill or receipt waits until its party is on the server. Sent earlier, the server would match
  // it by name and could book the udhaar to a different person of the same name.
  const unsentIds = new Set((next.pendingParties ?? []).map((p) => p.id));
  const waitsForParty = (partyId?: string) => partyId !== undefined && unsentIds.has(partyId);

  // 1. Push pending offline counter invoices (idempotent by clientEventId!)
  const sendable = next.pendingInvoices.filter(
    (p) => !waitsForParty(p.invoice?.partyId ?? p.kachaSlip?.partyId),
  );
  if (writable && sendable.length > 0) {
    const payloads = sendable.map(toCounterSyncPayload);
    try {
      const batchRes = await apiClient.syncCounterInvoices(shopId, payloads);
      reachedServer = true;

      const acknowledgedIds = new Set<string>();
      const returnedInvoices: FinalizedInvoice[] = [];
      const refused = new Map<string, string>();

      for (const itemRes of batchRes.results) {
        if (itemRes.status === 'CREATED' || itemRes.status === 'DUPLICATE') {
          acknowledgedIds.add(itemRes.clientEventId);
          report.syncedInvoiceIds.push(itemRes.clientEventId);
          if (itemRes.invoice) {
            returnedInvoices.push(itemRes.invoice);
          }
        } else if (itemRes.status === 'FAILED') {
          const msg = itemRes.message ?? itemRes.error ?? 'Invoice sync failed';
          refused.set(itemRes.clientEventId, msg);
          report.failedInvoiceIds.push(itemRes.clientEventId);
          report.errors.push(msg);
        }
      }

      next = {
        ...next,
        invoices: mergeInvoicesById(next.invoices, returnedInvoices),
        pendingInvoices: next.pendingInvoices
          .filter((p) => !acknowledgedIds.has(p.clientEventId))
          .map((p) => {
            const msg = refused.get(p.clientEventId);
            return msg ? { ...p, attempts: p.attempts + 1, lastError: msg } : p;
          }),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invoice sync failed';
      report.errors.push(msg);
      next = {
        ...next,
        pendingInvoices: next.pendingInvoices.map((p) => {
          if (!sendable.includes(p)) return p;
          report.failedInvoiceIds.push(p.clientEventId);
          return {
            ...p,
            attempts: p.attempts + 1,
            lastError: msg,
          };
        }),
      };
    }
  }

  // 2. Push pending offline receipts/payments idempotently
  if (writable && next.pendingReceipts.length > 0) {
    const remainingReceipts: PendingSyncReceipt[] = [];
    for (const pending of next.pendingReceipts) {
      if (waitsForParty(pending.receipt.partyId)) {
        remainingReceipts.push(pending);
        continue;
      }
      try {
        await apiClient.createReceipt(shopId, {
          clientEventId: pending.clientEventId,
          voucherDate: pending.receipt.voucherDate,
          voucherType: pending.receipt.voucherType,
          partyId: pending.receipt.partyId,
          partyName: pending.receipt.partyName,
          amount: pending.receipt.amount,
          paymentMode: pending.receipt.paymentMode,
          narration: pending.receipt.narration,
        });
        reachedServer = true;
        report.syncedReceiptIds.push(pending.clientEventId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Receipt sync failed';
        report.errors.push(msg);
        remainingReceipts.push({
          ...pending,
          attempts: pending.attempts + 1,
          lastError: msg,
        });
      }
    }
    next = { ...next, pendingReceipts: remainingReceipts };
  }

  // 3. Replay queued offline voice/photo inputs
  if (writable && next.pendingAiQueue.length > 0) {
    const remainingAi: PendingAiInput[] = [];
    const newlyFailed: PendingAiInput[] = [];
    for (const queued of next.pendingAiQueue) {
      if (queued.attempts >= MAX_AI_ATTEMPTS) {
        newlyFailed.push(queued);
        continue;
      }
      try {
        if (queued.kind === 'VOICE') {
          const audioBase64 =
            queued.fileUri && params.readFileBase64
              ? await params.readFileBase64(queued.fileUri)
              : undefined;
          const voiceResult = await apiClient.parseVoice(
            shopId,
            {
              ...(queued.transcriptText ? { text: queued.transcriptText } : {}),
              ...(audioBase64 ? { audioBase64 } : {}),
              ...(queued.mimeType ? { mimeType: queued.mimeType } : {}),
            },
            { timeoutMs: VOICE_TIMEOUT_MS },
          );
          report.aiResults = [
            ...(report.aiResults ?? []),
            { queuedId: queued.id, result: voiceResult },
          ];
        } else {
          const imageBase64 =
            queued.fileUri && params.readFileBase64
              ? await params.readFileBase64(queued.fileUri)
              : undefined;
          const mode =
            queued.mode === 'PURCHASE_BILL' ? 'PURCHASE' : (queued.mode ?? 'KACHA_BILL');
          await apiClient.parseImage(shopId, {
            mode,
            ...(imageBase64 ? { imageBase64 } : {}),
            ...(queued.transcriptText ? { fallbackText: queued.transcriptText } : {}),
            ...(queued.mimeType ? { mimeType: queued.mimeType } : {}),
          });
        }
        reachedServer = true;
        report.processedAiIds.push(queued.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI queue sync failed';
        report.errors.push(msg);
        const failed: PendingAiInput = {
          ...queued,
          attempts: queued.attempts + 1,
          lastError: msg,
          lastRequestId: err instanceof KiranApiError ? err.requestId : undefined,
        };
        if (failed.attempts >= MAX_AI_ATTEMPTS) {
          newlyFailed.push(failed);
        } else {
          remainingAi.push(failed);
        }
      }
    }
    next = {
      ...next,
      pendingAiQueue: remainingAi,
      failedAiInputs: [...(next.failedAiInputs ?? []), ...newlyFailed],
    };
  }

  // 4. Upload slips saved on the phone, before the pull replaces the draft list.
  if (writable) {
    for (const draft of next.drafts.filter(awaitsUpload)) {
      if (waitsForParty(draft.partyId)) continue;
      try {
        await apiClient.createDraft(shopId, draftUploadPayload(draft));
        reachedServer = true;
        next = {
          ...next,
          drafts: next.drafts.map((d) => (d.id === draft.id ? { ...d, pendingUpload: false } : d)),
        };
      } catch (err) {
        report.errors.push(err instanceof Error ? err.message : 'Slip upload failed');
      }
    }
  }

  // 5. Pull fresh server state (shop, items, parties, concurrent WhatsApp drafts, outbox, knowledge)
  try {
    const [shop, items, parties, drafts, outbox, knowledgeItems] = await Promise.all([
      apiClient.getShop(shopId),
      apiClient.listItems(shopId),
      apiClient.listParties(shopId),
      apiClient.listDrafts(shopId),
      apiClient.listTallyOutbox(shopId).catch(() => next.tallyOutbox),
      apiClient.getKnowledgeItems(shopId).catch(() => next.knowledgeItems ?? []),
    ]);
    reachedServer = true;

    report.pulledItemsCount = items.length;
    report.pulledPartiesCount = parties.length;
    report.pulledDraftsCount = drafts.length;

    next = {
      ...next,
      shop,
      items,
      // A party still waiting to upload is not on the server's list yet; keep it on the phone.
      parties: [...unsentParties(next, parties), ...parties],
      drafts: mergeDrafts(next, drafts),
      tallyOutbox: outbox,
      knowledgeItems,
      lastSyncedAt: new Date().toISOString(),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to pull server state';
    report.errors.push(msg);
  }

  await storage.saveSnapshot(next);

  return {
    snapshot: next,
    report,
    isOnline: reachedServer,
  };
}
