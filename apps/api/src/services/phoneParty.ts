import type { Party, PartyRole } from '@kirana/shared';
import type { KiranStoreOperations } from '../db/repository.js';
import type { ShopRecord } from '../types.js';
import { buildParty, insertParty, isPhonePartyId } from './catalog.js';
import type { CorrectionLogStore } from './correctionLog.js';
import { logPartyCreatedOnPhone } from './correctionEvents.js';

/**
 * A bill or receipt can arrive for a customer who was added on the phone and never uploaded.
 * Returns the id to book it against: the same id if the server knows it, else the single party
 * with that exact name, else a new party created under the phone's id (so retries add nothing).
 * Without a usable name the id is returned unchanged and the caller reports PARTY_NOT_FOUND.
 */
export async function resolvePhoneParty(
  tx: KiranStoreOperations,
  shop: ShopRecord,
  ref: { partyId: string; partyName?: string; role: PartyRole; gstin?: string; stateCode?: string },
  correctionLog?: CorrectionLogStore,
): Promise<string> {
  if (await tx.getParty(shop.id, ref.partyId)) return ref.partyId;

  const name = ref.partyName?.trim();
  if (!name || !isPhonePartyId(ref.partyId)) return ref.partyId;

  const wanted = name.toLowerCase();
  const sameName: Party[] = (await tx.listParties(shop.id)).filter(
    (p) => p.name.trim().toLowerCase() === wanted && (p.role === ref.role || p.role === 'BOTH'),
  );
  // Two people with one name: do not guess whose udhaar this is.
  if (sameName.length === 1) return sameName[0]!.id;

  const party = buildParty(shop, ref.partyId, {
    name,
    role: ref.role,
    ...(ref.gstin ? { gstin: ref.gstin } : {}),
    ...(ref.stateCode ? { stateCode: ref.stateCode } : {}),
  });
  await insertParty(tx, party);
  await logPartyCreatedOnPhone(correctionLog, shop.id, party);
  return party.id;
}
