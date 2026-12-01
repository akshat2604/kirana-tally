// Offline quick-order parser: turns a spoken or typed order into cart lines (one pass per clause).
// Stage split of the former single loop body (Phase 4 refactor). Each stage keeps the code of the
// original branch; `continue` in the old loop is `return true` from a stage that handled the clause.
import { analyzeSpokenPack, buildProvisionalInvoiceLine, cleanSpokenItemName, extractSpokenRate, inferPricingFromSpokenAmount, isGenericItemWord, matchCatalogItem, matchParty, parseIndianQuantity, provisionalItemIdFor } from '@kirana/shared';
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, ClarificationRequest, PartyWithLive, StockItemWithLive } from '../../../types';
import { buildCartLineFromItem, invoiceLineToCartLine } from '../cartLines';
import { consolidateQuickOrder, prepareClause, type CorrectionState, type QuickOrderEntry } from './corrections';
import { normalizePartyText, isItemLikeText, partyNameFromClause, resolveQuickOrderParty } from './partyDecision';
import { CREDIT_MODE_RE, UPI_MODE_RE, PAYMENT_ONLY_WORD_RE, OFFLINE_DIMENSION_RE, OFFLINE_WEIGHT_OR_PACK_RE, movePackCountFirst } from './clauseText';
import type { QuickOrderParseResult } from './types';

type ItemMatch = ReturnType<typeof matchCatalogItem>;

/** Facts read from one clause. Pure functions of the clause text, computed once per clause. */
interface ClauseFacts {
  /** The clause after a count after a pack word was moved to the front. */
  clause: string;
  hasDigitsOrQty: boolean;
  rate: ReturnType<typeof extractSpokenRate>;
  workClause: string;
  amountMatch: RegExpMatchArray | null;
  pack: ReturnType<typeof analyzeSpokenPack>;
  parsedQty: ReturnType<typeof parseIndianQuantity>;
  itemQuery: string;
  rateOverride: number | undefined;
  rateNeedsCheck: boolean;
}

/** The one object every quick-order stage reads and writes. */
interface QuickOrderContext {
  readonly items: readonly StockItemWithLive[];
  readonly parties: readonly PartyWithLive[];
  readonly lines: CartLine[];
  readonly clarifications: ClarificationRequest[];
  readonly unmatchedClauses: string[];
  readonly partySuggestions: PartyWithLive[];
  matchedParty: PartyWithLive | undefined;
  unknownPartyName: string | undefined;
  /** The spoken item words of the clause being parsed (saved on each line for Verify). */
  spokenItem: string | undefined;
  facts: ClauseFacts;
}

function analyzeClause(rawClause: string): ClauseFacts {
  const clause = movePackCountFirst(rawClause);
  const hasDigitsOrQty =
    /\d/.test(clause) ||
    Boolean(parseIndianQuantity(clause)) ||
    Boolean(extractSpokenRate(clause)) ||
    analyzeSpokenPack(clause).hasMeasure;
  const rate = extractSpokenRate(clause);
  const workClause = rate ? rate.remainingText : clause;
  // "one sugar ₹500" / "one sugar bag 5000 rupees": match the item without "one"/"bag" and
  // price it by the amount (or as the item's own Bag/Box pack).
  // A per-unit rate ("kaju 250 gram 1000 rupaye kilo", "cheeni 44 ke bhav se") is a price per
  // unit, not an amount, and is kept out of the item name. The rest of the clause is matched as usual.
  const amountMatch = rate
    ? null
    : clause.match(
        /(?:₹|rs\.?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:rupees?|rupaye|rupay|rs|₹|रुपये|रुपए)|\s(\d{2,}(?:\.\d+)?)\s*$/i,
      );
  const pack = analyzeSpokenPack(clause);
  const parsedQty = parseIndianQuantity(workClause);
  const itemQuery = parsedQty?.remainingText?.trim() || workClause;
  // A rate with no quantity: one unit at that rate, flagged for the owner to check.
  const rateNeedsCheck = Boolean(rate) && !(parsedQty && parsedQty.qty > 0);
  return {
    clause,
    hasDigitsOrQty,
    rate,
    workClause,
    amountMatch,
    pack,
    parsedQty,
    itemQuery,
    rateOverride: rate?.rate,
    rateNeedsCheck,
  };
}

/** Splits the order into clauses; a rate-only clause ("60 rupees per kg") joins the clause before it. */
function splitQuickOrderClauses(text: string): string[] {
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
  return clauses;
}

function pushLine(ctx: QuickOrderContext, line: CartLine): void {
  ctx.lines.push(ctx.spokenItem && !line.spokenText ? { ...line, spokenText: ctx.spokenItem } : line);
}

function addPartySuggestions(ctx: QuickOrderContext, parties: readonly PartyWithLive[]): void {
  for (const p of parties) {
    if (!ctx.partySuggestions.some((s) => s.id === p.id)) {
      ctx.partySuggestions.push(p);
    }
  }
}

/** Stage: a pure payment-mode clause ("udhaar", "khata mein", "upi") sets paymentMode and makes no line. */
function isPaymentOnlyClause(facts: ClauseFacts): boolean {
  const { clause, hasDigitsOrQty } = facts;
  if (!hasDigitsOrQty && (CREDIT_MODE_RE.test(clause) || UPI_MODE_RE.test(clause))) {
    const words = normalizePartyText(clause).split(' ').filter(Boolean);
    if (words.length > 0 && words.every((w) => PAYMENT_ONLY_WORD_RE.test(w))) {
      return true;
    }
  }
  return false;
}

/** Stage: a customer clause ("for Ramesh", "customer Rahul", "Sharma ji ke naam") is never an item. */
function handleCustomerClause(ctx: QuickOrderContext): boolean {
  const { clause, hasDigitsOrQty } = ctx.facts;
  const partyName = !hasDigitsOrQty ? partyNameFromClause(clause, ctx.items, ctx.parties) : undefined;
  if (!partyName) return false;
  const decision =
    ctx.parties.length > 0
      ? resolveQuickOrderParty(clause, partyName, ctx.parties, ctx.items)
      : { kind: 'NONE' as const };
  if (decision.kind === 'AUTO') {
    ctx.matchedParty ??= decision.party;
    return true;
  }
  if (decision.kind === 'SUGGEST') {
    addPartySuggestions(ctx, decision.parties);
    return true;
  }
  // Explicit party cue with no matching existing party: offer as unknownPartyName for 1-tap add
  // and do NOT turn it into a provisional new item.
  ctx.unknownPartyName ??= partyName;
  return true;
}

/** Stage: bare customer name without cue ("2 maggi, Ramesh"): suggest the party instead of creating `new_ramesh`. */
function handleBareCustomerName(ctx: QuickOrderContext): boolean {
  const { clause, hasDigitsOrQty } = ctx.facts;
  if (!hasDigitsOrQty && ctx.parties.length > 0 && !isItemLikeText(clause, ctx.items, ctx.parties)) {
    const barePartyMatch = matchParty(clause, ctx.parties, { clarifyThreshold: 0.65 });
    if (barePartyMatch.candidates.length > 0) {
      addPartySuggestions(
        ctx,
        barePartyMatch.candidates.slice(0, 2).map((c) => c.item as PartyWithLive),
      );
      return true;
    }
  }
  return false;
}

/** Stage: "one sugar ₹500" / "one sugar bag 5000 rupees": the item is priced by the spoken amount. */
function handleAmountLine(ctx: QuickOrderContext): boolean {
  const { clause, amountMatch, pack } = ctx.facts;
  if (amountMatch && !pack.hasMeasure) {
    const amount = Number(amountMatch[1] ?? amountMatch[2] ?? amountMatch[3]);
    const name = analyzeSpokenPack(clause.replace(amountMatch[0], ' ')).withoutPack;
    ctx.spokenItem = name;
    const found = name && amount > 0 ? matchCatalogItem(name, ctx.items) : undefined;
    const item = found?.decision === 'AUTO_MATCH' ? (found.bestMatch as StockItemWithLive) : undefined;
    const ownPack = pack.packUnit
      ? item?.alternateUnits?.find((a) => a.unit.toLowerCase() === pack.packUnit!.toLowerCase())
      : undefined;
    if (item && ownPack) {
      pushLine(ctx, buildCartLineFromItem(item, { qty: 1, unit: ownPack.unit, rateOverride: amount }));
      return true;
    }
    if (item?.isLooseItem) {
      const line = buildCartLineFromItem(item, { rupeeAmount: amount });
      pushLine(ctx, pack.packUnit ? { ...line, needsCheck: true } : line);
      return true;
    }
  }
  return false;
}

/** Stage: a size ("16 mm area"): the number is part of the name. The quantity is not known, so the line
 *  is billed as one and flagged to check. */
function handleSizeLine(ctx: QuickOrderContext): boolean {
  const { clause, rate, amountMatch } = ctx.facts;
  if (!amountMatch && !rate && OFFLINE_DIMENSION_RE.test(clause) && !OFFLINE_WEIGHT_OR_PACK_RE.test(clause)) {
    const sizeText = clause.replace(/\s+/g, ' ').trim();
    ctx.spokenItem = sizeText;
    const sized = buildProvisionalInvoiceLine({ spokenName: sizeText, qty: 1 });
    pushLine(ctx, { ...invoiceLineToCartLine(sized, { isNewItem: true }), needsCheck: true });
    return true;
  }
  return false;
}

/** Stage: match the item name. Matches the name as said first ("7 up"); only strips numbers/units/rate words if that fails. */
function matchItemForClause(ctx: QuickOrderContext): ItemMatch {
  const { itemQuery } = ctx.facts;
  ctx.spokenItem = itemQuery;
  const asSaid = matchCatalogItem(itemQuery, ctx.items);
  return asSaid.decision === 'AUTO_MATCH' ? asSaid : matchCatalogItem(cleanSpokenItemName(itemQuery), ctx.items);
}

/** Below this a look-alike is not offered for a bare generic word ("tea"), as on the server. */
const STRONG_GUESS_SCORE = 0.8;

/**
 * A bare generic word ("tea") whose only look-alikes are weak (Fortune Oil via its alias "tel")
 * is a new item, not a question offering the wrong product (owner decision 2026-12-01).
 */
function weakGenericGuessAsUnknown(ctx: QuickOrderContext, itemMatch: ItemMatch): ItemMatch {
  if (itemMatch.decision !== 'CLARIFY') return itemMatch;
  if (!isGenericItemWord(cleanSpokenItemName(ctx.facts.itemQuery))) return itemMatch;
  const top = Math.max(0, ...itemMatch.candidates.map((c) => c.score));
  return top < STRONG_GUESS_SCORE ? { ...itemMatch, decision: 'UNKNOWN', candidates: [] } : itemMatch;
}

/** Stage: an item not in the catalog is billed as a new item (never dropped), or skipped when nothing letter-like is left. */
function handleUnknownItem(ctx: QuickOrderContext, itemMatch: ItemMatch): boolean {
  if (itemMatch.decision === 'UNKNOWN') {
    const { clause, rate, rateOverride, amountMatch, pack, parsedQty, itemQuery } = ctx.facts;
    // A bare trailing amount ("kaju 200") is a rupee total, as the server reads a spoken amount.
    const bareAmount =
      amountMatch && !pack.hasMeasure && amountMatch[3] ? Number(amountMatch[3]) : undefined;
    const amountOnly = bareAmount ? clause.replace(amountMatch![0], ' ') : undefined;
    const spokenName = cleanSpokenItemName(
      (amountOnly ?? (parsedQty?.rupeeAmount ? parsedQty.remainingText : itemQuery)).trim(),
    );
    if (!/[\p{L}]/u.test(spokenName)) {
      ctx.unmatchedClauses.push(clause);
      return true;
    }
    ctx.spokenItem = spokenName;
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
    pushLine(ctx, invoiceLineToCartLine(provisional, { isNewItem: true }));
    return true;
  }
  return false;
}

/** Stage: several catalog items fit the spoken words: the shopkeeper chooses. */
function handleClarifyItem(ctx: QuickOrderContext, itemMatch: ItemMatch): boolean {
  if (itemMatch.decision === 'CLARIFY' && itemMatch.candidates.length > 0) {
    ctx.clarifications.push({
      kind: 'ITEM',
      spokenQuery: ctx.facts.itemQuery,
      choices: itemMatch.candidates.map((c) => ({
        id: c.item.id,
        title: c.item.name,
        subtitle: `₹${c.item.sellingPrice}/${c.item.baseUnit}`,
      })),
    });
    return true;
  }
  return false;
}

/** Stage: rupee-based order ("₹50 ki cheeni", "220 rs lux"). */
function handleRupeeOrder(ctx: QuickOrderContext, matchedItem: StockItemWithLive): boolean {
  const { parsedQty } = ctx.facts;
  if (parsedQty?.rupeeAmount && parsedQty.rupeeAmount > 0) {
    if (matchedItem.isLooseItem) {
      pushLine(
        ctx,
        buildCartLineFromItem(matchedItem, { rupeeAmount: parsedQty.rupeeAmount }),
      );
    } else {
      const inferred = inferPricingFromSpokenAmount({
        item: matchedItem,
        spokenAmount: parsedQty.rupeeAmount,
      });
      if (inferred.selected) {
        pushLine(
          ctx,
          buildCartLineFromItem(matchedItem, {
            qty: inferred.selected.qty,
            unit: inferred.selected.unit,
            rateOverride: inferred.selected.effectiveRate,
          }),
        );
      } else {
        pushLine(
          ctx,
          buildCartLineFromItem(matchedItem, {
            qty: 1,
            unit: matchedItem.baseUnit,
            rateOverride: parsedQty.rupeeAmount,
          }),
        );
      }
    }
    return true;
  }
  return false;
}

/** Stage: quantity + optional unit ("2 forchun tel", "1 box lux", "500 gm cheeni"); always makes a line. */
function handleQuantityLine(ctx: QuickOrderContext, matchedItem: StockItemWithLive): void {
  const { parsedQty, rateOverride, rateNeedsCheck } = ctx.facts;
  const qty = parsedQty && parsedQty.qty > 0 ? parsedQty.qty : 1;
  const candidateUnit = parsedQty?.rawUnit ?? parsedQty?.unit;

  if (candidateUnit) {
    try {
      const line = buildCartLineFromItem(matchedItem, {
        qty: parsedQty?.rawQty ?? qty,
        unit: candidateUnit,
        ...(rateOverride !== undefined ? { rateOverride } : {}),
      });
      pushLine(ctx, rateNeedsCheck ? { ...line, needsCheck: true } : line);
      return;
    } catch {
      // Fallback to item's base unit with canonical converted qty
    }
  }

  const fallbackLine = buildCartLineFromItem(matchedItem, {
    qty,
    unit: matchedItem.baseUnit,
    ...(rateOverride !== undefined ? { rateOverride } : {}),
  });
  pushLine(ctx, rateNeedsCheck ? { ...fallbackLine, needsCheck: true } : fallbackLine);
}

export function parseQuickOrderText(
  text: string,
  items: readonly StockItemWithLive[],
  parties: readonly PartyWithLive[] = [],
): QuickOrderParseResult {
  const ctx: QuickOrderContext = {
    items,
    parties,
    lines: [],
    clarifications: [],
    unmatchedClauses: [],
    partySuggestions: [],
    matchedParty: undefined,
    unknownPartyName: undefined,
    spokenItem: undefined,
    facts: analyzeClause(''),
  };

  const paymentMode: PaymentMode | undefined = CREDIT_MODE_RE.test(text)
    ? 'CREDIT'
    : UPI_MODE_RE.test(text)
      ? 'UPI'
      : undefined;

  // Server text rules (drift item 4): Mewari words, spoken corrections, cross-script duplicates.
  const correctionState: CorrectionState = { pending: false };
  const entries: QuickOrderEntry[] = [];
  let previousItemText: string | undefined;
  for (const rawClause of splitQuickOrderClauses(text)) {
    const prepared = prepareClause(rawClause, correctionState, previousItemText);
    if (!prepared) continue;
    ctx.spokenItem = undefined;
    ctx.facts = analyzeClause(prepared.text);
    if (prepared.action === 'REMOVE') {
      entries.push({ kind: 'remove', itemId: removalTargetId(ctx) });
      continue;
    }
    const before = ctx.lines.length;
    parseClauseStages(ctx);
    for (const line of ctx.lines.slice(before)) {
      entries.push({ kind: 'line', line, action: prepared.action });
      previousItemText = line.spokenText ?? line.itemName;
    }
  }
  const { lines, cartSets, cartRemovals } = consolidateQuickOrder(entries);

  return {
    lines,
    ...(cartSets.length > 0 ? { cartSets } : {}),
    ...(cartRemovals.length > 0 ? { cartRemovals } : {}),
    matchedParty: ctx.matchedParty,
    partySuggestions: ctx.partySuggestions,
    ...(ctx.unknownPartyName && !ctx.matchedParty && ctx.partySuggestions.length === 0
      ? { unknownPartyName: ctx.unknownPartyName }
      : {}),
    ...(paymentMode ? { paymentMode } : {}),
    clarifications: ctx.clarifications,
    unmatchedClauses: ctx.unmatchedClauses,
  };
}

/** The item a "hata do" clause names: a catalog match, else the new-item id of the words. */
function removalTargetId(ctx: QuickOrderContext): string {
  const words = cleanSpokenItemName(ctx.facts.itemQuery);
  const match = matchCatalogItem(words, ctx.items);
  return match.decision === 'AUTO_MATCH' && match.bestMatch ? match.bestMatch.id : provisionalItemIdFor(words);
}

/** Runs the clause stages in order; each pushes lines/clarifications into the context. */
function parseClauseStages(ctx: QuickOrderContext): void {
  {
    if (isPaymentOnlyClause(ctx.facts)) return;
    if (handleCustomerClause(ctx)) return;
    if (handleBareCustomerName(ctx)) return;
    if (handleAmountLine(ctx)) return;
    if (handleSizeLine(ctx)) return;
    const itemMatch = weakGenericGuessAsUnknown(ctx, matchItemForClause(ctx));
    if (handleUnknownItem(ctx, itemMatch)) return;
    if (handleClarifyItem(ctx, itemMatch)) return;
    const matchedItem = itemMatch.bestMatch as StockItemWithLive;
    if (handleRupeeOrder(ctx, matchedItem)) return;
    handleQuantityLine(ctx, matchedItem);
  }
}
