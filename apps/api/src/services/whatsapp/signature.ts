import { createHmac, timingSafeEqual } from 'node:crypto';

// ---------------------------------------------------------------------------
// Webhook Verification & HMAC-SHA256 Signature Validation
// ---------------------------------------------------------------------------

export function verifyWebhookSubscription(
  query: Record<string, string | undefined>,
  expectedVerifyToken: string,
): { ok: true; challenge: string } | { ok: false; statusCode: number; error: string } {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];

  if (mode !== 'subscribe' || !token || !challenge) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Missing or invalid hub.mode, hub.verify_token, or hub.challenge',
    };
  }

  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expectedVerifyToken, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Invalid WhatsApp webhook verify token',
    };
  }

  return { ok: true, challenge };
}

export function computeWhatsappSignature(
  rawBody: Buffer | string,
  appSecret: string,
): string {
  const digest = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return `sha256=${digest}`;
}

export function verifyWhatsappSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith('sha256=')) return false;

  const expected = computeWhatsappSignature(rawBody, appSecret);
  const actualBuf = Buffer.from(trimmed, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}
