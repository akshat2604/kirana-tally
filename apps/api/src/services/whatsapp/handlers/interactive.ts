import { inferPricingFromSpokenAmount, resolveUnitPrice, round2, toBaseUnits, type DraftBillStatus, type InvoiceLineInput, type StockItem } from '@kirana/shared';
import { AppError, type DraftClarificationMeta, type DraftLineClarificationMeta, type ShopRecord } from '../../../types.js';
import { formatIndianCurrency, generateThermalReceiptPdf } from '../../pdf.js';
import type { WhatsappContext } from '../context.js';
import type { WhatsappHandledEvent } from '../payload.js';
import { sendDraftPrompt } from '../send.js';

export async function handleInteractiveReply(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  replyId: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const parts = replyId.split(':');
  const action = parts[0];

  if (action === 'pick_party' && parts.length >= 3) {
    const draftId = parts[1];
    const partyId = parts.slice(2).join(':');
    return handlePickParty(wa, shop, from, draftId, partyId, messageId);
  }

  if (action === 'pick_item' && parts.length >= 4) {
    const draftId = parts[1];
    const lineIdx = Number.parseInt(parts[2], 10);
    const itemId = parts.slice(3).join(':');
    return handlePickItem(wa, shop, from, draftId, lineIdx, itemId, messageId);
  }

  if (action === 'confirm' && parts.length >= 2) {
    const draftId = parts.slice(1).join(':');
    return handleConfirmDraft(wa, shop, from, draftId, messageId);
  }

  if (action === 'cancel' && parts.length >= 2) {
    const draftId = parts.slice(1).join(':');
    return handleCancelDraft(wa, shop, from, draftId, messageId);
  }

  if (action === 'change' && parts.length >= 2) {
    await wa.transport.sendText(
      from,
      'To change this bill, swipe-reply to the draft message with a voice note or text. Examples: "cheeni 3 kilo kar do", "maggi hata do", "Fortune oil 2 aur dal do".',
    );
    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'CHANGE_HINT',
      draftId: parts.slice(1).join(':'),
    };
  }

  await wa.transport.sendText(
    from,
    'Sorry, I did not recognize that button action. Please send a new voice note or photo.',
  );
  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'UNSUPPORTED',
  };
}

export async function handlePickParty(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  draftId: string,
  partyId: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const draft = await wa.ctx.billingService.getDraft(shop.id, draftId);
  if (!draft) {
    await wa.transport.sendText(from, 'Draft not found.');
    return { messageId, from, shopId: shop.id, action: 'PICK_PARTY', draftId };
  }
  if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
    await wa.transport.sendText(
      from,
      `Draft is already ${draft.status.toLowerCase()}.`,
    );
    return { messageId, from, shopId: shop.id, action: 'ALREADY_FINALIZED', draftId };
  }

  const party = await wa.ctx.catalogService.getParty(shop.id, partyId);
  const spokenPhrase = draft.clarificationMeta?.rawPartyText?.trim();
  let learnedAlias:
    | { entityType: 'PARTY'; entityId: string; alias: string }
    | undefined;

  if (spokenPhrase) {
    await wa.ctx.catalogService.addPartyAlias(shop.id, party.id, spokenPhrase);
    learnedAlias = { entityType: 'PARTY', entityId: party.id, alias: spokenPhrase };
  }

  const remainingLines = (draft.clarificationMeta?.lineClarifications ?? []).filter(
    (l) => l.status !== 'AUTO_MATCH',
  );
  const nextMeta: DraftClarificationMeta = {
    ...(remainingLines.length > 0 ? { lineClarifications: remainingLines } : {}),
  };
  const nextStatus: DraftBillStatus =
    remainingLines.length > 0 || (draft.kachaBillResult && !draft.kachaBillResult.isGstReady)
      ? 'PENDING_CLARIFICATION'
      : draft.lines.length > 0
        ? 'READY'
        : 'DRAFT';

  const updatedDraft = await wa.ctx.billingService.updateDraft(shop.id, draftId, {
    partyId: party.id,
    partyName: party.name,
    partyGstin: party.gstin ?? null,
    partyStateCode: party.stateCode ?? null,
    clarificationMeta: nextMeta,
    status: nextStatus,
  });

  const aliasNote = spokenPhrase
    ? `Saved "${spokenPhrase}" -> ${party.name} in Dukaan Dictionary.`
    : `Selected party: ${party.name}.`;

  await sendDraftPrompt(wa, shop, updatedDraft, from, undefined, aliasNote);

  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'PICK_PARTY',
    draftId,
    ...(learnedAlias ? { learnedAlias } : {}),
  };
}

export function buildResolvedLineForPickedItem(
  item: StockItem,
  meta: DraftLineClarificationMeta,
): InvoiceLineInput {
  if (meta.spokenAmount !== undefined && meta.qty === undefined) {
    const pricing = inferPricingFromSpokenAmount({
      item,
      spokenAmount: meta.spokenAmount,
      hintedUnit: meta.unit,
    });
    if (pricing.selected) {
      const sel = pricing.selected;
      const isLoose = sel.kind === 'LOOSE_WEIGHT_RUPEE_BILLING';
      const rate = isLoose ? sel.referenceRate : sel.effectiveRate;
      const needsOverride = isLoose || round2(sel.qty * rate) !== sel.total;
      return {
        itemId: item.id,
        itemName: item.name,
        tallyItemName: item.tallyName,
        ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
        qty: sel.qty,
        unit: sel.unit,
        conversionFactor: sel.conversionFactor,
        baseUnit: item.baseUnit,
        baseQty: sel.baseQty,
        rate: round2(rate),
        isTaxInclusive: item.isTaxInclusive,
        gstSlab: item.gstSlab,
        ...(needsOverride ? { overrideLineTotal: sel.total } : {}),
      };
    }
    return {
      itemId: item.id,
      itemName: item.name,
      tallyItemName: item.tallyName,
      ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
      qty: 1,
      unit: item.baseUnit,
      conversionFactor: 1,
      baseUnit: item.baseUnit,
      baseQty: 1,
      rate: round2(meta.spokenAmount),
      isTaxInclusive: item.isTaxInclusive,
      gstSlab: item.gstSlab,
      overrideLineTotal: round2(meta.spokenAmount),
    };
  }

  const qty = meta.qty && meta.qty > 0 ? meta.qty : 1;
  let conv = toBaseUnits(qty, item.baseUnit, item);
  if (meta.unit) {
    try {
      conv = toBaseUnits(qty, meta.unit, item);
    } catch {
      // Fallback to base unit
    }
  }
  const resolvedPrice = resolveUnitPrice(item, conv.unit);
  const rate =
    meta.spokenAmount !== undefined
      ? round2(meta.spokenAmount / conv.qty)
      : resolvedPrice.catalogPrice > 0
        ? resolvedPrice.catalogPrice
        : resolvedPrice.referencePrice;

  return {
    itemId: item.id,
    itemName: item.name,
    tallyItemName: item.tallyName,
    ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
    qty: conv.qty,
    unit: conv.unit,
    conversionFactor: conv.conversionFactor,
    baseUnit: item.baseUnit,
    baseQty: conv.baseQty,
    rate: round2(rate),
    isTaxInclusive: item.isTaxInclusive,
    gstSlab: item.gstSlab,
  };
}

export async function handlePickItem(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  draftId: string,
  lineIdx: number,
  itemId: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  const draft = await wa.ctx.billingService.getDraft(shop.id, draftId);
  if (!draft) {
    await wa.transport.sendText(from, 'Draft not found.');
    return { messageId, from, shopId: shop.id, action: 'PICK_ITEM', draftId };
  }
  if (draft.status === 'FINALIZED' || draft.status === 'CANCELLED') {
    await wa.transport.sendText(
      from,
      `Draft is already ${draft.status.toLowerCase()}.`,
    );
    return { messageId, from, shopId: shop.id, action: 'ALREADY_FINALIZED', draftId };
  }

  const item = await wa.ctx.catalogService.getItem(shop.id, itemId);
  const lineClarifications = [...(draft.clarificationMeta?.lineClarifications ?? [])];
  const targetIdx = lineClarifications.findIndex((c) => c.lineIndex === lineIdx);
  const targetMeta: DraftLineClarificationMeta =
    targetIdx >= 0
      ? lineClarifications[targetIdx]
      : { lineIndex: lineIdx, status: 'CLARIFY' };

  const spokenPhrase = targetMeta.itemText?.trim();
  let learnedAlias:
    | { entityType: 'ITEM'; entityId: string; alias: string }
    | undefined;

  if (spokenPhrase) {
    await wa.ctx.catalogService.addItemAlias(shop.id, item.id, spokenPhrase);
    learnedAlias = { entityType: 'ITEM', entityId: item.id, alias: spokenPhrase };
  }

  const resolvedLine = buildResolvedLineForPickedItem(item, targetMeta);
  const updatedLines = [...draft.lines, resolvedLine];

  const remainingClarifications = lineClarifications.filter(
    (c) => c.lineIndex !== lineIdx && c.status !== 'AUTO_MATCH',
  );
  const hasPendingParty = Boolean(
    draft.clarificationMeta?.rawPartyText && !draft.partyId,
  );

  const nextMeta: DraftClarificationMeta = {
    ...(hasPendingParty && draft.clarificationMeta?.rawPartyText
      ? {
          rawPartyText: draft.clarificationMeta.rawPartyText,
          partyCandidateIds: draft.clarificationMeta.partyCandidateIds,
        }
      : {}),
    ...(remainingClarifications.length > 0
      ? { lineClarifications: remainingClarifications }
      : {}),
  };

  const nextStatus: DraftBillStatus =
    hasPendingParty || remainingClarifications.length > 0
      ? 'PENDING_CLARIFICATION'
      : 'READY';

  const updatedDraft = await wa.ctx.billingService.updateDraft(shop.id, draftId, {
    lines: updatedLines,
    clarificationMeta: nextMeta,
    status: nextStatus,
  });

  const aliasNote = spokenPhrase
    ? `Saved "${spokenPhrase}" -> ${item.name} in Dukaan Dictionary.`
    : `Added ${item.name}.`;

  await sendDraftPrompt(wa, shop, updatedDraft, from, undefined, aliasNote);

  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'PICK_ITEM',
    draftId,
    ...(learnedAlias ? { learnedAlias } : {}),
  };
}

export async function handleConfirmDraft(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  draftId: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  try {
    const result = await wa.ctx.billingService.confirmDraft(shop.id, draftId, {
      channel: 'WHATSAPP_BOT',
      clientEventId: `wa_confirm_${draftId}`,
    });

    if (!result.invoice) {
      // Every line was a kacha line: stock and udhaar are recorded, but no GST bill exists.
      await wa.transport.sendText(
        from,
        'Recorded as a kacha (not on bill) sale. No GST bill was made.',
      );
      return {
        messageId,
        from,
        shopId: shop.id,
        action: result.alreadyFinalized ? 'ALREADY_FINALIZED' : 'CONFIRM_DRAFT',
        draftId,
      };
    }

    if (result.alreadyFinalized) {
      await wa.transport.sendText(
        from,
        `Bill already finalized as ${result.invoice.invoiceNumber} (${formatIndianCurrency(result.invoice.grandTotal)}).`,
      );
      return {
        messageId,
        from,
        shopId: shop.id,
        action: 'ALREADY_FINALIZED',
        draftId,
        invoiceId: result.invoice.id,
        invoiceNumber: result.invoice.invoiceNumber,
      };
    }

    const invoice = result.invoice;
    const pdfBuffer = await generateThermalReceiptPdf(shop, invoice);
    const safeFile = `${invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '-')}.pdf`;
    const caption = `Pakka Bill ${invoice.invoiceNumber} | ${invoice.partyName} | Total: ${formatIndianCurrency(invoice.grandTotal)} (${invoice.paymentMode})`;

    await wa.transport.sendDocument(from, pdfBuffer, safeFile, caption);

    return {
      messageId,
      from,
      shopId: shop.id,
      action: 'CONFIRM_DRAFT',
      draftId,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
    };
  } catch (err) {
    if (err instanceof AppError && err.code === 'DRAFT_NEEDS_VERIFICATION') {
      const checks = Array.isArray(err.details?.['checks'])
        ? (err.details['checks'] as string[])
        : [];
      await wa.transport.sendText(
        from,
        [
          'Not billed yet. Please check first:',
          ...checks.map((c) => `• ${c}`),
          'Answer the questions above, or open Kiran → Orders → Edit in Cart to verify.',
        ].join('\n'),
      );
      return { messageId, from, shopId: shop.id, action: 'NEEDS_VERIFICATION', draftId };
    }
    if (err instanceof AppError && err.statusCode === 409) {
      const existingInvoice = err.details?.['invoice'] as
        | { id?: string; invoiceNumber?: string; grandTotal?: number }
        | undefined;
      const existingId =
        existingInvoice?.id ??
        (typeof err.details?.['invoiceId'] === 'string'
          ? err.details['invoiceId']
          : undefined);
      const existingNo = existingInvoice?.invoiceNumber;
      const msgText = existingNo
        ? `Bill already finalized as ${existingNo}${
            existingInvoice?.grandTotal !== undefined
              ? ` (${formatIndianCurrency(existingInvoice.grandTotal)})`
              : ''
          }.`
        : 'This draft was already finalized or cancelled in Kiran.';

      await wa.transport.sendText(from, msgText);
      return {
        messageId,
        from,
        shopId: shop.id,
        action: 'ALREADY_FINALIZED',
        draftId,
        ...(existingId ? { invoiceId: existingId } : {}),
        ...(existingNo ? { invoiceNumber: existingNo } : {}),
      };
    }
    throw err;
  }
}

export async function handleCancelDraft(
  wa: WhatsappContext,
  shop: ShopRecord,
  from: string,
  draftId: string,
  messageId?: string,
): Promise<WhatsappHandledEvent> {
  try {
    await wa.ctx.billingService.deleteDraft(shop.id, draftId);
    await wa.transport.sendText(from, 'Draft cancelled.');
  } catch (err) {
    if (err instanceof AppError && (err.statusCode === 404 || err.statusCode === 409)) {
      await wa.transport.sendText(from, err.message);
    } else {
      throw err;
    }
  }
  return {
    messageId,
    from,
    shopId: shop.id,
    action: 'CANCEL_DRAFT',
    draftId,
  };
}
