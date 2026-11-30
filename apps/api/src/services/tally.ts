import { randomUUID } from 'node:crypto';
import type {
  AlternateUnit,
  FinalizedInvoice,
  Party,
  ReceiptVoucher,
  StockItem,
  TallySyncEntityType,
  TallySyncEvent,
  TallySyncStatus,
} from '@kirana/shared';
import {
  TallyProfileMissingLedgerError,
  exportMastersToTallyXml,
  exportVouchersToTallyXml,
  parseTallyMastersXml,
} from '@kirana/tally-xml';
import type { KiranRepository } from '../db/repository.js';
import {
  AppError,
  type TallyExportVouchersOptions,
  type TallyExportVouchersResult,
  type TallyImportSummary,
  type TallyPreflightResult,
  type TallyServiceInterface,
} from '../types.js';

function mergeAliasesPreservingLocal(
  primaryNames: string[],
  existingAliases: string[],
  incomingAliases: string[],
): string[] {
  const seen = new Set(primaryNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const out: string[] = [];

  for (const raw of [...existingAliases, ...incomingAliases]) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function mergeAlternateUnitsPreservingLocal(
  existing?: AlternateUnit[],
  incoming?: AlternateUnit[],
): AlternateUnit[] | undefined {
  if (!existing?.length && !incoming?.length) return undefined;
  const byUnit = new Map<string, AlternateUnit>();

  for (const u of existing ?? []) {
    byUnit.set(u.unit.trim().toLowerCase(), u);
  }
  for (const inc of incoming ?? []) {
    const key = inc.unit.trim().toLowerCase();
    const prev = byUnit.get(key);
    if (prev) {
      byUnit.set(key, {
        ...inc,
        // Preserve locally customized sellingPrice, barcode, and aliases
        sellingPrice: prev.sellingPrice > 0 ? prev.sellingPrice : inc.sellingPrice,
        ...(prev.barcode ?? inc.barcode ? { barcode: prev.barcode ?? inc.barcode } : {}),
        aliases: mergeAliasesPreservingLocal([inc.unit], prev.aliases, inc.aliases),
      });
    } else {
      byUnit.set(key, inc);
    }
  }

  return Array.from(byUnit.values());
}

export class TallyService implements TallyServiceInterface {
  constructor(private readonly repo: KiranRepository) {}

  async importMastersXml(
    shopId: string,
    xmlInput: string | Buffer,
  ): Promise<TallyImportSummary> {
    let parsed;
    try {
      parsed = parseTallyMastersXml(xmlInput);
    } catch (err) {
      throw new AppError(
        400,
        'INVALID_TALLY_XML',
        err instanceof Error ? err.message : 'Failed to parse Tally Masters XML',
      );
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const shop = await tx.getShop(shopId);
      if (!shop) {
        throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
      }

      if (parsed.company && !shop.tallyCompanyGuid && parsed.company.tallyGuid) {
        await tx.updateShop(shopId, {
          tallyCompanyGuid: parsed.company.tallyGuid,
        });
      }

      let itemsCreated = 0;
      let itemsUpdated = 0;

      for (const imp of parsed.stockItems) {
        const existing = await tx.findStockItemByTallyIdentity(
          shopId,
          imp.tallyName,
          imp.tallyGuid,
        );

        if (existing) {
          const mergedAliases = mergeAliasesPreservingLocal(
            [existing.name, imp.tallyName],
            existing.aliases,
            imp.aliases,
          );
          const mergedAltUnits = mergeAlternateUnitsPreservingLocal(
            existing.alternateUnits,
            imp.alternateUnits,
          );

          const updated: StockItem = {
            ...existing,
            tallyName: imp.tallyName,
            ...(imp.tallyGuid ?? existing.tallyGuid
              ? { tallyGuid: imp.tallyGuid ?? existing.tallyGuid }
              : {}),
            baseUnit: imp.baseUnit,
            gstSlab: imp.gstSlab,
            gstPending: false,
            ...(imp.hsnCode ?? existing.hsnCode
              ? { hsnCode: imp.hsnCode ?? existing.hsnCode }
              : {}),
            // Strictly preserve existing local barcodes & SKUs
            ...(existing.barcode ?? imp.barcode
              ? { barcode: existing.barcode ?? imp.barcode }
              : {}),
            ...(existing.sku ?? imp.sku ? { sku: existing.sku ?? imp.sku } : {}),
            ...(imp.mrp ?? existing.mrp !== undefined
              ? { mrp: imp.mrp ?? existing.mrp }
              : {}),
            sellingPrice:
              existing.sellingPrice > 0 ? existing.sellingPrice : imp.sellingPrice,
            openingStock: imp.openingStock,
            ...(imp.openingRate ?? existing.openingRate !== undefined
              ? { openingRate: imp.openingRate ?? existing.openingRate }
              : {}),
            ...(mergedAltUnits ? { alternateUnits: mergedAltUnits } : {}),
            aliases: mergedAliases,
          };

          await tx.upsertStockItem(updated);
          itemsUpdated += 1;
        } else {
          const created: StockItem = {
            id: `item_${randomUUID()}`,
            shopId,
            name: imp.name,
            tallyName: imp.tallyName,
            ...(imp.tallyGuid ? { tallyGuid: imp.tallyGuid } : {}),
            ...(imp.sku ? { sku: imp.sku } : {}),
            ...(imp.barcode ? { barcode: imp.barcode } : {}),
            ...(imp.hsnCode ? { hsnCode: imp.hsnCode } : {}),
            gstSlab: imp.gstSlab,
            baseUnit: imp.baseUnit,
            ...(imp.alternateUnits ? { alternateUnits: imp.alternateUnits } : {}),
            ...(imp.mrp !== undefined ? { mrp: imp.mrp } : {}),
            sellingPrice: imp.sellingPrice,
            isTaxInclusive: imp.isTaxInclusive,
            isQuickItem: false,
            gstPending: false,
            aliases: mergeAliasesPreservingLocal([imp.name, imp.tallyName], [], imp.aliases),
            openingStock: imp.openingStock,
            ...(imp.openingRate !== undefined ? { openingRate: imp.openingRate } : {}),
          };

          await tx.upsertStockItem(created);
          itemsCreated += 1;
        }
      }

      let partiesCreated = 0;
      let partiesUpdated = 0;

      for (const imp of parsed.parties) {
        const existing = await tx.findPartyByTallyIdentity(
          shopId,
          imp.tallyName,
          imp.tallyGuid,
        );

        if (existing) {
          const mergedAliases = mergeAliasesPreservingLocal(
            [existing.name, imp.tallyName],
            existing.aliases,
            imp.aliases,
          );
          const mergedRole: Party['role'] =
            existing.role === imp.role ? existing.role : 'BOTH';

          const updated: Party = {
            ...existing,
            tallyName: imp.tallyName,
            ...(imp.tallyGuid ?? existing.tallyGuid
              ? { tallyGuid: imp.tallyGuid ?? existing.tallyGuid }
              : {}),
            role: mergedRole,
            ...(existing.phone ?? imp.phone
              ? { phone: existing.phone ?? imp.phone }
              : {}),
            ...(imp.gstin ?? existing.gstin
              ? { gstin: imp.gstin ?? existing.gstin }
              : {}),
            ...(imp.stateCode ?? existing.stateCode
              ? { stateCode: imp.stateCode ?? existing.stateCode }
              : {}),
            ...(imp.stateName ?? existing.stateName
              ? { stateName: imp.stateName ?? existing.stateName }
              : {}),
            openingBalance: imp.openingBalance,
            aliases: mergedAliases,
          };

          await tx.upsertParty(updated);
          partiesUpdated += 1;
        } else {
          const created: Party = {
            id: `party_${randomUUID()}`,
            shopId,
            name: imp.name,
            tallyName: imp.tallyName,
            ...(imp.tallyGuid ? { tallyGuid: imp.tallyGuid } : {}),
            role: imp.role,
            ...(imp.phone ? { phone: imp.phone } : {}),
            ...(imp.gstin ? { gstin: imp.gstin } : {}),
            ...(imp.stateCode ? { stateCode: imp.stateCode } : {}),
            ...(imp.stateName ? { stateName: imp.stateName } : {}),
            aliases: mergeAliasesPreservingLocal([imp.name, imp.tallyName], [], imp.aliases),
            openingBalance: imp.openingBalance,
          };

          await tx.upsertParty(created);
          partiesCreated += 1;
        }
      }

      return {
        encoding: parsed.encoding,
        ...(parsed.company?.name ? { companyName: parsed.company.name } : {}),
        itemsCreated,
        itemsUpdated,
        partiesCreated,
        partiesUpdated,
        warnings: parsed.warnings,
      };
    });
  }

  async exportMastersXml(shopId: string): Promise<string> {
    const shop = await this.repo.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    const [items, parties] = await Promise.all([
      this.repo.listStockItems(shopId),
      this.repo.listParties(shopId),
    ]);

    return exportMastersToTallyXml({
      shop,
      items,
      parties,
    });
  }

  async getPreflight(shopId: string): Promise<TallyPreflightResult> {
    const shop = await this.repo.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    const [items, pendingEvents] = await Promise.all([
      this.repo.listStockItems(shopId),
      this.repo.listTallySyncEvents(shopId, { status: 'PENDING' }),
    ]);
    const pendingGstItems = items.filter((it) => it.gstPending === true);

    // Dry-run the export with the shop's profile so a missing ledger shows before the owner exports.
    let tallyProfileError: TallyPreflightResult['tallyProfileError'];
    if (shop.tallyProfile) {
      try {
        await this.exportVouchersXml(shopId, { markExported: false });
      } catch (err) {
        if (!(err instanceof TallyProfileMissingLedgerError)) throw err;
        tallyProfileError = {
          code: err.code,
          invoiceNumber: err.invoiceNumber,
          ledgerRole: err.ledgerRole,
          message: err.message,
        };
      }
    }

    return {
      ready: pendingGstItems.length === 0 && !tallyProfileError,
      pendingGstItems,
      pendingOutboxCount: pendingEvents.length,
      ...(tallyProfileError ? { tallyProfileError } : {}),
    };
  }

  /** Ids of Kiran parties whose ledger already exists in Tally (they carry a Tally GUID). */
  private async tallyPartyIds(shopId: string): Promise<Set<string>> {
    const parties = await this.repo.listParties(shopId);
    return new Set(parties.filter((p) => Boolean(p.tallyGuid)).map((p) => p.id));
  }

  async exportVouchersXml(
    shopId: string,
    options: TallyExportVouchersOptions = {},
  ): Promise<TallyExportVouchersResult> {
    const shop = await this.repo.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }

    const hasDateFilter = Boolean(options.fromDate || options.toDate);
    const pendingOnly = options.pendingOnly ?? !hasDateFilter;

    let invoicesToExport: FinalizedInvoice[] = [];
    let receiptsToExport: ReceiptVoucher[] = [];
    let matchingOutboxEvents: TallySyncEvent[] = [];

    const pendingEvents = await this.repo.listTallySyncEvents(shopId, {
      status: 'PENDING',
    });

    if (pendingOnly) {
      const invoiceEvents = pendingEvents.filter((e) => e.entityType === 'INVOICE');
      const receiptEvents = pendingEvents.filter(
        (e) => e.entityType === 'RECEIPT' || e.entityType === 'PAYMENT',
      );

      const loadedInvoices = await Promise.all(
        invoiceEvents.map((e) => this.repo.getInvoice(shopId, e.entityId)),
      );
      invoicesToExport = loadedInvoices.filter(
        (inv): inv is FinalizedInvoice =>
          inv !== null &&
          (!options.fromDate || inv.invoiceDate >= options.fromDate) &&
          (!options.toDate || inv.invoiceDate <= options.toDate),
      );

      const loadedReceipts = await Promise.all(
        receiptEvents.map((e) => this.repo.getReceipt(shopId, e.entityId)),
      );
      receiptsToExport = loadedReceipts.filter(
        (rec): rec is ReceiptVoucher =>
          rec !== null &&
          (!options.fromDate || rec.voucherDate >= options.fromDate) &&
          (!options.toDate || rec.voucherDate <= options.toDate),
      );

      const exportedIds = new Set([
        ...invoicesToExport.map((i) => i.id),
        ...receiptsToExport.map((r) => r.id),
      ]);
      matchingOutboxEvents = pendingEvents.filter((e) => exportedIds.has(e.entityId));
    } else {
      [invoicesToExport, receiptsToExport] = await Promise.all([
        this.repo.listInvoices(shopId, {
          ...(options.fromDate ? { fromDate: options.fromDate } : {}),
          ...(options.toDate ? { toDate: options.toDate } : {}),
        }),
        this.repo.listReceipts(shopId, {
          ...(options.fromDate ? { fromDate: options.fromDate } : {}),
          ...(options.toDate ? { toDate: options.toDate } : {}),
        }),
      ]);

      const exportedIds = new Set([
        ...invoicesToExport.map((i) => i.id),
        ...receiptsToExport.map((r) => r.id),
      ]);
      matchingOutboxEvents = pendingEvents.filter((e) => exportedIds.has(e.entityId));
    }

    const xml = exportVouchersToTallyXml({
      shop,
      invoices: invoicesToExport,
      receipts: receiptsToExport,
      cashMode: options.cashMode ?? shop.tallyCashMode,
      ...(shop.tallyProfile
        ? {
            profile: shop.tallyProfile,
            tallyPartyIds: await this.tallyPartyIds(shopId),
          }
        : {}),
    });

    const markedOutboxEventIds: string[] = [];
    if (options.markExported !== false && matchingOutboxEvents.length > 0) {
      const ids = matchingOutboxEvents.map((e) => e.eventId);
      await this.repo.updateTallySyncEventsStatus(shopId, ids, 'EXPORTED_XML');
      markedOutboxEventIds.push(...ids);
    }

    const allItems = await this.repo.listStockItems(shopId);
    const pendingItemIdsSet = new Set(
      allItems.filter((it) => it.gstPending === true).map((it) => it.id),
    );
    const referencedPendingIds = new Set<string>();
    for (const inv of invoicesToExport) {
      for (const line of inv.lines) {
        if (pendingItemIdsSet.has(line.itemId)) {
          referencedPendingIds.add(line.itemId);
        }
      }
    }
    const pendingGstItemIds = Array.from(referencedPendingIds);

    return {
      xml,
      invoiceCount: invoicesToExport.length,
      receiptCount: receiptsToExport.length,
      markedOutboxEventIds,
      pendingGstItemCount: pendingGstItemIds.length,
      pendingGstItemIds,
    };
  }

  async listOutbox(
    shopId: string,
    filter?: { status?: TallySyncStatus; entityType?: TallySyncEntityType },
  ): Promise<TallySyncEvent[]> {
    const shop = await this.repo.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    return this.repo.listTallySyncEvents(shopId, filter);
  }
}
