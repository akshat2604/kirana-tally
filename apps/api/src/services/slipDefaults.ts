import {
  robustPriceStats,
  type PaymentMode,
  type PriceObservation,
} from '@kirana/shared';

/**
 * Defaults for kacha slips and dictated bills that become drafts in a batch: which rate to
 * suggest for a line with no rate, how the bill was paid, and which date it carries.
 * Pure functions; the route supplies the observations and the parsed slip.
 */

const MIN_USUAL_SAMPLES = 3;
const CUSTOMER_SAMPLES = 5;
/** India Standard Time is UTC+05:30 with no daylight saving. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface RateSuggestion {
  ratePaise: number;
  source: 'CUSTOMER' | 'USUAL';
}

/**
 * Suggested selling rate (base unit, paise) for a line that has no rate. The customer's own
 * recent rate wins (median of their last 5 matching sales); otherwise the usual rate (median of
 * at least 3 matching sales); otherwise nothing is suggested.
 */
export function suggestLineRate(
  q: { itemId: string; unit: string; partyId?: string },
  observations: PriceObservation[],
): RateSuggestion | undefined {
  const unit = q.unit.trim().toLowerCase();
  const matching = observations.filter((o) => o.itemId === q.itemId && o.unit === unit);

  if (q.partyId) {
    const mine = matching
      .filter((o) => o.partyId === q.partyId)
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
      .slice(0, CUSTOMER_SAMPLES);
    if (mine.length >= 1) {
      return {
        ratePaise: robustPriceStats(mine.map((o) => o.ratePaise)).medianPaise,
        source: 'CUSTOMER',
      };
    }
  }

  if (matching.length >= MIN_USUAL_SAMPLES) {
    return {
      ratePaise: robustPriceStats(matching.map((o) => o.ratePaise)).medianPaise,
      source: 'USUAL',
    };
  }
  return undefined;
}

export type PaymentDecisionSource = 'SLIP' | 'HISTORY' | 'DEFAULT';

/**
 * CASH or CREDIT for a new bill. A written cue on the slip wins. Otherwise: no customer means
 * CASH; a customer whose Tally sales were on a named ledger (credit) means CREDIT; anyone else
 * defaults to CASH.
 */
export function decidePaymentMode(input: {
  slipCue?: 'PAID' | 'CREDIT';
  partyId?: string;
  /** The party's past observations (any source); only TALLY_SALE rows carry the ledger signal. */
  history: PriceObservation[];
}): { mode: PaymentMode; source: PaymentDecisionSource } {
  if (input.slipCue === 'PAID') return { mode: 'CASH', source: 'SLIP' };
  if (input.slipCue === 'CREDIT') return { mode: 'CREDIT', source: 'SLIP' };
  if (!input.partyId) return { mode: 'CASH', source: 'HISTORY' };

  const onCreditInTally = input.history.some(
    (o) => o.source === 'TALLY_SALE' && o.partyId === input.partyId,
  );
  if (onCreditInTally) return { mode: 'CREDIT', source: 'HISTORY' };
  return { mode: 'CASH', source: 'DEFAULT' };
}

/**
 * Bill date: the date written on the slip when one was read, else the calendar day (IST) of the
 * capture. Returns YYYY-MM-DD.
 */
export function slipInvoiceDate(slipDate: string | undefined | null, capturedAt: string): string {
  if (slipDate && ISO_DATE_RE.test(slipDate)) return slipDate;
  const parsed = Date.parse(capturedAt);
  const base = Number.isNaN(parsed) ? Date.now() : parsed;
  return new Date(base + IST_OFFSET_MS).toISOString().slice(0, 10);
}
