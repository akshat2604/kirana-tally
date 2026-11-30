// Pure shop-settings / Tally transitions (offline XML import, voucher export outbox).
import type { Shop } from '@kirana/shared';
import type { AppPersistedSnapshot, DeviceRole, UpdateShopSettingsPayload } from '../../types';
import { createItemLocally, createPartyLocally } from '../billingLogic';

export function updateShopSettingsSnapshot(
  snapshot: AppPersistedSnapshot,
  patch: UpdateShopSettingsPayload,
): AppPersistedSnapshot | null {
  if (!snapshot.shop) return null;
  const updatedShop: Shop = { ...snapshot.shop, ...patch };
  return { ...snapshot, shop: updatedShop };
}

const SKIPPED_LEDGER_NAMES = ['cash', 'sales', 'purchase'];

/**
 * Offline XML preview import (demo mode): reads STOCKITEM and LEDGER NAME attributes and adds the
 * ones the shop does not have yet (matched by Tally name, case-insensitive).
 */
export function importTallyMastersOffline(
  role: DeviceRole,
  snapshot: AppPersistedSnapshot,
  xml: string,
): { next: AppPersistedSnapshot; items: number; parties: number } | null {
  if (!snapshot.shop) return null;
  const itemMatches = Array.from(xml.matchAll(/<STOCKITEM[^>]*NAME="([^"]+)"/gi));
  const partyMatches = Array.from(xml.matchAll(/<LEDGER[^>]*NAME="([^"]+)"/gi));
  let addedItems = 0;
  let addedParties = 0;
  const nextItems = [...snapshot.items];
  const nextParties = [...snapshot.parties];

  for (const m of itemMatches) {
    const name = m[1].trim();
    if (!name) continue;
    const exists = nextItems.some((i) => i.tallyName.toLowerCase() === name.toLowerCase());
    if (!exists) {
      nextItems.push(
        createItemLocally(role, snapshot.shop.id, {
          name,
          tallyName: name,
          baseUnit: 'Pcs',
          sellingPrice: 0,
          gstSlab: 0,
          isTaxInclusive: true,
        }),
      );
      addedItems += 1;
    }
  }

  for (const m of partyMatches) {
    const name = m[1].trim();
    if (!name || SKIPPED_LEDGER_NAMES.includes(name.toLowerCase())) continue;
    const exists = nextParties.some((p) => p.tallyName.toLowerCase() === name.toLowerCase());
    if (!exists) {
      nextParties.push(
        createPartyLocally(role, snapshot.shop.id, {
          name,
          tallyName: name,
          role: 'CUSTOMER',
        }),
      );
      addedParties += 1;
    }
  }

  return {
    next: { ...snapshot, items: nextItems, parties: nextParties },
    items: addedItems,
    parties: addedParties,
  };
}

/** Demo-mode voucher export: every PENDING outbox event is marked EXPORTED_XML. */
export function markOutboxExported(snapshot: AppPersistedSnapshot): AppPersistedSnapshot {
  return {
    ...snapshot,
    tallyOutbox: snapshot.tallyOutbox.map((ev) =>
      ev.status === 'PENDING' ? { ...ev, status: 'EXPORTED_XML' as const } : ev,
    ),
  };
}
