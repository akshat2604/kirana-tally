import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { toTrainingJsonl } from '@kirana/knowledge';
import { AppError, type AppContext } from '../types.js';

const ShopParamsSchema = z.object({ shopId: z.string().min(1) });

const ExportQuerySchema = z.object({
  /** ISO date or timestamp; only records created at or after it. */
  since: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/, 'since must be an ISO date (YYYY-MM-DD)')
    .optional(),
  labeledOnly: z.enum(['true', 'false']).optional(),
});

export function registerVoiceLogRoutes(app: FastifyInstance, ctx: AppContext): void {
  // GET /api/shops/:shopId/voice-log/export?since=&labeledOnly=true  -> application/x-ndjson
  app.get(
    '/api/shops/:shopId/voice-log/export',
    { preHandler: [ctx.authMiddleware.requirePrimaryCounter] },
    async (request, reply) => {
      const { shopId } = ShopParamsSchema.parse(request.params);
      const query = ExportQuerySchema.parse(request.query ?? {});
      if (!ctx.voiceLog) {
        throw new AppError(404, 'VOICE_LOG_DISABLED', 'Voice log is turned off (VOICE_LOG=off)');
      }
      const [records, parties] = await Promise.all([
        ctx.voiceLog.list({
          shopId,
          ...(query.since ? { since: query.since } : {}),
          labeledOnly: query.labeledOnly === 'true',
        }),
        ctx.repo.listParties(shopId),
      ]);
      const body = toTrainingJsonl(records, {
        partyNames: parties.flatMap((p) => [p.name, p.tallyName]),
      });
      return reply.header('Content-Type', 'application/x-ndjson; charset=utf-8').send(body);
    },
  );
}
