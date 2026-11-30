// Characterization tests (refactor Phase 0): they assert what whatsapp.ts does today, even where it
// looks wrong. Each case is marked `// characterization: current behaviour, see drift/bug list`.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE } from '../src/db/index.js';
import { MetaCloudWhatsappTransport } from '../src/services/whatsapp.js';
import type { WhatsappButton, WhatsappListOption, WhatsappTransport } from '../src/services/whatsapp.js';

interface Sent {
  kind: 'text' | 'buttons' | 'list' | 'document';
  to: string;
  body?: string;
}

class Recorder implements WhatsappTransport {
  public readonly sent: Sent[] = [];
  private n = 0;
  private id(p: string) {
    this.n += 1;
    return `${p}_${this.n}`;
  }
  public async sendText(to: string, body: string) {
    this.sent.push({ kind: 'text', to, body });
    return { messageId: this.id('txt') };
  }
  public async sendInteractiveButtons(to: string, body: string, _b: WhatsappButton[]) {
    this.sent.push({ kind: 'buttons', to, body });
    return { messageId: this.id('btn') };
  }
  public async sendInteractiveList(to: string, body: string, _l: string, _o: WhatsappListOption[]) {
    this.sent.push({ kind: 'list', to, body });
    return { messageId: this.id('list') };
  }
  public async sendDocument(to: string, _pdf: Buffer, _f: string, caption?: string) {
    this.sent.push({ kind: 'document', to, body: caption });
    return { messageId: this.id('doc'), mediaId: this.id('media') };
  }
  public async downloadMedia(mediaId: string): Promise<never> {
    throw new Error(`Unexpected media download ${mediaId}`);
  }
}

async function setup() {
  const transport = new Recorder();
  const { app } = await buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      geminiApiKey: '',
      whatsappVerifyToken: 'test-verify-char-wa',
    },
    whatsappTransport: transport,
    logger: false,
  });
  await app.ready();
  let seq = 0;
  const post = async (message: Record<string, unknown>) => {
    seq += 1;
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload: {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'entry_char',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  messages: [{ id: `wamid-char-${seq}`, from: DEMO_OWNER_PHONE, timestamp: '1', ...message }],
                },
              },
            ],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { events: Array<{ action: string; draftId?: string }> };
  };
  const sendText = (body: string) => post({ type: 'text', text: { body } });
  const tap = (id: string) =>
    post({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } });
  return { app, transport, sendText, tap };
}

describe('characterization: WhatsApp interactive replies (cancel, pick_item, change, unknown)', () => {
  // characterization: current behaviour, see drift/bug list
  it('cancel on a live draft sends the confirmation and the draft cannot be picked from afterwards', async () => {
    const { app, transport, sendText, tap } = await setup();
    const created = await sendText('2 maggi');
    const draftId = created.events[0].draftId as string;
    expect(draftId).toBeTruthy();

    const cancelled = await tap(`cancel:${draftId}`);
    expect(cancelled.events[0]).toMatchObject({ action: 'CANCEL_DRAFT', draftId });
    expect(transport.sent.at(-1)).toMatchObject({ kind: 'text', body: 'Draft cancelled.' });

    const pick = await tap(`pick_item:${draftId}:0:some_item`);
    expect(pick.events[0]).toMatchObject({ action: 'ALREADY_FINALIZED', draftId });
    expect(transport.sent.at(-1)).toMatchObject({ kind: 'text', body: 'Draft is already cancelled.' });
    await app.close();
  });

  // characterization: current behaviour, see drift/bug list
  it('pick_item on an unknown draft says "Draft not found." and is logged as PICK_ITEM', async () => {
    const { app, transport, tap } = await setup();
    const res = await tap('pick_item:no-such-draft:0:some_item');
    expect(res.events[0]).toMatchObject({ action: 'PICK_ITEM', draftId: 'no-such-draft' });
    expect(transport.sent.at(-1)).toMatchObject({ kind: 'text', body: 'Draft not found.' });
    await app.close();
  });

  // characterization: current behaviour, see drift/bug list
  it('cancel on an unknown draft replies with the service error text and logs CANCEL_DRAFT', async () => {
    const { app, transport, tap } = await setup();
    const res = await tap('cancel:no-such-draft');
    expect(res.events[0]).toMatchObject({ action: 'CANCEL_DRAFT', draftId: 'no-such-draft' });
    const last = transport.sent.at(-1);
    expect(last?.kind).toBe('text');
    expect(last?.body).not.toBe('Draft cancelled.');
    await app.close();
  });

  // characterization: current behaviour, see drift/bug list
  it('change: replies with the swipe-reply hint and keeps the draft id from the button', async () => {
    const { app, transport, tap } = await setup();
    const res = await tap('change:draft-42');
    expect(res.events[0]).toMatchObject({ action: 'CHANGE_HINT', draftId: 'draft-42' });
    expect(transport.sent.at(-1)?.body).toContain('To change this bill, swipe-reply');
    await app.close();
  });

  // characterization: current behaviour, see drift/bug list
  it('an unrecognised button id gets the "did not recognize" reply and UNSUPPORTED', async () => {
    const { app, transport, tap } = await setup();
    const res = await tap('bogus:thing');
    expect(res.events[0].action).toBe('UNSUPPORTED');
    expect(transport.sent.at(-1)?.body).toContain('did not recognize that button action');
    await app.close();
  });
});

describe('characterization: MetaCloudWhatsappTransport', () => {
  // characterization: current behaviour, see drift/bug list
  it('without phone id or token it is not configured and returns a dev mock message id', async () => {
    const t = new MetaCloudWhatsappTransport({});
    expect(t.isConfigured).toBe(false);
    const res = await t.sendText('919999999999', 'hi');
    expect(res.messageId).toMatch(/^dev_mock_\d+$/);
  });

  // characterization: current behaviour, see drift/bug list
  it('whitespace-only credentials count as not configured', () => {
    expect(new MetaCloudWhatsappTransport({ phoneNumberId: '  ', accessToken: 'tok' }).isConfigured).toBe(false);
    expect(new MetaCloudWhatsappTransport({ phoneNumberId: '123', accessToken: ' ' }).isConfigured).toBe(false);
  });

  // characterization: current behaviour, see drift/bug list
  it('configured: posts to the Graph messages endpoint with bearer auth and returns the first message id', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.ABC' }] }), { status: 200 });
    }) as typeof fetch;
    const t = new MetaCloudWhatsappTransport({ phoneNumberId: 'PN 1', accessToken: 'tok', fetchFn });
    const res = await t.sendText('919999999999', 'hello');
    expect(res.messageId).toBe('wamid.ABC');
    expect(calls[0].url).toBe('https://graph.facebook.com/v21.0/PN%201/messages');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      messaging_product: 'whatsapp',
      to: '919999999999',
      type: 'text',
      text: { body: 'hello' },
    });
  });

  // characterization: current behaviour, see drift/bug list
  it('a non-OK Graph response throws with the status and the first 300 characters of the body', async () => {
    const fetchFn = (async () => new Response('x'.repeat(400), { status: 500 })) as typeof fetch;
    const t = new MetaCloudWhatsappTransport({ phoneNumberId: '1', accessToken: 't', fetchFn });
    await expect(t.sendText('91', 'hi')).rejects.toThrow(
      `WhatsApp Cloud API send failed (500): ${'x'.repeat(300)}`,
    );
  });

  // characterization: current behaviour, see drift/bug list
  it('an OK response with no messages array yields an undefined message id', async () => {
    const fetchFn = (async () => new Response('not json', { status: 200 })) as typeof fetch;
    const t = new MetaCloudWhatsappTransport({ phoneNumberId: '1', accessToken: 't', fetchFn });
    const res = await t.sendText('91', 'hi');
    expect(res.messageId).toBeUndefined();
  });
});
