import { type AdminStore } from '../../db/adminStore.js';
import { type KiranRepository, type KiranStoreOperations } from '../../db/repository.js';
import { AppError, type ShopRecord } from '../../types.js';
import { type CorrectionLogStore } from '../correctionLog.js';
import { type VoiceLogStore } from '@kirana/knowledge';

export interface BillingDeps {
  repo: KiranRepository;
  voiceLog?: VoiceLogStore;
  adminStore: AdminStore;
  correctionLog?: CorrectionLogStore;
}

export function round3(value: number): number {
  const rounded =
    Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value)) * 1000) * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function ensureShop(
  tx: KiranStoreOperations,
  shopId: string,
): Promise<ShopRecord> {
  const shop = await tx.getShop(shopId);
  if (!shop) {
    throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
  }
  return shop;
}
