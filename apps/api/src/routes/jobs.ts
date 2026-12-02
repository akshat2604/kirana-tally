import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../types.js';

const Params = z.object({ shopId: z.string().min(1), jobId: z.string().min(1) });

/** Job status, so the phone or admin can poll a background job (ADR 0003). Any shop device may read. */
export function registerJobRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/shops/:shopId/jobs/:jobId', { preHandler: [ctx.authMiddleware.requireShopRead] }, async (request, reply) => {
    const { shopId, jobId } = Params.parse(request.params);
    const job = await ctx.repo.getJob(jobId);
    if (!job || job.shopId !== shopId) {
      return reply.code(404).send({ error: 'Not Found', code: 'JOB_NOT_FOUND', message: 'Job not found', requestId: request.id });
    }
    return { id: job.id, kind: job.kind, status: job.status, attempts: job.attempts, finishedAt: job.finishedAt };
  });
}
