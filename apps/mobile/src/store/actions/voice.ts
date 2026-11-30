// Pure voice-order helpers: queueing, party suggestions, rate enrichment, unread words.
import type { KiranApiClient } from '../../services/api';
import type {
  AppPersistedSnapshot,
  CartLine,
  PartyWithLive,
  PendingAiInput,
  StockItemWithLive,
  UnreadNote,
} from '../../types';
import { makeClientId, parseQuickOrderText } from '../billingLogic';
import { firstUnreadPhrase } from '../unreadFirst';

export type ParsedQuickOrder = ReturnType<typeof parseQuickOrderText>;
export type VoiceParseResponse = Awaited<ReturnType<KiranApiClient['parseVoice']>>;
type RateFor = (item: StockItemWithLive) => number | undefined;

/** Typed/phone-parsed lines get the shop's suggested rate when the line has none. */
export function enrichLinesWithSuggestedRate(
  lines: CartLine[],
  items: StockItemWithLive[],
  getRate: RateFor,
): CartLine[] {
  return lines.map((l) => {
    if (l.suggestedRate !== undefined) return l;
    const item = items.find((i) => i.id === l.itemId);
    const sr = item ? getRate(item) : undefined;
    return sr !== undefined ? { ...l, suggestedRate: sr } : l;
  });
}

/** Server voice lines get the shop's suggested rate when the line has none. */
export function enrichVoiceLinesWithSuggestedRate(
  voiceLines: NonNullable<VoiceParseResponse['voiceLines']>,
  items: StockItemWithLive[],
  getRate: RateFor,
): NonNullable<VoiceParseResponse['voiceLines']> {
  return voiceLines.map((v) => {
    if (v.suggestedRate !== undefined || !v.line) return v;
    const item = items.find((i) => i.id === v.line?.itemId);
    const sr = item ? getRate(item) : undefined;
    return sr !== undefined ? { ...v, suggestedRate: sr } : v;
  });
}

/** Up to two known customers the speaker may mean, in the order the server ranked them. */
export function findSuggestedParties(
  suggestions: Array<{ partyId: string }>,
  parties: PartyWithLive[],
): PartyWithLive[] {
  return suggestions
    .map((s) => parties.find((p) => p.id === s.partyId))
    .filter((p): p is PartyWithLive => Boolean(p))
    .slice(0, 2);
}

export type LocalPartyAction =
  | { type: 'SET_PARTY'; party: PartyWithLive }
  | { type: 'SUGGEST'; parties: PartyWithLive[] }
  | { type: 'UNKNOWN_NAME'; name: string }
  | null;

/** What a phone-parsed order says about the customer (never overrides a chosen customer). */
export function decideLocalPartyAction(
  parsed: ParsedQuickOrder,
  hasSelectedParty: boolean,
): LocalPartyAction {
  if (parsed.matchedParty) return { type: 'SET_PARTY', party: parsed.matchedParty };
  if (parsed.partySuggestions.length > 0 && !hasSelectedParty) {
    return { type: 'SUGGEST', parties: parsed.partySuggestions };
  }
  if (parsed.unknownPartyName && !hasSelectedParty) {
    return { type: 'UNKNOWN_NAME', name: parsed.unknownPartyName };
  }
  return null;
}

export type OnlinePartyAction =
  | { type: 'SET_PARTY'; party: PartyWithLive }
  | { type: 'SUGGEST'; parties: PartyWithLive[]; spokenName?: string; names: string[] }
  | { type: 'NEW_NAME'; name: string }
  | null;

/** What a server-parsed recording says about the customer. */
export function decideOnlinePartyAction(
  res: VoiceParseResponse,
  draftPartyId: string | undefined,
  parties: PartyWithLive[],
  hasSelectedParty: boolean,
): OnlinePartyAction {
  if (draftPartyId) {
    const matched = parties.find((p) => p.id === draftPartyId) ?? null;
    return matched ? { type: 'SET_PARTY', party: matched } : null;
  }
  if (res.partySuggestions && res.partySuggestions.length > 0) {
    if (hasSelectedParty) return null;
    const found = findSuggestedParties(res.partySuggestions, parties);
    if (found.length === 0) return null;
    return {
      type: 'SUGGEST',
      parties: found,
      spokenName: res.partySpokenName ?? res.partyRawText,
      names: res.partySuggestions.map((p) => p.partyName),
    };
  }
  const heard = res.partySpokenName ?? res.partyRawText;
  if (heard && !hasSelectedParty) return { type: 'NEW_NAME', name: heard };
  return null;
}

/** Payment mode a recording sets (only credit or UPI change the bill). */
export function resolvedVoicePaymentMode(
  res: VoiceParseResponse,
  draftPaymentMode: string | undefined,
): 'CREDIT' | 'UPI' | undefined {
  const mode = res.paymentMode ?? draftPaymentMode;
  return mode === 'CREDIT' || mode === 'UPI' ? mode : undefined;
}

export function buildQueuedVoiceInput(params: {
  shopId: string;
  text: string;
  audioUri: string | undefined;
  billSession: string;
  /** Mime type of the recording (computed by the caller; the audio file module is React Native only). */
  mimeType?: string;
  now?: Date;
}): PendingAiInput {
  const { shopId, text, audioUri, billSession } = params;
  return {
    id: makeClientId('ai_voice'),
    shopId,
    kind: 'VOICE',
    transcriptText: text,
    fileUri: audioUri,
    ...(audioUri && params.mimeType ? { mimeType: params.mimeType } : {}),
    cartSessionId: billSession,
    createdAt: (params.now ?? new Date()).toISOString(),
    attempts: 0,
  };
}

export function withQueuedAiInput(
  snapshot: AppPersistedSnapshot,
  queued: PendingAiInput,
): AppPersistedSnapshot {
  return { ...snapshot, pendingAiQueue: [...snapshot.pendingAiQueue, queued] };
}

export interface UnreadSplit {
  unreadTexts: string[];
  firstPhrase: string | undefined;
  heardUnread: UnreadNote[];
  unreadCount: number;
}

/** Words no line used: the first phrase becomes a line, the rest "Not understood" rows. */
export function splitUnreadWords(res: VoiceParseResponse): UnreadSplit {
  const unreadTexts = (res.unreadText ?? []).filter((text) => text.trim() !== '');
  const firstPhrase = firstUnreadPhrase(
    res.transcript ?? '',
    unreadTexts,
    (res.voiceLines ?? []).filter((v) => v.line).map((v) => ({ heardText: v.rawText })),
  );
  const heardUnread: UnreadNote[] = unreadTexts
    .filter((text) => text !== firstPhrase)
    .map((text) => ({ id: makeClientId('unread'), text }));
  return { unreadTexts, firstPhrase, heardUnread, unreadCount: unreadTexts.length };
}

/** Appends a recording's voice-log id once. */
export function addVoiceLogId(ids: string[], voiceLogId: string): string[] {
  return ids.includes(voiceLogId) ? ids : [...ids, voiceLogId];
}
