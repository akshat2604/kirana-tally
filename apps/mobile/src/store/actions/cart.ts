// Pure cart / finalize / kacha-slip / clarification transitions.
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import type {
  AppPersistedSnapshot,
  CartLine,
  ClarificationRequest,
  DeviceRole,
  MobileDraft,
  PartyWithLive,
  StockItemWithLive,
  UnreadNote,
} from '../../types';
import type { TranslationKey } from '../../i18n';
import type { KiranApiClient } from '../../services/api';
import {
  addItemAliasLocally,
  addPartyAliasLocally,
  aliasToTeach,
  buildCartLineFromItem,
  canMakeBill,
  cartLinesNeedingVerification,
  changeLineUnit,
  finalizeOfflineInvoice,
  invoiceLineToCartLine,
  resolveDraftParty,
  upsertCartLine,
} from '../billingLogic';

export type FinalizeResult = ReturnType<typeof finalizeOfflineInvoice>;
type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

/** The persisted draft-cart fields once a bill is final: it must not come back after a restart. */
export const CLEARED_DRAFT_FIELDS = {
  draftCart: [] as CartLine[],
  draftSourceId: undefined,
  draftPartyId: undefined,
  draftPaymentMode: undefined,
  draftVoiceLogIds: [] as string[],
  draftUnreadNotes: [] as UnreadNote[],
};

/** Toast text explaining why the bill cannot be made yet; null when it can. */
export function billBlockMessage(
  cart: CartLine[],
  unreadNotes: UnreadNote[],
  t: Translate,
): string | null {
  if (canMakeBill(cart, unreadNotes)) return null;
  const unverified = cartLinesNeedingVerification(cart);
  return unverified.length > 0
    ? t('cartNeedsVerification', { items: unverified.map((l) => l.itemName).join(', ') })
    : t('unreadNotesBlockBill');
}

export function snapshotAfterFinalize(
  snapshot: AppPersistedSnapshot,
  result: FinalizeResult,
): AppPersistedSnapshot {
  return {
    ...snapshot,
    items: result.updatedItems,
    parties: result.updatedParties,
    invoices: result.invoice ? [result.invoice, ...snapshot.invoices] : snapshot.invoices,
    pendingInvoices: [...snapshot.pendingInvoices, result.pendingSync],
    counterSequence: result.nextCounterSequence,
    tallyOutbox: result.outboxEvent
      ? [result.outboxEvent, ...snapshot.tallyOutbox]
      : snapshot.tallyOutbox,
    kachaSlips: result.kachaSlip
      ? [result.kachaSlip, ...(snapshot.kachaSlips ?? [])]
      : snapshot.kachaSlips,
    ...CLEARED_DRAFT_FIELDS,
  };
}

export function snapshotAfterKachaSlip(
  snapshot: AppPersistedSnapshot,
  savedDraft: MobileDraft,
  updatedItems: StockItemWithLive[],
): AppPersistedSnapshot {
  return {
    ...snapshot,
    items: updatedItems,
    drafts: [savedDraft, ...snapshot.drafts],
    ...CLEARED_DRAFT_FIELDS,
  };
}

/** Body sent to the server to store a kacha slip made at the counter. */
export function buildKachaSlipDraftPayload(params: {
  localDraft: MobileDraft;
  party: PartyWithLive | null;
  paymentMode: MobileDraft['paymentMode'];
  narration?: string;
  deductStock: boolean;
}): Parameters<KiranApiClient['createDraft']>[1] {
  const { localDraft, party, paymentMode, narration, deductStock } = params;
  return {
    id: localDraft.id,
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: localDraft.invoiceDate,
    ...(party ? { partyId: party.id, partyName: party.name } : {}),
    paymentMode,
    lines: localDraft.lines,
    ...(narration ? { narration } : {}),
    status: 'READY',
    documentKind: 'KACHA_SLIP',
    deductStockOnKacha: deductStock,
  };
}

export function changeCartUnit(
  cart: CartLine[],
  lineId: string,
  unitText: string,
  items: StockItemWithLive[],
): CartLine[] {
  return cart.map((l) =>
    l.lineId === lineId ? changeLineUnit(l, unitText, items.find((i) => i.id === l.itemId)) : l,
  );
}

/** A "Not understood" note turned into a new item line (₹0, to be priced and given GST). */
export function unreadNoteToCartLine(note: UnreadNote): CartLine {
  return invoiceLineToCartLine(buildProvisionalInvoiceLine({ spokenName: note.text }), {
    isNewItem: true,
  });
}

export function addUnreadNoteToCart(
  cart: CartLine[],
  notes: UnreadNote[],
  id: string,
): { cart: CartLine[]; notes: UnreadNote[]; lineId: string } | null {
  const note = notes.find((n) => n.id === id);
  if (!note) return null;
  const line = unreadNoteToCartLine(note);
  return {
    cart: upsertCartLine(cart, line),
    notes: notes.filter((n) => n.id !== id),
    lineId: line.lineId,
  };
}

/** Plan for saving a verified spoken word as an alias; null when there is nothing to teach. */
export function planAliasTeaching(
  role: DeviceRole,
  items: StockItemWithLive[],
  line: CartLine,
  itemId: string,
): { alias: string; updatedItems: StockItemWithLive[] | null } | null {
  const alias = aliasToTeach(
    { ...line, itemId },
    items.find((i) => i.id === itemId),
  );
  if (!alias) return null;
  let updatedItems: StockItemWithLive[] | null = null;
  try {
    updatedItems = addItemAliasLocally(role, items, itemId, alias);
  } catch (error) {
    console.warn('Could not save spoken alias locally', error);
  }
  return { alias, updatedItems };
}

export interface PartyClarificationOutcome {
  parties: PartyWithLive[];
  drafts: MobileDraft[];
  /** True when the party becomes the counter bill's customer (no draft is being resolved). */
  selectParty: boolean;
  /** Alias to upload to the server, if one was saved. */
  aliasToUpload?: string;
}

export function applyPartyClarification(params: {
  role: DeviceRole;
  isWritable: boolean;
  snapshot: AppPersistedSnapshot;
  req: ClarificationRequest;
  party: PartyWithLive;
}): PartyClarificationOutcome {
  const { role, isWritable, snapshot, req, party } = params;
  let parties = snapshot.parties;
  let aliasToUpload: string | undefined;
  if (isWritable && req.spokenQuery.trim()) {
    parties = addPartyAliasLocally(role, snapshot.parties, party.id, req.spokenQuery);
    aliasToUpload = req.spokenQuery;
  }
  let drafts = snapshot.drafts;
  let selectParty = false;
  if (req.draftId) {
    drafts = snapshot.drafts.map((d) => (d.id === req.draftId ? resolveDraftParty(d, party) : d));
  } else {
    selectParty = true;
  }
  return { parties, drafts, selectParty, ...(aliasToUpload ? { aliasToUpload } : {}) };
}

export interface ItemClarificationOutcome {
  items: StockItemWithLive[];
  cart: CartLine[] | null;
  aliasToUpload?: string;
}

export function applyItemClarification(params: {
  role: DeviceRole;
  isWritable: boolean;
  snapshot: AppPersistedSnapshot;
  req: ClarificationRequest;
  item: StockItemWithLive;
  cart: CartLine[];
}): ItemClarificationOutcome {
  const { role, isWritable, snapshot, req, item, cart } = params;
  let items = snapshot.items;
  let aliasToUpload: string | undefined;
  if (isWritable && req.spokenQuery.trim()) {
    items = addItemAliasLocally(role, snapshot.items, item.id, req.spokenQuery);
    aliasToUpload = req.spokenQuery;
  }
  return {
    items,
    cart: isWritable ? upsertCartLine(cart, buildCartLineFromItem(item)) : null,
    ...(aliasToUpload ? { aliasToUpload } : {}),
  };
}

