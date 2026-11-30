import { randomUUID } from 'node:crypto';
import {
  canonicalPriceKey,
  canonicalUnit,
  GstSlabSchema,
  type GstSlab,
  type Party,
  type PriceObservation,
  type ShopTallyProfile,
  type StockItem,
} from '@kirana/shared';
import type { TallyVoucherLine } from '@kirana/knowledge';
import {
  cleanTallyDisplayName,
  inferShopTallyProfile,
  parseTallyMastersXml,
  parseTallyTransactionsXml,
  toSharedParties,
  type ParsedTallyLine,
  type ParsedTallyVoucher,
} from '@kirana/tally-xml';
import type { KiranRepository } from '../db/repository.js';
import { createKnowledgeService } from './knowledge.js';
import { linkTallyVoucherNumbers } from './tallyNumberLink.js';

export interface TallyHistoryImportResult {
  parties: { created: number; updated: number };
  items: { created: number; updated: number };
  priceObservations: number;
  voucherLines: number;
  profile: ShopTallyProfile;
}

interface ItemAggregate {
  units: string[];
  slabs: number[];
  hsnCodes: string[];
  /** Tax-inclusive sales rates per unit, in paise. */
  salesRatesPaise: number[];
  /** Seen on a sales or GST purchase voucher: the shop bills these on the pakka (GST) bill. */
  pakka: boolean;
}

/** Most frequent value; ties go to the value seen first. */
function mostFrequent<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/**
 * Tax-inclusive rate per unit in paise: INCLVATRATE when Tally printed it, otherwise the
 * tax-exclusive RATE grossed up by the line's slab. Undefined when neither can be known.
 */
function inclusiveRatePaise(line: ParsedTallyLine): number | undefined {
  if (line.rateInclPaise !== undefined) return line.rateInclPaise;
  if (line.gstSlab === undefined) return undefined;
  return Math.round(line.rateExclPaise * (1 + line.gstSlab / 100));
}

function sameUnit(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function isSalesVoucher(voucher: ParsedTallyVoucher): boolean {
  return /^sales/i.test(voucher.voucherType);
}

/**
 * Imports a shop's Tally history from a Master.xml export and a Voucher Register export: parties,
 * items, sales price history, voucher lines and the shop's Tally profile. Running it again on the
 * same files creates nothing new (every row is matched by its Tally identity or deterministic id).
 */
export async function importTallyHistory(
  repo: KiranRepository,
  shopId: string,
  files: { mastersXml: string | Buffer; transactionsXml: string | Buffer },
): Promise<TallyHistoryImportResult> {
  const shop = await repo.getShop(shopId);
  if (!shop) throw new Error(`Shop "${shopId}" not found`);

  const masters = parseTallyMastersXml(files.mastersXml);
  const vouchers = parseTallyTransactionsXml(files.transactionsXml);
  const profile = inferShopTallyProfile(vouchers);
  // Vouchers without a GUID or date cannot be keyed or dated, so they are left out of history.
  const usable = vouchers.filter((v) => v.guid && v.date);

  // Parties (Master.xml debtors and creditors), matched by Tally identity.
  let partiesCreated = 0;
  let partiesUpdated = 0;
  for (const imported of toSharedParties(masters.parties, shopId)) {
    const existing = await repo.findPartyByTallyIdentity(
      shopId,
      imported.tallyName,
      imported.tallyGuid,
    );
    if (existing) {
      const updated: Party = {
        ...existing,
        // Clean the shown name only while it is still the raw Tally name (an owner rename wins).
        ...(existing.name === existing.tallyName ? { name: imported.name } : {}),
        tallyName: imported.tallyName,
        ...(imported.tallyGuid ? { tallyGuid: imported.tallyGuid } : {}),
        role: existing.role === imported.role ? existing.role : 'BOTH',
        ...(imported.group ? { group: imported.group } : {}),
        ...(imported.gstin && !existing.gstin ? { gstin: imported.gstin } : {}),
      };
      await repo.upsertParty(updated);
      partiesUpdated += 1;
    } else {
      await repo.upsertParty({
        ...imported,
        id: `party_${randomUUID()}`,
      });
      partiesCreated += 1;
    }
  }

  // Items: aggregated from sales and purchase lines, keyed by the Tally stock item name.
  const aggregates = new Map<string, ItemAggregate>();
  const aggregateFor = (name: string): ItemAggregate => {
    let agg = aggregates.get(name);
    if (!agg) {
      agg = { units: [], slabs: [], hsnCodes: [], salesRatesPaise: [], pakka: false };
      aggregates.set(name, agg);
    }
    return agg;
  };
  for (const voucher of usable) {
    const isSales = isSalesVoucher(voucher);
    const isPurchase = /^purchase/i.test(voucher.voucherType);
    if (!isSales && !isPurchase) continue;
    const isGstPurchase = isPurchase && /gst/i.test(voucher.voucherType);
    for (const line of voucher.lines) {
      const agg = aggregateFor(line.stockItemName);
      if (line.unit.trim()) agg.units.push(line.unit.trim());
      if (line.gstSlab !== undefined) agg.slabs.push(line.gstSlab);
      if (line.hsnCode) agg.hsnCodes.push(line.hsnCode);
      if (isSales) {
        agg.pakka = true;
        const rate = inclusiveRatePaise(line);
        if (rate !== undefined) agg.salesRatesPaise.push(rate);
      } else if (isGstPurchase) {
        agg.pakka = true;
      }
    }
  }

  let itemsCreated = 0;
  let itemsUpdated = 0;
  const itemByTallyName = new Map<string, StockItem>();
  for (const [name, agg] of aggregates) {
    const baseUnit = mostFrequent(agg.units) ?? 'Nos';
    const slabParse = GstSlabSchema.safeParse(mostFrequent(agg.slabs));
    const slabKnown = slabParse.success;
    const gstSlab: GstSlab = slabParse.success ? slabParse.data : 0;
    const hsnCode = mostFrequent(agg.hsnCodes);
    const sellingPrice =
      agg.salesRatesPaise.length > 0 ? median(agg.salesRatesPaise) / 100 : undefined;
    const existing = await repo.findStockItemByTallyIdentity(shopId, name);

    if (existing) {
      const item: StockItem = {
        ...existing,
        // Clean the shown name only while it is still the raw Tally name (an owner rename wins).
        ...(existing.name === existing.tallyName ? { name: cleanTallyDisplayName(name) } : {}),
        ...(hsnCode && !existing.hsnCode ? { hsnCode } : {}),
        ...(sellingPrice !== undefined && existing.sellingPrice <= 0
          ? { sellingPrice, isTaxInclusive: true }
          : {}),
        // An owner's flag (true or false) is never overwritten; history only fills an unset one.
        ...(existing.onPakkaBillByDefault === undefined && agg.pakka
          ? { onPakkaBillByDefault: true }
          : {}),
      };
      const saved = await repo.upsertStockItem(item);
      itemByTallyName.set(name, saved);
      itemsUpdated += 1;
    } else {
      const item: StockItem = {
        id: `item_${randomUUID()}`,
        shopId,
        name: cleanTallyDisplayName(name),
        tallyName: name,
        ...(hsnCode ? { hsnCode } : {}),
        gstSlab,
        baseUnit,
        sellingPrice: sellingPrice ?? 0,
        isTaxInclusive: true,
        isQuickItem: false,
        gstPending: !slabKnown,
        ...(agg.pakka ? { onPakkaBillByDefault: true } : {}),
        aliases: [],
        openingStock: 0,
      };
      const saved = await repo.upsertStockItem(item);
      itemByTallyName.set(name, saved);
      itemsCreated += 1;
    }
  }

  // Party lookup for price observations and voucher lines (after the party upserts above).
  const partyByTallyName = new Map<string, Party>();
  for (const party of await repo.listParties(shopId)) {
    partyByTallyName.set(party.tallyName, party);
  }
  const isWalkInLedger = (name: string): boolean => {
    const lower = name.toLowerCase();
    return (
      lower === profile.cashLedger.toLowerCase() ||
      (profile.genericCreditLedger !== undefined &&
        lower === profile.genericCreditLedger.toLowerCase())
    );
  };

  // Sales price observations: one per sales line, deterministic id so a re-import adds nothing.
  const observations: PriceObservation[] = [];
  const salesTypes = new Set(profile.salesVoucherTypes);
  const voucherLines: TallyVoucherLine[] = [];
  for (const voucher of usable) {
    if (!salesTypes.has(voucher.voucherType)) continue;
    const partyName = voucher.partyLedgerName;
    const partyId =
      partyName && !isWalkInLedger(partyName)
        ? partyByTallyName.get(partyName)?.id
        : undefined;

    voucher.lines.forEach((line, lineIndex) => {
      voucherLines.push({
        shopId,
        voucherGuid: voucher.guid,
        lineIndex,
        voucherDate: voucher.date,
        voucherNumber: voucher.voucherNumber,
        partyName,
        stockItemName: line.stockItemName,
        qty: line.qty,
        unit: line.unit,
        taxablePaise: line.amountPaise,
        ...(line.gstSlab !== undefined ? { gstSlab: line.gstSlab } : {}),
      });

      const item = itemByTallyName.get(line.stockItemName);
      if (!item || !sameUnit(line.unit, item.baseUnit) || line.qty <= 0) return;
      const ratePaise = inclusiveRatePaise(line);
      if (ratePaise === undefined) return;
      observations.push({
        id: `tally:${voucher.guid}:${lineIndex}`,
        shopId,
        itemId: item.id,
        canonicalKey: canonicalPriceKey(item.name, item.baseUnit),
        unit: canonicalUnit(item.baseUnit),
        ratePaise,
        qtyBase: line.qty,
        source: 'TALLY_SALE',
        invoiceId: `tally:${voucher.guid}`,
        observedAt: `${voucher.date}T00:00:00.000Z`,
        ...(partyId ? { partyId } : {}),
      });
    });
  }

  const voucherLineCount = await repo.upsertTallyVoucherLines(shopId, voucherLines);
  const priceObservations = await repo.addPriceObservations(observations);
  await repo.updateShop(shopId, { tallyProfile: profile });
  await createKnowledgeService({ repo }).refreshShopKnowledge(shopId);
  await linkTallyVoucherNumbers(repo, shopId, usable);

  return {
    parties: { created: partiesCreated, updated: partiesUpdated },
    items: { created: itemsCreated, updated: itemsUpdated },
    priceObservations,
    voucherLines: voucherLineCount,
    profile,
  };
}
