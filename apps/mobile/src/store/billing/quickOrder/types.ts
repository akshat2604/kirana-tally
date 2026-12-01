// Result shape of the offline quick-order parser.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, ClarificationRequest, PartyWithLive } from '../../../types';

export interface QuickOrderParseResult {
  /** New lines to add to the cart (corrections inside the order already applied). */
  lines: CartLine[];
  /** Corrections ("maggi 5 kar do") for items already in the cart: replace that cart line. */
  cartSets?: CartLine[];
  /** Item ids to take out of the cart ("atta hata do"). */
  cartRemovals?: string[];
  /** Customer set automatically: a cue word ("khata", "ji", ...) or an exact name, and a strong match. */
  matchedParty?: PartyWithLive;
  /** Customers the speaker may mean (look-alikes of 0.6 or more). Tappable chips; never set automatically. */
  partySuggestions: PartyWithLive[];
  /** Clean customer name extracted from an explicit party cue when no existing party matched. */
  unknownPartyName?: string;
  /** Payment mode detected from utterance keywords (CREDIT or UPI). */
  paymentMode?: PaymentMode;
  clarifications: ClarificationRequest[];
  unmatchedClauses: string[];
}

export type QuickOrderResult = QuickOrderParseResult;
