import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createKnowledgeJobs, KnowledgeService } from '../services/knowledge.js';
import type { AppContext } from '../types.js';

const ShopParams = z.object({ shopId: z.string().min(1) });

/**
 * Knowledge base routes. Refresh pulls Tally sales (when TallyPrime is reachable) and rebuilds the
 * shop and global knowledge, so it is a write for the primary counter. Items are readable by any device.
 */
export function registerKnowledgeRoutes(app: FastifyInstance, ctx: AppContext, knowledge: KnowledgeService,
  knowledgeJobs: ReturnType<typeof createKnowledgeJobs>,
): void {
  const { authMiddleware: mw } = ctx;
  const read = { preHandler: [mw.requireShopRead] };
  const write = { preHandler: [mw.requirePrimaryCounter] };

  app.post('/api/shops/:shopId/knowledge/refresh', write, async (request, reply) => {
    const { shopId } = ShopParams.parse(request.params);
    const job = await knowledgeJobs.enqueueRefresh(shopId);
    if (ctx.config.jobs.mode === 'inline') {
      // Inline mode ran the job before this line; answer with its result (and the job id) as before.
      const result = knowledgeJobs.takeResult(job.id);
      // No stored result means a concurrent request already ran (and took the result of) this deduped job;
      // fall back to the job's status.
      if (result) return { ...result, jobId: job.id };
      const stored = await ctx.repo.getJob(job.id);
      return reply.code(202).send({ jobId: job.id, status: stored?.status });
    }
    return reply.code(202).send({ jobId: job.id });
  });

  app.get('/api/shops/:shopId/knowledge/items', read, async (request) => {
    const { shopId } = ShopParams.parse(request.params);
    return { shopId, items: await knowledge.listShopItems(shopId) };
  });
}
