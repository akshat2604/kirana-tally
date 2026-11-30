import { consolidateLineActions } from '../corrections.js';
import type { PostProcessState } from './context.js';

/** Cross-line stage: a later spoken correction ("nahi, 3 kilo") replaces an earlier line. */
export function consolidateCorrections(
  state: PostProcessState,
): ReturnType<typeof consolidateLineActions> {
  return consolidateLineActions(state.resolutions);
}

/** Cross-line stage: a customer named in a line (not as an item) is reported as the detected party. */
export function attachDetectedParty(
  consolidated: ReturnType<typeof consolidateLineActions>,
  state: PostProcessState,
): ReturnType<typeof consolidateLineActions> & { detectedPartyText?: string } {
  return state.detectedPartyText
    ? { ...consolidated, detectedPartyText: state.detectedPartyText }
    : consolidated;
}
