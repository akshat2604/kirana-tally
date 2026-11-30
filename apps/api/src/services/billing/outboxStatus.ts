/**
 * Tally outbox status for a finalized bill or receipt written on the counter path. Practice mode
 * (tallySendEnabled not true) keeps the row but never sends it to TallyPrime.
 */
export function outboxStatusForShop(shop: { tallySendEnabled?: boolean }): 'PENDING' | 'HELD_PRACTICE' {
  return shop.tallySendEnabled === true ? 'PENDING' : 'HELD_PRACTICE';
}

/** Stock/party ledger clientEventId for a kacha part of a counter sync item (distinct from the invoice id). */
export function kachaLedgerEventId(clientEventId: string): string {
  return `kacha:${clientEventId}`;
}
