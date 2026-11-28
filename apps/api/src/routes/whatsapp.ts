import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../types.js';
import {
  WhatsappBotService,
  verifyWebhookSubscription,
  verifyWhatsappSignature,
  type WhatsappWebhookPayload,
} from '../services/whatsapp.js';

export function registerWhatsappRoutes(app: FastifyInstance, ctx: AppContext): void {
  const botService = new WhatsappBotService(ctx);

  // GET /webhooks/whatsapp — Meta webhook verification challenge
  app.get('/webhooks/whatsapp', async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    const result = verifyWebhookSubscription(query, ctx.config.whatsappVerifyToken);
    if (!result.ok) {
      return reply.code(result.statusCode).send({
        error: 'WEBHOOK_VERIFICATION_FAILED',
        message: result.error,
      });
    }
    return reply.code(200).type('text/plain').send(result.challenge);
  });

  // POST /webhooks/whatsapp — Inbound Meta WhatsApp Cloud API messages & interactive replies
  app.post('/webhooks/whatsapp', async (request, reply) => {
    const appSecret = ctx.config.whatsappAppSecret;
    if (appSecret) {
      const signatureHeader =
        typeof request.headers['x-hub-signature-256'] === 'string'
          ? request.headers['x-hub-signature-256']
          : undefined;
      const rawBytes =
        request.rawBody ??
        Buffer.from(
          typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body ?? {}),
          'utf8',
        );

      if (!verifyWhatsappSignature(rawBytes, signatureHeader, appSecret)) {
        return reply.code(401).send({
          error: 'INVALID_SIGNATURE',
          message: 'Invalid or missing X-Hub-Signature-256 signature',
        });
      }
    }

    const payload = (request.body ?? {}) as WhatsappWebhookPayload;
    const outcome = await botService.handleWebhookPayload(payload);

    return reply.code(200).send({
      ok: true,
      processed: outcome.events.length,
      events: outcome.events,
    });
  });
}
