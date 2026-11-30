import { randomUUID } from 'node:crypto';
import {
  GstinSchema,
  getStateCodeFromGstin,
  getStateNameFromCode,
  matchCatalogItem,
  matchParty,
  mergeParties as mergePartiesDomain,
  mergeStockItems as mergeStockItemsDomain,
  round2,
  type MergeRecord,
  type Party,
  type StockItem,
} from '@kirana/shared';
import type { KiranRepository, KiranStoreOperations } from '../db/repository.js';
import {
  AppError,
  type CatalogServiceInterface,
  type CreatePartyInput,
  type CreateStockItemInput,
  type PartyWithBalance,
  type ShopRecord,
  type StockItemWithBalance,
  type UpdatePartyInput,
  type UpdateShopInput,
  type UpdateStockItemInput,
} from '../types.js';

export function isPhonePartyId(id: unknown): id is string {
  return typeof id === 'string' && /^party_[A-Za-z0-9_-]{1,64}$/.test(id);
}

export function buildParty(shop: ShopRecord, id: string, input: CreatePartyInput): Party {
  const name = input.name.trim();
  const tallyName = (input.tallyName ?? input.name).trim();
  if (!name || !tallyName) {
    throw new AppError(400, 'INVALID_PARTY', 'Party name is required');
  }

  const gstin = validateOptionalGstin(input.gstin);
  const stateCode =
    input.stateCode?.trim() ??
    (gstin ? getStateCodeFromGstin(gstin) : undefined) ??
    shop.stateCode;
  const stateName = input.stateName?.trim() ?? getStateNameFromCode(stateCode) ?? shop.stateName;

  return {
    id,
    shopId: shop.id,
    name,
    tallyName,
    ...(input.tallyGuid ? { tallyGuid: input.tallyGuid.trim() } : {}),
    role: input.role ?? 'CUSTOMER',
    ...(input.phone ? { phone: input.phone.trim() } : {}),
    ...(gstin ? { gstin } : {}),
    stateCode,
    stateName,
    aliases: dedupeStrings(input.aliases ?? [], [name, tallyName]),
    openingBalance: round2(input.openingBalance ?? 0),
  };
}

/** Saves a new party and fails if the id is already taken by another shop (ids are global in Postgres). */
export async function insertParty(store: KiranStoreOperations, party: Party): Promise<Party> {
  await store.upsertParty(party);
  const saved = await store.getParty(party.shopId, party.id);
  if (!saved) {
    throw new AppError(409, 'PARTY_ID_TAKEN', `Party id "${party.id}" is already in use`);
  }
  return saved;
}

function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function dedupeStrings(values: readonly string[], exclude: readonly string[] = []): string[] {
  const seen = new Set(exclude.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out: string[] = [];
  for (const v of values) {
    const clean = v.trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function validateOptionalGstin(raw?: string | null): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return undefined;
  const parsed = GstinSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_GSTIN', parsed.error.issues[0]?.message ?? 'Invalid GSTIN');
  }
  return parsed.data;
}

export class CatalogService implements CatalogServiceInterface {
  constructor(private readonly repo: KiranRepository) {}

  private async ensureShopExists(shopId: string): Promise<ShopRecord> {
    const shop = await this.repo.getShop(shopId);
    if (!shop) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    return shop;
  }

  async getShop(shopId: string): Promise<ShopRecord> {
    return this.ensureShopExists(shopId);
  }

  async updateShop(shopId: string, patch: UpdateShopInput): Promise<ShopRecord> {
    const existing = await this.ensureShopExists(shopId);

    const validatedGstin =
      patch.gstin === null
        ? undefined
        : patch.gstin !== undefined
          ? validateOptionalGstin(patch.gstin)
          : existing.gstin;

    const derivedStateCode =
      patch.stateCode?.trim() ??
      (validatedGstin ? getStateCodeFromGstin(validatedGstin) : undefined) ??
      existing.stateCode;

    const derivedStateName =
      patch.stateName?.trim() ??
      (derivedStateCode !== existing.stateCode
        ? getStateNameFromCode(derivedStateCode)
        : undefined) ??
      existing.stateName;

    const authorizedWhatsappPhones =
      patch.authorizedWhatsappPhones !== undefined
        ? dedupeStrings(patch.authorizedWhatsappPhones)
        : existing.authorizedWhatsappPhones;

    const nextShop: ShopRecord = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.tallyCompanyName !== undefined
        ? { tallyCompanyName: patch.tallyCompanyName.trim() }
        : {}),
      ...(patch.tallyCompanyGuid !== undefined
        ? { tallyCompanyGuid: patch.tallyCompanyGuid.trim() || undefined }
        : {}),
      stateCode: derivedStateCode,
      stateName: derivedStateName,
      ...(patch.gstMode !== undefined ? { gstMode: patch.gstMode } : {}),
      ...(patch.tallyCashMode !== undefined ? { tallyCashMode: patch.tallyCashMode } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone.trim() } : {}),
      ...(patch.address !== undefined ? { address: patch.address.trim() || undefined } : {}),
      ...(patch.tallySendEnabled !== undefined ? { tallySendEnabled: patch.tallySendEnabled } : {}),
      authorizedWhatsappPhones,
      updatedAt: new Date().toISOString(),
    };

    if (validatedGstin) {
      nextShop.gstin = validatedGstin;
    } else {
      delete nextShop.gstin;
    }

    const updated = await this.repo.updateShop(shopId, nextShop);
    if (!updated) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }
    return updated;
  }

  // -------------------------------------------------------------------------
  // Stock Items
  // -------------------------------------------------------------------------

  private attachStock(item: StockItem, deltaMap: Map<string, number>): StockItemWithBalance {
    const delta = deltaMap.get(item.id) ?? 0;
    return {
      ...item,
      currentStock: round3(item.openingStock + delta),
    };
  }

  async listItems(shopId: string, search?: string): Promise<StockItemWithBalance[]> {
    await this.ensureShopExists(shopId);
    const [items, deltaMap] = await Promise.all([
      this.repo.listStockItems(shopId),
      this.repo.getStockDeltaMap(shopId),
    ]);

    const trimmedSearch = search?.trim();
    if (!trimmedSearch) {
      return items.map((item) => this.attachStock(item, deltaMap));
    }

    const matched = matchCatalogItem(trimmedSearch, items, {
      clarifyThreshold: 0.4,
      maxCandidates: items.length,
    });
    const rankedIds = new Set(matched.candidates.map((c) => c.item.id));
    const ordered: StockItem[] = matched.candidates.map((c) => c.item);

    const lower = trimmedSearch.toLowerCase();
    for (const item of items) {
      if (rankedIds.has(item.id)) continue;
      const hit =
        item.name.toLowerCase().includes(lower) ||
        item.tallyName.toLowerCase().includes(lower) ||
        item.aliases.some((a) => a.toLowerCase().includes(lower)) ||
        (item.barcode && item.barcode.toLowerCase().includes(lower)) ||
        (item.sku && item.sku.toLowerCase().includes(lower)) ||
        (item.alternateUnits?.some(
          (u) => u.barcode && u.barcode.toLowerCase().includes(lower),
        ) ??
          false);
      if (hit) {
        ordered.push(item);
      }
    }

    return ordered.map((item) => this.attachStock(item, deltaMap));
  }

  async getItem(shopId: string, itemId: string): Promise<StockItemWithBalance> {
    await this.ensureShopExists(shopId);
    const item = await this.repo.getStockItem(shopId, itemId);
    if (!item) {
      throw new AppError(404, 'ITEM_NOT_FOUND', `Stock item "${itemId}" not found`);
    }
    const deltaMap = await this.repo.getStockDeltaMap(shopId);
    return this.attachStock(item, deltaMap);
  }

  async createItem(
    shopId: string,
    input: CreateStockItemInput,
  ): Promise<StockItemWithBalance> {
    await this.ensureShopExists(shopId);
    const name = input.name.trim();
    const tallyName = (input.tallyName ?? input.name).trim();
    if (!name || !tallyName) {
      throw new AppError(400, 'INVALID_ITEM', 'Item name is required');
    }

    const item: StockItem = {
      id: `item_${randomUUID()}`,
      shopId,
      name,
      tallyName,
      ...(input.tallyGuid ? { tallyGuid: input.tallyGuid.trim() } : {}),
      ...(input.sku ? { sku: input.sku.trim() } : {}),
      ...(input.barcode ? { barcode: input.barcode.trim() } : {}),
      ...(input.hsnCode ? { hsnCode: input.hsnCode.trim() } : {}),
      gstSlab: input.gstSlab,
      baseUnit: input.baseUnit.trim(),
      ...(input.mrp !== undefined ? { mrp: input.mrp } : {}),
      sellingPrice: round2(input.sellingPrice),
      isTaxInclusive: input.isTaxInclusive ?? true,
      isQuickItem: input.isQuickItem ?? false,
      ...(input.isLooseItem !== undefined ? { isLooseItem: input.isLooseItem } : {}),
      ...(input.onPakkaBillByDefault !== undefined
        ? { onPakkaBillByDefault: input.onPakkaBillByDefault }
        : {}),
      ...(input.gstPending !== undefined ? { gstPending: input.gstPending } : {}),
      ...(input.alternateUnits ? { alternateUnits: input.alternateUnits } : {}),
      aliases: dedupeStrings(input.aliases ?? [], [name, tallyName]),
      openingStock: round3(input.openingStock ?? 0),
      ...(input.openingRate !== undefined ? { openingRate: round2(input.openingRate) } : {}),
    };

    const saved = await this.repo.upsertStockItem(item);
    return {
      ...saved,
      currentStock: saved.openingStock,
    };
  }

  async updateItem(
    shopId: string,
    itemId: string,
    patch: UpdateStockItemInput,
  ): Promise<StockItemWithBalance> {
    await this.ensureShopExists(shopId);
    const existing = await this.repo.getStockItem(shopId, itemId);
    if (!existing) {
      throw new AppError(404, 'ITEM_NOT_FOUND', `Stock item "${itemId}" not found`);
    }

    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    const tallyName =
      patch.tallyName !== undefined ? patch.tallyName.trim() : existing.tallyName;

    const updated: StockItem = {
      ...existing,
      name,
      tallyName,
      ...(patch.tallyGuid !== undefined ? { tallyGuid: patch.tallyGuid } : {}),
      ...(patch.sku !== undefined ? { sku: patch.sku } : {}),
      ...(patch.barcode !== undefined ? { barcode: patch.barcode } : {}),
      ...(patch.hsnCode !== undefined ? { hsnCode: patch.hsnCode } : {}),
      ...(patch.gstSlab !== undefined ? { gstSlab: patch.gstSlab } : {}),
      ...(patch.baseUnit !== undefined ? { baseUnit: patch.baseUnit.trim() } : {}),
      ...(patch.mrp !== undefined ? { mrp: patch.mrp } : {}),
      ...(patch.sellingPrice !== undefined
        ? { sellingPrice: round2(patch.sellingPrice) }
        : {}),
      ...(patch.isTaxInclusive !== undefined
        ? { isTaxInclusive: patch.isTaxInclusive }
        : {}),
      ...(patch.isQuickItem !== undefined ? { isQuickItem: patch.isQuickItem } : {}),
      ...(patch.isLooseItem !== undefined ? { isLooseItem: patch.isLooseItem } : {}),
      ...(patch.onPakkaBillByDefault !== undefined
        ? { onPakkaBillByDefault: patch.onPakkaBillByDefault }
        : {}),
      ...(patch.gstPending !== undefined
        ? { gstPending: patch.gstPending }
        : patch.gstSlab !== undefined && existing.gstPending
          ? { gstPending: false }
          : {}),
      ...(patch.alternateUnits !== undefined
        ? { alternateUnits: patch.alternateUnits }
        : {}),
      aliases:
        patch.aliases !== undefined
          ? dedupeStrings(patch.aliases, [name, tallyName])
          : existing.aliases,
      openingStock:
        patch.openingStock !== undefined
          ? round3(patch.openingStock)
          : existing.openingStock,
      ...(patch.openingRate !== undefined
        ? { openingRate: round2(patch.openingRate) }
        : {}),
    };

    const saved = await this.repo.upsertStockItem(updated);
    const deltaMap = await this.repo.getStockDeltaMap(shopId);
    return this.attachStock(saved, deltaMap);
  }

  async addItemAlias(
    shopId: string,
    itemId: string,
    alias: string,
  ): Promise<StockItemWithBalance> {
    const clean = alias.trim();
    if (!clean) {
      throw new AppError(400, 'INVALID_ALIAS', 'Alias must be non-empty');
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const existing = await tx.getStockItem(shopId, itemId);
      if (!existing) {
        throw new AppError(404, 'ITEM_NOT_FOUND', `Stock item "${itemId}" not found`);
      }

      const nextAliases = dedupeStrings([...existing.aliases, clean], [
        existing.name,
        existing.tallyName,
      ]);
      const saved = await tx.upsertStockItem({ ...existing, aliases: nextAliases });
      const deltaMap = await tx.getStockDeltaMap(shopId);
      return this.attachStock(saved, deltaMap);
    });
  }

  async mergeItems(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: StockItemWithBalance; mergeRecord: MergeRecord }> {
    await this.ensureShopExists(shopId);
    if (primaryId === duplicateId) {
      throw new AppError(400, 'INVALID_MERGE', 'Cannot merge an item with itself');
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const [primary, duplicate] = await Promise.all([
        tx.getStockItem(shopId, primaryId),
        tx.getStockItem(shopId, duplicateId),
      ]);
      if (!primary) {
        throw new AppError(404, 'ITEM_NOT_FOUND', `Primary item "${primaryId}" not found`);
      }
      if (!duplicate) {
        throw new AppError(
          404,
          'ITEM_NOT_FOUND',
          `Duplicate item "${duplicateId}" not found`,
        );
      }

      const { merged, mergeRecord } = mergeStockItemsDomain(primary, duplicate, {
        mergeId: `merge_item_${randomUUID()}`,
        ...(reason ? { reason } : {}),
      });

      await tx.upsertStockItem(merged);
      await tx.repointStockLedgerItem(shopId, duplicateId, primaryId);
      await tx.deleteStockItem(shopId, duplicateId);
      await tx.insertMergeRecord(mergeRecord);

      const deltaMap = await tx.getStockDeltaMap(shopId);
      return {
        merged: this.attachStock(merged, deltaMap),
        mergeRecord,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Parties
  // -------------------------------------------------------------------------

  private attachBalance(party: Party, deltaMap: Map<string, number>): PartyWithBalance {
    const delta = deltaMap.get(party.id) ?? 0;
    return {
      ...party,
      currentBalance: round2(party.openingBalance + delta),
    };
  }

  async listParties(shopId: string, search?: string): Promise<PartyWithBalance[]> {
    await this.ensureShopExists(shopId);
    const [parties, deltaMap] = await Promise.all([
      this.repo.listParties(shopId),
      this.repo.getPartyDeltaMap(shopId),
    ]);

    const trimmedSearch = search?.trim();
    if (!trimmedSearch) {
      return parties.map((p) => this.attachBalance(p, deltaMap));
    }

    const matched = matchParty(trimmedSearch, parties, {
      clarifyThreshold: 0.4,
      maxCandidates: parties.length,
    });
    const rankedIds = new Set(matched.candidates.map((c) => c.item.id));
    const ordered: Party[] = matched.candidates.map((c) => c.item);

    const lower = trimmedSearch.toLowerCase();
    for (const party of parties) {
      if (rankedIds.has(party.id)) continue;
      const hit =
        party.name.toLowerCase().includes(lower) ||
        party.tallyName.toLowerCase().includes(lower) ||
        party.aliases.some((a) => a.toLowerCase().includes(lower)) ||
        (party.phone && party.phone.includes(lower));
      if (hit) {
        ordered.push(party);
      }
    }

    return ordered.map((p) => this.attachBalance(p, deltaMap));
  }

  async getParty(shopId: string, partyId: string): Promise<PartyWithBalance> {
    await this.ensureShopExists(shopId);
    const party = await this.repo.getParty(shopId, partyId);
    if (!party) {
      throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${partyId}" not found`);
    }
    const deltaMap = await this.repo.getPartyDeltaMap(shopId);
    return this.attachBalance(party, deltaMap);
  }

  /** `input.id` is the id the phone already uses; sending it again returns the same party. */
  async createParty(shopId: string, input: CreatePartyInput): Promise<PartyWithBalance> {
    const shop = await this.ensureShopExists(shopId);
    if (input.id !== undefined && !isPhonePartyId(input.id)) {
      throw new AppError(400, 'INVALID_PARTY', 'Party id must look like party_<letters and digits>');
    }
    if (input.id) {
      const existing = await this.repo.getParty(shopId, input.id);
      if (existing) {
        return this.attachBalance(existing, await this.repo.getPartyDeltaMap(shopId));
      }
    }

    const saved = await insertParty(this.repo, buildParty(shop, input.id ?? `party_${randomUUID()}`, input));
    return {
      ...saved,
      currentBalance: saved.openingBalance,
    };
  }

  async updateParty(
    shopId: string,
    partyId: string,
    patch: UpdatePartyInput,
  ): Promise<PartyWithBalance> {
    await this.ensureShopExists(shopId);
    const existing = await this.repo.getParty(shopId, partyId);
    if (!existing) {
      throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${partyId}" not found`);
    }

    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    const tallyName =
      patch.tallyName !== undefined ? patch.tallyName.trim() : existing.tallyName;
    const gstin =
      patch.gstin !== undefined ? validateOptionalGstin(patch.gstin) : existing.gstin;
    const stateCode =
      patch.stateCode?.trim() ??
      (gstin ? getStateCodeFromGstin(gstin) : undefined) ??
      existing.stateCode;
    const stateName =
      patch.stateName?.trim() ??
      (stateCode ? getStateNameFromCode(stateCode) : undefined) ??
      existing.stateName;

    const updated: Party = {
      ...existing,
      name,
      tallyName,
      ...(patch.tallyGuid !== undefined ? { tallyGuid: patch.tallyGuid } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(gstin ? { gstin } : {}),
      ...(stateCode ? { stateCode } : {}),
      ...(stateName ? { stateName } : {}),
      aliases:
        patch.aliases !== undefined
          ? dedupeStrings(patch.aliases, [name, tallyName])
          : existing.aliases,
      openingBalance:
        patch.openingBalance !== undefined
          ? round2(patch.openingBalance)
          : existing.openingBalance,
    };
    if (patch.gstin === '') {
      delete updated.gstin;
    }

    const saved = await this.repo.upsertParty(updated);
    const deltaMap = await this.repo.getPartyDeltaMap(shopId);
    return this.attachBalance(saved, deltaMap);
  }

  async addPartyAlias(
    shopId: string,
    partyId: string,
    alias: string,
  ): Promise<PartyWithBalance> {
    const clean = alias.trim();
    if (!clean) {
      throw new AppError(400, 'INVALID_ALIAS', 'Alias must be non-empty');
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const existing = await tx.getParty(shopId, partyId);
      if (!existing) {
        throw new AppError(404, 'PARTY_NOT_FOUND', `Party "${partyId}" not found`);
      }
      const nextAliases = dedupeStrings([...existing.aliases, clean], [
        existing.name,
        existing.tallyName,
      ]);
      const saved = await tx.upsertParty({ ...existing, aliases: nextAliases });
      const deltaMap = await tx.getPartyDeltaMap(shopId);
      return this.attachBalance(saved, deltaMap);
    });
  }

  async mergeParties(
    shopId: string,
    primaryId: string,
    duplicateId: string,
    reason?: string,
  ): Promise<{ merged: PartyWithBalance; mergeRecord: MergeRecord }> {
    await this.ensureShopExists(shopId);
    if (primaryId === duplicateId) {
      throw new AppError(400, 'INVALID_MERGE', 'Cannot merge a party with itself');
    }

    return this.repo.withShopTransaction(shopId, async (tx) => {
      const [primary, duplicate] = await Promise.all([
        tx.getParty(shopId, primaryId),
        tx.getParty(shopId, duplicateId),
      ]);
      if (!primary) {
        throw new AppError(404, 'PARTY_NOT_FOUND', `Primary party "${primaryId}" not found`);
      }
      if (!duplicate) {
        throw new AppError(
          404,
          'PARTY_NOT_FOUND',
          `Duplicate party "${duplicateId}" not found`,
        );
      }

      const { merged, mergeRecord } = mergePartiesDomain(primary, duplicate, {
        mergeId: `merge_party_${randomUUID()}`,
        ...(reason ? { reason } : {}),
      });

      await tx.upsertParty(merged);
      await tx.repointPartyLedgerParty(shopId, duplicateId, primaryId);
      await tx.deleteParty(shopId, duplicateId);
      await tx.insertMergeRecord(mergeRecord);

      const deltaMap = await tx.getPartyDeltaMap(shopId);
      return {
        merged: this.attachBalance(merged, deltaMap),
        mergeRecord,
      };
    });
  }
}
