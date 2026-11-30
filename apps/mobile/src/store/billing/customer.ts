// Customer chips, choice and walk-in rules.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { PaymentMode } from '@kirana/shared';

/**
 * The "+ New customer" chip name to show next to the candidate chips: the spoken name, unless it is
 * blank or equals (case-insensitive) one of the candidate names already offered as chips.
 */
export function newCustomerChipName(
  spokenName: string | null | undefined,
  candidateNames: readonly string[],
): string | null {
  const name = spokenName?.trim();
  if (!name) return null;
  const key = name.toLowerCase();
  return candidateNames.some((c) => c.trim().toLowerCase() === key) ? null : name;
}

/**
 * Make bill asks for a customer first: true when no customer is picked and the shopkeeper
 * has not chosen "Cash (walk-in)". The payment mode does not change the answer; see walkInAllowed.
 */
export function needsCustomerChoice({
  party,
  walkInChosen,
}: {
  party: { id: string } | null;
  walkInChosen: boolean;
  paymentMode: PaymentMode;
}): boolean {
  return party === null && !walkInChosen;
}

/** Udhaar (CREDIT) always needs a named customer, so the walk-in option is not offered for it. */
export function walkInAllowed(paymentMode: PaymentMode): boolean {
  return paymentMode !== 'CREDIT';
}
