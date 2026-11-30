import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../types.js';
import { logPartyNotDuplicate } from '../services/correctionEvents.js';

const ShopParams = z.object({ shopId: z.string().min(1) });

const NotDuplicateBody = z
  .object({ partyIdA: z.string().min(1), partyIdB: z.string().min(1) })
  .refine((v) => v.partyIdA !== v.partyIdB, 'Pick two different customers');

export function registerCorrectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  // The owner tapped "Not the same" on a duplicate pair (the phone also hides the pair locally).
  app.post(
    '/api/shops/:shopId/parties/not-duplicate',
    { preHandler: [ctx.authMiddleware.requirePrimaryCounter] },
    async (request) => {
      const { shopId } = ShopParams.parse(request.params);
      const { partyIdA, partyIdB } = NotDuplicateBody.parse(request.body ?? {});
      await logPartyNotDuplicate(ctx.correctionLog, shopId, partyIdA, partyIdB);
      return { ok: true };
    },
  );
}
