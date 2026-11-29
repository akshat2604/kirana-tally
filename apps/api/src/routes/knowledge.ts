import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { KnowledgeService } from '../services/knowledge.js';
import type { AppContext } from '../types.js';

const ShopParams = z.object({ shopId: z.string().min(1) });

/**
 * Knowledge base routes. Refresh pulls Tally sales (when TallyPrime is reachable) and rebuilds the
 * shop and global knowledge, so it is a write for the primary counter. Items are readable by any device.
 */
export function registerKnowledgeRoutes(app: FastifyInstance, ctx: AppContext, knowledge: KnowledgeService): void {
  const { authMiddleware: mw } = ctx;
  const read = { preHandler: [mw.requireShopRead] };
  const write = { preHandler: [mw.requirePrimaryCounter] };

  app.post('/api/shops/:shopId/knowledge/refresh', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return knowledge.refreshShopKnowledge(shopId);
  });

  app.get('/api/shops/:shopId/knowledge/items', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { shopId, items: await knowledge.listShopItems(shopId) };
  });
}
