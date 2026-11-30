import { recordCorrection, type CorrectionLogStore } from './correctionLog.js';

/**
 * Typed helpers that write one correction-log event per kind. Routes and services call these
 * at small call sites; each one is a no-op when logging is off and never throws.
 */

interface Named {
  id: string;
  name: string;
}

type Log = CorrectionLogStore | undefined;

export function logPartyMerged(log: Log, shopId: string, kept: Named, duplicate: Named): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'PARTY_MERGED',
      entity: { type: 'party', id: kept.id },
      before: [
        { id: kept.id, name: kept.name },
        { id: duplicate.id, name: duplicate.name },
      ],
      after: { keptId: kept.id },
    },
  );
}

/** Pair is stored as sorted ids so A/B order does not matter. */
export function logPartyNotDuplicate(log: Log, shopId: string, partyIdA: string, partyIdB: string): Promise<void> {
  const [first, second] = partyIdA < partyIdB ? [partyIdA, partyIdB] : [partyIdB, partyIdA];
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'PARTY_NOT_DUPLICATE',
      entity: { type: 'party_pair', id: `${first}|${second}` },
      before: null,
      after: { partyIdA: first, partyIdB: second },
    },
  );
}

export function logPartyRenamed(log: Log, shopId: string, partyId: string, before: string, after: string): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    { shopId, kind: 'PARTY_RENAMED', entity: { type: 'party', id: partyId }, before, after },
  );
}

export function logPartyAliasAdded(
  log: Log,
  shopId: string,
  partyId: string,
  beforeAliases: readonly string[],
  afterAliases: readonly string[],
  alias: string,
): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'PARTY_ALIAS_ADDED',
      entity: { type: 'party', id: partyId },
      before: [...beforeAliases],
      after: [...afterAliases],
      context: { alias },
    },
  );
}

export function logPartyCreatedOnPhone(log: Log, shopId: string, party: Named): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'PARTY_CREATED_ON_PHONE',
      entity: { type: 'party', id: party.id },
      before: null,
      after: { id: party.id, name: party.name },
    },
  );
}

export function logItemCreatedAtCounter(log: Log, shopId: string, item: Named, context?: unknown): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'ITEM_CREATED_AT_COUNTER',
      entity: { type: 'item', id: item.id },
      before: null,
      after: { id: item.id, name: item.name },
      ...(context !== undefined ? { context } : {}),
    },
  );
}

export function logItemRenamed(log: Log, shopId: string, itemId: string, before: string, after: string): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    { shopId, kind: 'ITEM_RENAMED', entity: { type: 'item', id: itemId }, before, after },
  );
}

export function logItemMerged(log: Log, shopId: string, kept: Named, duplicate: Named): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'ITEM_MERGED',
      entity: { type: 'item', id: kept.id },
      before: [
        { id: kept.id, name: kept.name },
        { id: duplicate.id, name: duplicate.name },
      ],
      after: { keptId: kept.id },
    },
  );
}

export function logItemAliasAdded(
  log: Log,
  shopId: string,
  itemId: string,
  beforeAliases: readonly string[],
  afterAliases: readonly string[],
  alias: string,
  source?: string,
): Promise<void> {
  return recordCorrection(
    { correctionLog: log },
    {
      shopId,
      kind: 'ITEM_ALIAS_ADDED',
      entity: { type: 'item', id: itemId },
      before: [...beforeAliases],
      after: [...afterAliases],
      context: { alias, source: source ?? 'MANUAL' },
    },
  );
}
