// Local stock, party khata, receipt and smart-merge mutations (offline, append-only deltas).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { getIndianFinancialYear, mergeParties, mergeStockItems, round2, toBaseUnits } from '@kirana/shared';
import type { MergeRecord, Party, ReceiptVoucher, Shop, StockItem, TallySyncEvent } from '@kirana/shared';
import type { CreateItemPayload, CreatePartyPayload, DeviceRole, PartyWithLive, PendingSyncReceipt, RecordReceiptPayload, StockItemWithLive } from '../../types';
import { assertCanWrite } from './permissions';
import { round3, makeClientId, getTodayIso } from './ids';

export function createItemLocally(
  role: DeviceRole,
  shopId: string,
  payload: CreateItemPayload,
): StockItemWithLive {
  assertCanWrite(role);
  const openingStock = payload.openingStock ?? 0;
  return {
    id: makeClientId('item'),
    shopId,
    name: payload.name.trim(),
    tallyName: (payload.tallyName ?? payload.name).trim(),
    ...(payload.barcode?.trim() ? { barcode: payload.barcode.trim() } : {}),
    ...(payload.hsnCode?.trim() ? { hsnCode: payload.hsnCode.trim() } : {}),
    gstSlab: payload.gstSlab,
    baseUnit: payload.baseUnit.trim() || 'Pcs',
    ...(payload.mrp !== undefined ? { mrp: payload.mrp } : {}),
    sellingPrice: round2(payload.sellingPrice),
    isTaxInclusive: payload.isTaxInclusive,
    isQuickItem: payload.isQuickItem ?? false,
    isLooseItem: payload.isLooseItem ?? false,
    ...(payload.gstPending ? { gstPending: true } : {}),
    ...(payload.alternateUnits?.length ? { alternateUnits: payload.alternateUnits } : {}),
    aliases: (payload.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    openingStock,
    liveStock: openingStock,
  };
}

export function resolveItemGstLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  gstSlab: StockItem['gstSlab'],
  hsnCode?: string,
): StockItemWithLive[] {
  assertCanWrite(role);
  return items.map((item) =>
    item.id === itemId
      ? {
          ...item,
          gstSlab,
          gstPending: false,
          ...(hsnCode?.trim() ? { hsnCode: hsnCode.trim() } : {}),
        }
      : item,
  );
}

export function applyStockInLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  qty: number,
  unit?: string,
): { updatedItems: StockItemWithLive[]; addedBaseQty: number } {
  assertCanWrite(role);
  const target = items.find((i) => i.id === itemId);
  if (!target) {
    throw new Error(`Stock item ${itemId} not found`);
  }
  const conv = toBaseUnits(qty, unit ?? target.baseUnit, target);
  const updatedItems = items.map((item) =>
    item.id === itemId
      ? { ...item, liveStock: round3(item.liveStock + conv.baseQty) }
      : item,
  );
  return { updatedItems, addedBaseQty: conv.baseQty };
}

export function addItemAliasLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  itemId: string,
  alias: string,
): StockItemWithLive[] {
  assertCanWrite(role);
  const clean = alias.trim();
  if (!clean) return [...items];
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const exists = item.aliases.some((a) => a.toLowerCase() === clean.toLowerCase());
    if (exists) return item;
    return { ...item, aliases: [...item.aliases, clean] };
  });
}

export function createPartyLocally(
  role: DeviceRole,
  shopId: string,
  payload: CreatePartyPayload,
): PartyWithLive {
  assertCanWrite(role);
  const openingBalance = round2(payload.openingBalance ?? 0);
  return {
    id: makeClientId('party'),
    shopId,
    name: payload.name.trim(),
    tallyName: (payload.tallyName ?? payload.name).trim(),
    role: payload.role,
    ...(payload.phone?.trim() ? { phone: payload.phone.trim() } : {}),
    ...(payload.gstin?.trim() ? { gstin: payload.gstin.trim().toUpperCase() } : {}),
    ...(payload.stateCode?.trim() ? { stateCode: payload.stateCode.trim() } : {}),
    aliases: (payload.aliases ?? []).map((a) => a.trim()).filter(Boolean),
    openingBalance,
    liveBalance: openingBalance,
  };
}

export function addPartyAliasLocally(
  role: DeviceRole,
  parties: readonly PartyWithLive[],
  partyId: string,
  alias: string,
): PartyWithLive[] {
  assertCanWrite(role);
  const clean = alias.trim();
  if (!clean) return [...parties];
  return parties.map((party) => {
    if (party.id !== partyId) return party;
    const exists = party.aliases.some((a) => a.toLowerCase() === clean.toLowerCase());
    if (exists) return party;
    return { ...party, aliases: [...party.aliases, clean] };
  });
}

export function applyReceiptLocally(params: {
  role: DeviceRole;
  shop: Shop;
  parties: readonly PartyWithLive[];
  existingReceiptsCount: number;
  payload: RecordReceiptPayload;
  now?: string;
}): {
  receipt: ReceiptVoucher;
  updatedParties: PartyWithLive[];
  pendingReceipt: PendingSyncReceipt;
  outboxEvent: TallySyncEvent;
} {
  assertCanWrite(params.role);
  const party = params.parties.find((p) => p.id === params.payload.partyId);
  if (!party) {
    throw new Error(`Party ${params.payload.partyId} not found`);
  }
  if (!Number.isFinite(params.payload.amount) || params.payload.amount <= 0) {
    throw new Error('Receipt/Payment amount must be positive');
  }

  const now = params.now ?? new Date().toISOString();
  const voucherDate = params.payload.voucherDate ?? getTodayIso();
  const fy = getIndianFinancialYear(voucherDate);
  const prefix = params.payload.voucherType === 'RECEIPT' ? 'R' : 'P';
  const voucherNumber = `${fy}/${prefix}-${String(params.existingReceiptsCount + 1).padStart(4, '0')}`;
  const id = makeClientId('rcpt');
  const clientEventId = makeClientId('evt_rcpt');
  const tallyGuid = `kiran-rcpt-${id}`;
  const amount = round2(params.payload.amount);

  const receipt: ReceiptVoucher = {
    id,
    shopId: params.shop.id,
    voucherNumber,
    voucherDate,
    voucherType: params.payload.voucherType,
    partyId: party.id,
    partyName: party.name,
    tallyPartyName: party.tallyName,
    amount,
    paymentMode: params.payload.paymentMode,
    ...(params.payload.narration?.trim() ? { narration: params.payload.narration.trim() } : {}),
    clientEventId,
    tallyGuid,
  };

  // RECEIPT reduces customer receivable (Dr -> lower); PAYMENT settles supplier payable (Cr -> closer to 0)
  const delta = params.payload.voucherType === 'RECEIPT' ? -amount : amount;
  const updatedParties = params.parties.map((p) =>
    p.id === party.id ? { ...p, liveBalance: round2(p.liveBalance + delta) } : p,
  );

  const pendingReceipt: PendingSyncReceipt = {
    clientEventId,
    receipt,
    queuedAt: now,
    attempts: 0,
  };

  const outboxEvent: TallySyncEvent = {
    eventId: makeClientId('outbox'),
    shopId: params.shop.id,
    entityType: params.payload.voucherType,
    entityId: receipt.id,
    tallyGuid,
    status: 'PENDING',
    payload: {
      voucherNumber: receipt.voucherNumber,
      amount: receipt.amount,
      partyName: receipt.partyName,
    },
    attemptCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  return { receipt, updatedParties, pendingReceipt, outboxEvent };
}

export function applyMergeItemsLocally(
  role: DeviceRole,
  items: readonly StockItemWithLive[],
  primaryId: string,
  duplicateId: string,
): { updatedItems: StockItemWithLive[]; mergeRecord: MergeRecord } {
  assertCanWrite(role);
  const primary = items.find((i) => i.id === primaryId);
  const duplicate = items.find((i) => i.id === duplicateId);
  if (!primary || !duplicate) {
    throw new Error('Both primary and duplicate items must exist');
  }

  const { merged, mergeRecord } = mergeStockItems(primary, duplicate);
  const mergedWithLive: StockItemWithLive = {
    ...merged,
    liveStock: round3(primary.liveStock + duplicate.liveStock),
  };

  const updatedItems = items
    .filter((i) => i.id !== duplicateId)
    .map((i) => (i.id === primaryId ? mergedWithLive : i));

  return { updatedItems, mergeRecord };
}

export function applyMergePartiesLocally(
  role: DeviceRole,
  parties: readonly PartyWithLive[],
  primaryId: string,
  duplicateId: string,
): { updatedParties: PartyWithLive[]; mergeRecord: MergeRecord } {
  assertCanWrite(role);
  const primary = parties.find((p) => p.id === primaryId);
  const duplicate = parties.find((p) => p.id === duplicateId);
  if (!primary || !duplicate) {
    throw new Error('Both primary and duplicate parties must exist');
  }

  const { merged, mergeRecord } = mergeParties(primary, duplicate);
  const mergedWithLive: PartyWithLive = {
    ...merged,
    liveBalance: round2(primary.liveBalance + duplicate.liveBalance),
  };

  const updatedParties = parties
    .filter((p) => p.id !== duplicateId)
    .map((p) => (p.id === primaryId ? mergedWithLive : p));

  return { updatedParties, mergeRecord };
}
