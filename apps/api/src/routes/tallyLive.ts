import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TallyConnector } from '../tally/connector.js';
import type { AppContext } from '../types.js';

const ShopParams = z.object({ shopId: z.string().min(1) });

/**
 * Live TallyPrime bridge (demo: the in-process mock; real: TallyPrime on TALLY_URL).
 * Sync is a write, so it needs the active primary counter; status is readable by any shop device.
 */
export function registerTallyLiveRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { authMiddleware: mw, repo, tallyService } = ctx;
  const read = { preHandler: [mw.requireShopRead] };
  const write = { preHandler: [mw.requirePrimaryCounter] };

  const connector = new TallyConnector({
    url: ctx.config.tallyUrl,
    repo,
    tallyService,
    fetchImpl: ctx.fetchImpl,
  });

  app.post('/api/shops/:shopId/tally/sync', write, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return connector.syncNow(shopId);
  });

  app.get('/api/shops/:shopId/tally/status', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    const pending = await tallyService.listOutbox(shopId, { status: 'PENDING' });
    const reachable = await connector.isReachable();
    const lastSyncAt = connector.getLastSyncAt(shopId);
    return {
      url: connector.url,
      reachable,
      ...(lastSyncAt ? { lastSyncAt } : {}),
      pendingOutboxCount: pending.length,
    };
  });
}
