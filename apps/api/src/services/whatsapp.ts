// Barrel: the WhatsApp bot now lives in ./whatsapp/. Import paths are unchanged.
export { isWhatsappTransport, MetaCloudWhatsappTransport } from './whatsapp/transport.js';
export type { WhatsappButton, WhatsappListOption, WhatsappMediaDownload, WhatsappTransport, MetaCloudTransportOptions } from './whatsapp/transport.js';
export { verifyWebhookSubscription, computeWhatsappSignature, verifyWhatsappSignature } from './whatsapp/signature.js';
export type { IncomingWhatsappMessage, WhatsappWebhookPayload, WhatsappHandledEvent } from './whatsapp/payload.js';
export { applyVoiceLinesToDraftLines } from './whatsapp/draftLines.js';
export { buildClarificationMetaFromParseResult } from './whatsapp/clarificationMeta.js';
export { WhatsappBotService } from './whatsapp/service.js';
