import type { DraftBillRecord, ShopRecord } from '../../types.js';
import type { WhatsappContext } from './context.js';
import { draftHeaderParts, draftSummaryMessage, itemChoicePrompt, partyChoicePrompt, type PromptChoices } from './messages.js';

const MAX_BOT_MESSAGE_IDS_PER_DRAFT = 20;

/** Remembers the WhatsApp message ids that show a draft, so swipe-replies to them can edit it. */
export async function rememberBotMessageIds(
  wa: WhatsappContext,
  shopId: string,
  draftId: string,
  messageIds: string[],
): Promise<void> {
  if (messageIds.length === 0) return;
  const latest = await wa.ctx.billingService.getDraft(shopId, draftId);
  if (!latest || latest.status === 'FINALIZED') return;
  const merged = [...(latest.botMessageIds ?? []), ...messageIds].slice(
    -MAX_BOT_MESSAGE_IDS_PER_DRAFT,
  );
  await wa.ctx.billingService.updateDraft(shopId, draftId, { botMessageIds: merged });
}

export async function sendChoices(wa: WhatsappContext, to: string, choices: PromptChoices): Promise<{ messageId?: string }> {
  return choices.mode === 'buttons'
    ? wa.transport.sendInteractiveButtons(to, choices.body, choices.buttons, choices.footer)
    : wa.transport.sendInteractiveList(to, choices.body, choices.buttonLabel, choices.options, choices.footer);
}

/**
 * Compact draft message: header with the draft reference, up to 6 item lines, and the total.
 * Buttons: Make bill (confirm), Change (swipe-reply hint), Cancel.
 * Returns the WhatsApp message id(s) and stores them on the draft.
 */
export async function sendDraftSummary(
  wa: WhatsappContext,
  shop: ShopRecord,
  draft: DraftBillRecord,
  to: string,
  estimatedTotalOverride?: number,
  prefixNote?: string,
): Promise<string[]> {
  const { body, buttons } = draftSummaryMessage(draft, estimatedTotalOverride, prefixNote);
  const res = await wa.transport.sendInteractiveButtons(to, body, buttons, shop.name);
  const ids = res.messageId ? [res.messageId] : [];
  await rememberBotMessageIds(wa, shop.id, draft.id, ids);
  return ids;
}

/**
 * Sends the next interactive step for a draft:
 * 1. Party disambiguation buttons (if ambiguous spoken party)
 * 2. Item disambiguation buttons (if ambiguous spoken item or kacha line with hints)
 * 3. Compact draft summary with Make bill / Change / Cancel buttons
 * Message ids of every prompt are stored on the draft (`botMessageIds`).
 */
export async function sendDraftPrompt(
  wa: WhatsappContext,
  shop: ShopRecord,
  draft: DraftBillRecord,
  to: string,
  estimatedTotalOverride?: number,
  prefixNote?: string,
): Promise<void> {
  const headerParts = draftHeaderParts(draft, estimatedTotalOverride, prefixNote);

  // Priority 1: Clarify Party via interactive buttons/list
  const partyCandidateIds = draft.clarificationMeta?.partyCandidateIds ?? [];
  if (!draft.partyId && draft.clarificationMeta?.rawPartyText && partyCandidateIds.length > 0) {
    const allParties = await wa.ctx.repo.listParties(shop.id);
    const partyById = new Map(allParties.map((p) => [p.id, p]));
    const candidates = partyCandidateIds
      .map((id) => partyById.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (candidates.length > 0) {
      const choices = partyChoicePrompt(headerParts, draft.clarificationMeta.rawPartyText, draft.id, candidates);
      const res = await sendChoices(wa, to, choices);
      await rememberBotMessageIds(wa, shop.id, draft.id, res.messageId ? [res.messageId] : []);
      return;
    }
  }

  // Priority 2: Clarify first pending item with candidates
  const pendingLine = (draft.clarificationMeta?.lineClarifications ?? []).find(
    (c) =>
      c.status !== 'AUTO_MATCH' &&
      c.candidateItemIds &&
      c.candidateItemIds.length > 0,
  );
  if (pendingLine && pendingLine.candidateItemIds) {
    const allItems = await wa.ctx.repo.listStockItems(shop.id);
    const itemById = new Map(allItems.map((it) => [it.id, it]));
    const candidates = pendingLine.candidateItemIds
      .map((id) => itemById.get(id))
      .filter((it): it is NonNullable<typeof it> => Boolean(it));

    if (candidates.length > 0) {
      const choices = itemChoicePrompt(headerParts, draft.id, pendingLine, candidates);
      const res = await sendChoices(wa, to, choices);
      await rememberBotMessageIds(wa, shop.id, draft.id, res.messageId ? [res.messageId] : []);
      return;
    }
  }

  // Priority 3: Compact draft summary with Make bill / Change / Cancel
  await sendDraftSummary(wa, shop, draft, to, estimatedTotalOverride, prefixNote);
}
