// Result shape of the offline quick-order parser.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, ClarificationRequest, PartyWithLive } from '../../../types';

export interface QuickOrderParseResult {
  lines: CartLine[];
  /** Customer set automatically: a cue word ("khata", "ji", ...) or an exact name, and a strong match. */
  matchedParty?: PartyWithLive;
  /** Customers the speaker may mean (max 2). Shown as tappable chips; never set automatically. */
  partySuggestions: PartyWithLive[];
  /** Clean customer name extracted from an explicit party cue when no existing party matched. */
  unknownPartyName?: string;
  /** Payment mode detected from utterance keywords (CREDIT or UPI). */
  paymentMode?: PaymentMode;
  clarifications: ClarificationRequest[];
  unmatchedClauses: string[];
}

export type QuickOrderResult = QuickOrderParseResult;
