// Offline quick-order parser: turns a spoken or typed order into cart lines (one pass per clause).
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { analyzeSpokenPack, buildProvisionalInvoiceLine, cleanSpokenItemName, extractSpokenRate, inferPricingFromSpokenAmount, matchCatalogItem, matchParty, parseIndianQuantity } from '@kirana/shared';
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, ClarificationRequest, PartyWithLive, StockItemWithLive } from '../../../types';
import { buildCartLineFromItem, invoiceLineToCartLine } from '../cartLines';
import { aliasToTeach } from '../verification';
import { normalizePartyText, isItemLikeText, partyNameFromClause, resolveQuickOrderParty } from './partyDecision';
import { CREDIT_MODE_RE, UPI_MODE_RE, PAYMENT_ONLY_WORD_RE, OFFLINE_DIMENSION_RE, OFFLINE_WEIGHT_OR_PACK_RE, movePackCountFirst } from './clauseText';
import type { QuickOrderParseResult } from './types';

export function parseQuickOrderText(
  text: string,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[] = [],
): QuickOrderParseResult {
  const lines: CartLine[] = [];
  const clarifications: ClarificationRequest[] = [];
  const unmatchedClauses: string[] = [];
  const partySuggestions: PartyWithLive[] = [];
  let matchedParty: PartyWithLive | undefined;
  let unknownPartyName: string | undefined;

  const paymentMode: PaymentMode | undefined = CREDIT_MODE_RE.test(text)
    ? 'CREDIT'
    : UPI_MODE_RE.test(text)
      ? 'UPI'
      : undefined;

  const splitClauses = text
    .split(/(?:,|\n|\band\b|\baur\b|और)+/i)
    .map((c) => c.trim())
    .filter(Boolean);
  // A rate-only clause ("60 rupees per kg" after "chawal 3 kilo,") prices the clause before it.
  const clauses: string[] = [];
  for (const c of splitClauses) {
    const rateOnly = extractSpokenRate(c);
    if (rateOnly && !rateOnly.remainingText && clauses.length > 0) {
      clauses[clauses.length - 1] = `${clauses[clauses.length - 1]} ${c}`;
    } else {
      clauses.push(c);
    }
  }

  // The spoken item words of the clause being parsed. Saved on each line as spokenText so that
  // Verify can teach the shop's word as an alias (aliasToTeach), as it does for voice lines.
  let spokenItem: string | undefined;
  const pushLine = (line: CartLine) => {
    lines.push(spokenItem && !line.spokenText ? { ...line, spokenText: spokenItem } : line);
  };

  for (const rawClause of clauses) {
    const clause = movePackCountFirst(rawClause);
    spokenItem = undefined;
    const hasDigitsOrQty =
      /\d/.test(clause) ||
      Boolean(parseIndianQuantity(clause)) ||
      Boolean(extractSpokenRate(clause)) ||
      analyzeSpokenPack(clause).hasMeasure;

    // A pure payment-mode clause ("udhaar", "khata mein", "upi") sets paymentMode without
    // creating a bogus provisional item.
    if (!hasDigitsOrQty && (CREDIT_MODE_RE.test(clause) || UPI_MODE_RE.test(clause))) {
      const words = normalizePartyText(clause).split(' ').filter(Boolean);
      if (words.length > 0 && words.every((w) => PAYMENT_ONLY_WORD_RE.test(w))) {
        continue;
      }
    }

    // A customer clause ("for Ramesh", "customer Rahul", "Sharma ji ke naam") is never an item.
    const partyName = !hasDigitsOrQty ? partyNameFromClause(clause, items) : undefined;
    if (partyName) {
      const decision =
        parties.length > 0
          ? resolveQuickOrderParty(clause, partyName, parties)
          : { kind: 'NONE' as const };
      if (decision.kind === 'AUTO') {
        matchedParty ??= decision.party;
        continue;
      }
      if (decision.kind === 'SUGGEST') {
        for (const p of decision.parties) {
          if (partySuggestions.length < 2 && !partySuggestions.some((s) => s.id === p.id)) {
            partySuggestions.push(p);
          }
        }
        continue;
      }
      // Explicit party cue with no matching existing party: offer as unknownPartyName for 1-tap add
      // and do NOT turn it into a provisional new item.
      unknownPartyName ??= partyName;
      continue;
    }

    // Bare customer name without cue ("2 maggi, Ramesh"): if it matches an existing party and
    // does not strongly match a catalog item, suggest the party instead of creating `new_ramesh`.
    if (!hasDigitsOrQty && parties.length > 0 && !isItemLikeText(clause, items)) {
      const barePartyMatch = matchParty(clause, parties, { clarifyThreshold: 0.65 });
      if (barePartyMatch.candidates.length > 0) {
        for (const c of barePartyMatch.candidates.slice(0, 2)) {
          const p = c.item as PartyWithLive;
          if (partySuggestions.length < 2 && !partySuggestions.some((s) => s.id === p.id)) {
            partySuggestions.push(p);
          }
        }
        continue;
      }
    }

    // "one sugar ₹500" / "one sugar bag 5000 rupees": match the item without "one"/"bag" and
    // price it by the amount (or as the item's own Bag/Box pack).
    // A per-unit rate ("kaju 250 gram 1000 rupaye kilo", "cheeni 44 ke bhav se") is a price per
    // unit, not an amount, and is kept out of the item name. The rest of the clause is matched as usual.
    const rate = extractSpokenRate(clause);
    const workClause = rate ? rate.remainingText : clause;
    const amountMatch = rate
      ? null
      : clause.match(
          /(?:₹|rs\.?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:rupees?|rupaye|rupay|rs|₹|रुपये|रुपए)|\s(\d{2,}(?:\.\d+)?)\s*$/i,
        );
    const pack = analyzeSpokenPack(clause);
    if (amountMatch && !pack.hasMeasure) {
      const amount = Number(amountMatch[1] ?? amountMatch[2] ?? amountMatch[3]);
      const name = analyzeSpokenPack(clause.replace(amountMatch[0], ' ')).withoutPack;
      spokenItem = name;
      const found = name && amount > 0 ? matchCatalogItem(name, items) : undefined;
      const item = found?.decision === 'AUTO_MATCH' ? (found.bestMatch as StockItemWithLive) : undefined;
      const ownPack = pack.packUnit
        ? item?.alternateUnits?.find((a) => a.unit.toLowerCase() === pack.packUnit!.toLowerCase())
        : undefined;
      if (item && ownPack) {
        pushLine(buildCartLineFromItem(item, { qty: 1, unit: ownPack.unit, rateOverride: amount }));
        continue;
      }
      if (item?.isLooseItem) {
        const line = buildCartLineFromItem(item, { rupeeAmount: amount });
        pushLine(pack.packUnit ? { ...line, needsCheck: true } : line);
        continue;
      }
    }

    // A size ("16 mm area"): the number is part of the name. The quantity is not known, so the line
    // is billed as one and flagged to check.
    if (!amountMatch && !rate && OFFLINE_DIMENSION_RE.test(clause) && !OFFLINE_WEIGHT_OR_PACK_RE.test(clause)) {
      const sizeText = clause.replace(/\s+/g, ' ').trim();
      spokenItem = sizeText;
      const sized = buildProvisionalInvoiceLine({ spokenName: sizeText, qty: 1 });
      pushLine({ ...invoiceLineToCartLine(sized, { isNewItem: true }), needsCheck: true });
      continue;
    }

    const parsedQty = parseIndianQuantity(workClause);
    const itemQuery = parsedQty?.remainingText?.trim() || workClause;
    spokenItem = itemQuery;
    // Match the name as said first ("7 up"); only strip numbers/units/rate words if that fails.
    const asSaid = matchCatalogItem(itemQuery, items);
    const itemMatch =
      asSaid.decision === 'AUTO_MATCH' ? asSaid : matchCatalogItem(cleanSpokenItemName(itemQuery), items);
    const rateOverride = rate?.rate;
    // A rate with no quantity: one unit at that rate, flagged for the owner to check.
    const rateNeedsCheck = Boolean(rate) && !(parsedQty && parsedQty.qty > 0);

    if (itemMatch.decision === 'UNKNOWN') {
      // A bare trailing amount ("kaju 200") is a rupee total, as the server reads a spoken amount.
      const bareAmount =
        amountMatch && !pack.hasMeasure && amountMatch[3] ? Number(amountMatch[3]) : undefined;
      const amountOnly = bareAmount ? clause.replace(amountMatch![0], ' ') : undefined;
      const spokenName = cleanSpokenItemName(
        (amountOnly ?? (parsedQty?.rupeeAmount ? parsedQty.remainingText : itemQuery)).trim(),
      );
      if (!/[\p{L}]/u.test(spokenName)) {
        unmatchedClauses.push(clause);
        continue;
      }
      spokenItem = spokenName;
      const spokenAmount = bareAmount ?? parsedQty?.rupeeAmount;
      // Never drop a heard item: bill it as a new item and let the owner fix it later.
      const provisional = buildProvisionalInvoiceLine({
        spokenName,
        ...(spokenAmount
          ? { spokenAmount }
          : parsedQty && parsedQty.qty > 0
            ? { qty: parsedQty.qty, unit: parsedQty.rawUnit ? parsedQty.unit : undefined }
            : {}),
        ...(rateOverride !== undefined
          ? { unitRate: rateOverride, unit: rate?.perUnit ?? (parsedQty?.rawUnit ? parsedQty.unit : undefined) }
          : {}),
      });
      pushLine(invoiceLineToCartLine(provisional, { isNewItem: true }));
      continue;
    }

    if (itemMatch.decision === 'CLARIFY' && itemMatch.candidates.length > 0) {
      clarifications.push({
        kind: 'ITEM',
        spokenQuery: itemQuery,
        choices: itemMatch.candidates.map((c) => ({
          id: c.item.id,
          title: c.item.name,
          subtitle: `₹${c.item.sellingPrice}/${c.item.baseUnit}`,
        })),
      });
      continue;
    }

    const matchedItem = itemMatch.bestMatch as StockItemWithLive;

    // Rupee-based order ("₹50 ki cheeni", "220 rs lux")
    if (parsedQty?.rupeeAmount && parsedQty.rupeeAmount > 0) {
      if (matchedItem.isLooseItem) {
        pushLine(
          buildCartLineFromItem(matchedItem, { rupeeAmount: parsedQty.rupeeAmount }),
        );
      } else {
        const inferred = inferPricingFromSpokenAmount({
          item: matchedItem,
          spokenAmount: parsedQty.rupeeAmount,
        });
        if (inferred.selected) {
          pushLine(
            buildCartLineFromItem(matchedItem, {
              qty: inferred.selected.qty,
              unit: inferred.selected.unit,
              rateOverride: inferred.selected.effectiveRate,
            }),
          );
        } else {
          pushLine(
            buildCartLineFromItem(matchedItem, {
              qty: 1,
              unit: matchedItem.baseUnit,
              rateOverride: parsedQty.rupeeAmount,
            }),
          );
        }
      }
      continue;
    }

    // Quantity + optional unit ("2 forchun tel", "1 box lux", "500 gm cheeni")
    const qty = parsedQty && parsedQty.qty > 0 ? parsedQty.qty : 1;
    const candidateUnit = parsedQty?.rawUnit ?? parsedQty?.unit;

    if (candidateUnit) {
      try {
        const line = buildCartLineFromItem(matchedItem, {
          qty: parsedQty?.rawQty ?? qty,
          unit: candidateUnit,
          ...(rateOverride !== undefined ? { rateOverride } : {}),
        });
        pushLine(rateNeedsCheck ? { ...line, needsCheck: true } : line);
        continue;
      } catch {
        // Fallback to item's base unit with canonical converted qty
      }
    }

    const fallbackLine = buildCartLineFromItem(matchedItem, {
      qty,
      unit: matchedItem.baseUnit,
      ...(rateOverride !== undefined ? { rateOverride } : {}),
    });
    pushLine(rateNeedsCheck ? { ...fallbackLine, needsCheck: true } : fallbackLine);
  }

  return {
    lines,
    matchedParty,
    partySuggestions,
    ...(unknownPartyName && !matchedParty && partySuggestions.length === 0
      ? { unknownPartyName }
      : {}),
    ...(paymentMode ? { paymentMode } : {}),
    clarifications,
    unmatchedClauses,
  };
}
