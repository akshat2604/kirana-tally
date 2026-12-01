// Pure draft transitions: hints, customer, GST, confirm (online/offline), discard, photo capture.
import type { KachaBillPriceHint } from '@kirana/shared';
import type {
  AppPersistedSnapshot,
  CartLine,
  DeviceRole,
  MobileDraft,
  PartyWithLive,
  UnreadNote,
} from '../../types';
import { makeClientId } from '../billingLogic';
import {
  addPartyAliasLocally,
  applyKachaHintToDraft,
  approveDraftLineGstLocally,
  buildLocalKachaDraftFromText,
  confirmDraftLocally,
  draftToCartLines,
  resolveDraftParty,
  reverseKachaStockLocally,
} from '../billingLogic';
import { createSampleKachaDraft } from '../../data/demoShop';
import type { DraftFieldsPatch } from '../hooks/storeTypes';

export type ConfirmDraftLocalResult = ReturnType<typeof confirmDraftLocally>;

/** Sample text used when a kacha photo is captured with no text and nothing could read it. */
export const DEFAULT_KACHA_SAMPLE_TEXT = 'forchun tel 290\n220\ncheeni 50';

export function tagKachaHintSnapshot(
  snapshot: AppPersistedSnapshot,
  draftId: string,
  lineIndex: number,
  hint: KachaBillPriceHint,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    drafts: snapshot.drafts.map((d) =>
      d.id === draftId ? applyKachaHintToDraft(d, lineIndex, hint, snapshot.items) : d,
    ),
  };
}

/** Sets the draft's customer (and optionally teaches the spoken name as that customer's alias). */
export function resolveDraftCustomerSnapshot(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  draftId: string,
  party: PartyWithLive,
  saveAlias?: string,
): AppPersistedSnapshot {
  const parties = saveAlias
    ? addPartyAliasLocally(role, snapshot.parties, party.id, saveAlias)
    : snapshot.parties;
  const drafts = snapshot.drafts.map((d) => (d.id === draftId ? resolveDraftParty(d, party) : d));
  return { ...snapshot, parties, drafts };
}

export function approveDraftGstSnapshot(
  snapshot: AppPersistedSnapshot,
  draftId: string,
  lineIndex: number,
  gstSlab: number,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    drafts: snapshot.drafts.map((d) =>
      d.id === draftId ? approveDraftLineGstLocally(d, lineIndex, gstSlab) : d,
    ),
  };
}

/** Local edits sent up before the server confirms: it bills exactly what was checked here. */
export function buildDraftConfirmPatch(draft: MobileDraft): Partial<MobileDraft> {
  return {
    lines: draft.lines,
    ...(draft.partyId ? { partyId: draft.partyId, partyName: draft.partyName } : {}),
    ...(draft.walkIn ? { walkIn: true } : {}),
    status: 'READY',
    clarificationMeta: {},
  } as Partial<MobileDraft>;
}

export function applyConfirmDraftOnline(
  current: AppPersistedSnapshot,
  draftId: string,
  remote: { draft: MobileDraft; invoice?: AppPersistedSnapshot['invoices'][number] },
): AppPersistedSnapshot {
  return {
    ...current,
    drafts: current.drafts.map((d) => (d.id === draftId ? remote.draft : d)),
    invoices: remote.invoice ? [remote.invoice, ...current.invoices] : current.invoices,
  };
}

/**
 * Offline confirm. NOTE (known quirk, preserved): `base` is the render-time snapshot and is
 * spread for fields this action does not touch, while changed fields come from `current`
 * (the ref's latest snapshot).
 */
export function applyConfirmDraftOffline(
  base: AppPersistedSnapshot,
  current: AppPersistedSnapshot,
  result: ConfirmDraftLocalResult,
): { next: AppPersistedSnapshot; invoice: NonNullable<ConfirmDraftLocalResult['invoice']> } {
  // Drafts are always GST bills (draftToCartLines marks every line pakka).
  const confirmed = result.invoice;
  if (!confirmed || !result.outboxEvent) {
    throw new Error('Draft did not produce a GST invoice');
  }
  const next: AppPersistedSnapshot = {
    ...base,
    drafts: result.updatedDrafts,
    items: result.updatedItems,
    parties: result.updatedParties,
    invoices: [confirmed, ...current.invoices],
    pendingInvoices: [...current.pendingInvoices, result.pendingSync],
    counterSequence: result.nextCounterSequence,
    tallyOutbox: [result.outboxEvent, ...current.tallyOutbox],
  };
  return { next, invoice: confirmed };
}

export function updateDraftFieldsSnapshot(
  snapshot: AppPersistedSnapshot,
  draftId: string,
  patch: DraftFieldsPatch,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    drafts: snapshot.drafts.map((d) => (d.id === draftId ? { ...d, ...patch } : d)),
  };
}

/** Removes a draft and gives back stock a kacha slip had taken. */
export function discardDraftSnapshot(
  snapshot: AppPersistedSnapshot,
  draftId: string,
): AppPersistedSnapshot {
  const target = snapshot.drafts.find((d) => d.id === draftId);
  const items = target ? reverseKachaStockLocally(target, snapshot.items) : snapshot.items;
  const next = { ...snapshot, items, drafts: snapshot.drafts.filter((d) => d.id !== draftId) };
  // Deleting a photo placeholder also deletes the queued photo, or it would come back as a draft.
  const imageId = target?.awaitingImageId;
  if (!imageId) return next;
  return {
    ...next,
    pendingAiQueue: next.pendingAiQueue.filter((q) => q.id !== imageId),
    ...(next.failedAiInputs
      ? { failedAiInputs: next.failedAiInputs.filter((q) => q.id !== imageId) }
      : {}),
  };
}

export interface DraftCartState {
  cart: CartLine[];
  party: PartyWithLive | null;
  paymentMode: NonNullable<MobileDraft['paymentMode']> | 'CASH';
  /** Slip prices no item was tagged to: shown as rows that block the bill until dealt with. */
  unreadNotes: UnreadNote[];
}

/** What the counter shows after "Load into cart" for a draft; null when the draft is missing. */
export function draftToCartState(
  drafts: MobileDraft[],
  parties: PartyWithLive[],
  draftId: string,
): DraftCartState | null {
  const draft = drafts.find((d) => d.id === draftId);
  if (!draft) return null;
  const party = draft.partyId ? (parties.find((p) => p.id === draft.partyId) ?? null) : null;
  return {
    cart: draftToCartLines(draft),
    party,
    paymentMode: draft.paymentMode ?? 'CASH',
    unreadNotes: (draft.kachaBillResult?.lines ?? [])
      .filter((l) => l.status !== 'AUTO_RESOLVED')
      .map((l) => ({
        id: makeClientId('unread'),
        text: `${l.itemText ?? l.rawText ?? `#${l.lineIndex + 1}`} · ₹${l.amount}`,
      })),
  };
}

export function withRemotePhotoDraft(
  snapshot: AppPersistedSnapshot,
  draft: MobileDraft,
): AppPersistedSnapshot {
  return { ...snapshot, drafts: [draft, ...snapshot.drafts] };
}

/** Local preview draft for a captured kacha photo, plus the image queued for the server. */
export function buildLocalPhotoDraft(
  snapshot: AppPersistedSnapshot,
  params: { fileUri?: string; rawText?: string },
  shopId: string,
  queueImage: boolean,
  /** Mime type of the photo (computed by the caller; the audio file module is React Native only). */
  imageMimeType?: string,
): { localDraft: MobileDraft; next: AppPersistedSnapshot } {
  // A real shop's photo that nothing has read gets no items; the demo shop shows a sample.
  const unread = queueImage && Boolean(params.fileUri) && !params.rawText?.trim();
  const imageId = makeClientId('ai_img');
  const textToParse = params.rawText?.trim() || DEFAULT_KACHA_SAMPLE_TEXT;
  const localDraft: MobileDraft = unread
    ? {
        ...buildLocalKachaDraftFromText(shopId, '', snapshot.items),
        rawInputText: undefined,
        awaitingImageId: imageId,
      }
    : buildLocalKachaDraftFromText(shopId, textToParse, snapshot.items);
  let pendingAiQueue = snapshot.pendingAiQueue;
  if (queueImage && params.fileUri) {
    pendingAiQueue = [
      ...pendingAiQueue,
      {
        id: imageId,
        shopId,
        kind: 'IMAGE',
        fileUri: params.fileUri,
        transcriptText: params.rawText,
        mimeType: imageMimeType,
        mode: 'KACHA_BILL',
        createdAt: new Date().toISOString(),
        attempts: 0,
      },
    ];
  }
  return { localDraft, next: { ...snapshot, drafts: [localDraft, ...snapshot.drafts], pendingAiQueue } };
}

export function addDemoKachaSlipSnapshot(snapshot: AppPersistedSnapshot): AppPersistedSnapshot {
  const sample = createSampleKachaDraft(snapshot.items);
  return { ...snapshot, drafts: [sample, ...snapshot.drafts] };
}
