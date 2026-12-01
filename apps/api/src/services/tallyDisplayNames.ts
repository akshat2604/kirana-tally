import { cleanTallyDisplayName } from '@kirana/tally-xml';
import type { KiranRepository } from '../db/repository.js';

export interface DisplayNameChange {
  kind: 'PARTY' | 'ITEM';
  id: string;
  tallyName: string;
  from: string;
  to: string;
}

/**
 * Cleans the shown names of a shop's Tally-imported customers and items ("X..Anil Ji" ->
 * "Anil Ji", "ANMOL TEA 200GM." -> "ANMOL TEA 200GM"). Only rows whose name is still the raw
 * Tally name are touched, so an owner's rename always wins. `tallyName` is never changed:
 * Tally export and import match ledgers and stock items by it. Safe to run again.
 */
export async function cleanTallyDisplayNames(
  repo: KiranRepository,
  shopId: string,
  options: { apply: boolean },
): Promise<DisplayNameChange[]> {
  const changes: DisplayNameChange[] = [];

  for (const party of await repo.listParties(shopId)) {
    if (party.name !== party.tallyName) continue;
    const to = cleanTallyDisplayName(party.name);
    if (to === party.name) continue;
    changes.push({ kind: 'PARTY', id: party.id, tallyName: party.tallyName, from: party.name, to });
    if (options.apply) await repo.upsertParty({ ...party, name: to });
  }

  for (const item of await repo.listStockItems(shopId)) {
    if (item.name !== item.tallyName) continue;
    const to = cleanTallyDisplayName(item.name);
    if (to === item.name) continue;
    changes.push({ kind: 'ITEM', id: item.id, tallyName: item.tallyName, from: item.name, to });
    if (options.apply) await repo.upsertStockItem({ ...item, name: to });
  }

  return changes;
}
