import { type AdminStore } from '../../db/adminStore.js';
import { type KiranRepository, type KiranStoreOperations } from '../../db/repository.js';
import { AppError, type ShopRecord } from '../../types.js';
import { type CorrectionLogStore } from '../correctionLog.js';
import { type JobRuntime } from '../../platform/jobs/index.js';
import { type VoiceLogStore } from '@kirana/knowledge';
import { round3, todayIsoDate } from '@kirana/shared';

export interface BillingDeps {
  repo: KiranRepository;
  voiceLog?: VoiceLogStore;
  adminStore: AdminStore;
  correctionLog?: CorrectionLogStore;
  jobs: Pick<JobRuntime, 'afterCommit'>;
}

export { round3, todayIsoDate };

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
