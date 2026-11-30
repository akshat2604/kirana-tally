// Device role guard: read-only staff cannot write.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { DeviceRole } from '../../types';

// ---------------------------------------------------------------------------
// Read-Only Staff Role Guard
// ---------------------------------------------------------------------------

export class ReadOnlyStaffError extends Error {
  readonly code = 'READ_ONLY_FORBIDDEN';

  constructor(
    message = 'Read-Only Staff devices cannot create or modify bills, stock, drafts, or khata.',
  ) {
    super(message);
    this.name = 'ReadOnlyStaffError';
  }
}

/**
 * Returns true only for the shop's single Primary Counter device.
 * Unlimited Read-Only Staff devices may search stock, prices, and udhaar balances
 * but are strictly prevented from writing or confirming bills.
 */
export function canWrite(role: DeviceRole | null | undefined): boolean {
  return role === 'PRIMARY_COUNTER';
}

export function assertCanWrite(role: DeviceRole | null | undefined): void {
  if (!canWrite(role)) {
    throw new ReadOnlyStaffError();
  }
}
