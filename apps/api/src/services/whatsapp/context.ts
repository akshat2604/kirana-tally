import type { AppContext, ShopRecord } from '../../types.js';
import type { GeminiService, ShopCatalogContext } from '../gemini.js';
import type { WhatsappTransport } from './transport.js';

export interface WhatsappContext {
  ctx: AppContext;
  gemini: GeminiService;
  transport: WhatsappTransport;
}

export async function loadShopContext(wa: WhatsappContext, shop: ShopRecord): Promise<ShopCatalogContext> {
  const [items, parties, benchmarks] = await Promise.all([
    wa.ctx.repo.listStockItems(shop.id),
    wa.ctx.repo.listParties(shop.id),
    wa.ctx.repo.listGlobalPriceBenchmarks(),
  ]);
  return { shop, items, parties, benchmarks };
}
