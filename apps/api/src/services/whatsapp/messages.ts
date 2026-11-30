import { round2, type InvoiceLineInput, type StockItem } from '@kirana/shared';
import type { DraftBillRecord, DraftLineClarificationMeta } from '../../types.js';
import { formatDraftShortRef } from '../billing.js';
import { formatIndianCurrency, formatIndianNumber } from '../pdf.js';
import type { WhatsappButton, WhatsappListOption } from './transport.js';

/** Rupee amount in the compact draft message (the rest of the bot uses formatIndianCurrency). */
export function compactRupees(amount: number): string {
  return `₹${formatIndianNumber(amount, 2)}`;
}

export function compactPaymentLabel(mode: DraftBillRecord['paymentMode']): string {
  switch (mode) {
    case 'CASH':
      return 'Cash';
    case 'UPI':
      return 'UPI';
    case 'CREDIT':
      return 'Udhaar';
    case 'MIXED':
      return 'Mixed';
    default:
      return String(mode);
  }
}

export function lineAmount(l: InvoiceLineInput): number {
  return l.overrideLineTotal ?? round2(l.qty * l.rate);
}

export function draftSummaryMessage(
  draft: DraftBillRecord,
  estimatedTotalOverride?: number,
  prefixNote?: string,
): { body: string; buttons: WhatsappButton[] } {
  const MAX_ITEM_LINES = 6;
  const refLabel = formatDraftShortRef(draft.shortRef);
  const partyLabel = draft.partyName ?? 'Walk-in';
  const paymentLabel = compactPaymentLabel(draft.paymentMode);

  const total =
    draft.kachaBillResult?.instantGrandTotal ??
    estimatedTotalOverride ??
    round2(draft.lines.reduce((sum, l) => sum + lineAmount(l), 0));

  const bodyLines: string[] = [];
  if (prefixNote) bodyLines.push(prefixNote);
  bodyLines.push(
    `${refLabel ? `Draft ${refLabel}` : 'Draft'} · ${partyLabel} · ${paymentLabel}`,
  );
  if (draft.lines.length === 0) {
    bodyLines.push('No items yet. Swipe-reply with a voice note or text to add items.');
  }
  for (const l of draft.lines.slice(0, MAX_ITEM_LINES)) {
    bodyLines.push(
      `${l.itemName} ${l.qty} ${l.unit} · ${compactRupees(lineAmount(l))}`,
    );
  }
  if (draft.lines.length > MAX_ITEM_LINES) {
    bodyLines.push(`+${draft.lines.length - MAX_ITEM_LINES} more`);
  }
  bodyLines.push(`Total ${compactRupees(total)}`);

  const buttons: WhatsappButton[] = [];
  if (draft.lines.length > 0) {
    buttons.push({ id: `confirm:${draft.id}`, title: 'Make bill' });
  }
  buttons.push({ id: `change:${draft.id}`, title: 'Change' });
  buttons.push({ id: `cancel:${draft.id}`, title: 'Cancel' });

  return { body: bodyLines.join('\n'), buttons };
}

export function draftHeaderParts(
  draft: DraftBillRecord,
  estimatedTotalOverride?: number,
  prefixNote?: string,
): string[] {
  const headerParts: string[] = [];
  if (prefixNote) headerParts.push(prefixNote);
  if (draft.kachaBillResult) {
    headerParts.push(
      `Kacha Bill Instant Total: ${formatIndianCurrency(draft.kachaBillResult.instantGrandTotal)} (${draft.kachaBillResult.lineCount} lines, ${draft.kachaBillResult.resolvedCount} matched, ${draft.kachaBillResult.priceOnlyCount} price-only)`,
    );
  } else {
    headerParts.push(
      `${draft.voucherType === 'PURCHASE' ? 'Purchase' : 'Sales'} Draft (${draft.paymentMode})`,
    );
  }
  if (draft.partyName) {
    headerParts.push(`Party: ${draft.partyName}`);
  }
  if (draft.lines.length > 0) {
    headerParts.push(
      draft.lines
        .map((l, idx) => {
          const amt = lineAmount(l);
          return `${idx + 1}. ${l.itemName} (${l.qty} ${l.unit}) - ${formatIndianCurrency(amt)}`;
        })
        .join('\n'),
    );
  }
  const computedTotal =
    draft.kachaBillResult?.instantGrandTotal ??
    estimatedTotalOverride ??
    round2(draft.lines.reduce((sum, l) => sum + lineAmount(l), 0));
  headerParts.push(`Est. Total: ${formatIndianCurrency(computedTotal)}`);
  return headerParts;
}

export type PromptChoices =
  | { mode: 'buttons'; body: string; buttons: WhatsappButton[]; footer: string }
  | { mode: 'list'; body: string; buttonLabel: string; options: WhatsappListOption[]; footer: string };

export function choicePrompt(
  body: string,
  rows: Array<{ id: string; title: string; description?: string }>,
  listLabel: string,
): PromptChoices {
  const footer = 'Tap to select & save alias';
  if (rows.length <= 3) {
    return {
      mode: 'buttons',
      body,
      buttons: rows.map((r) => ({ id: r.id, title: r.title })),
      footer,
    };
  }
  return {
    mode: 'list',
    body,
    buttonLabel: listLabel,
    options: rows.map((r) => ({
      id: r.id,
      title: r.title,
      ...(r.description !== undefined ? { description: r.description } : {}),
    })),
    footer,
  };
}

export function partyChoicePrompt(
  headerParts: string[],
  rawPartyText: string,
  draftId: string,
  candidates: ReadonlyArray<{ id: string; name: string; phone?: string | null }>,
): PromptChoices {
  const promptBody = `${headerParts.join('\n')}\n\nWhich customer did you mean by "${rawPartyText}"?`;
  return choicePrompt(
    promptBody,
    candidates.map((c) => ({
      id: `pick_party:${draftId}:${c.id}`,
      title: c.name,
      ...(c.phone ? { description: c.phone } : {}),
    })),
    'Select Party',
  );
}

export function itemChoicePrompt(
  headerParts: string[],
  draftId: string,
  pendingLine: DraftLineClarificationMeta,
  candidates: ReadonlyArray<Pick<StockItem, 'id' | 'name' | 'sellingPrice' | 'baseUnit'>>,
): PromptChoices {
  const refLabel =
    pendingLine.itemText ??
    (pendingLine.spokenAmount ? `Rs.${pendingLine.spokenAmount} line` : `Line ${pendingLine.lineIndex + 1}`);
  const promptBody = `${headerParts.join('\n')}\n\nSelect item for "${refLabel}":`;
  return choicePrompt(
    promptBody,
    candidates.map((it) => ({
      id: `pick_item:${draftId}:${pendingLine.lineIndex}:${it.id}`,
      title: it.name,
      description: `${formatIndianCurrency(it.sellingPrice)} / ${it.baseUnit}`,
    })),
    'Select Item',
  );
}
