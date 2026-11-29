import { describe, expect, it } from 'vitest';
import type { InvoiceLineInput } from '@kirana/shared';
import { buildServer } from '../src/server.js';
import { DEMO_OWNER_PHONE } from '../src/db/index.js';
import {
  applyVoiceLinesToDraftLines,
  type WhatsappButton,
  type WhatsappListOption,
  type WhatsappMediaDownload,
  type WhatsappTransport,
} from '../src/services/whatsapp.js';
import type { ParsedLineResolution } from '../src/services/gemini.js';
import type { DraftBillRecord } from '../src/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface SentMessage {
  kind: 'text' | 'buttons' | 'list' | 'document';
  to: string;
  body?: string;
  buttons?: WhatsappButton[];
  messageId: string;
}

/** Records every outbound message and returns a unique id for each one. */
class RecordingTransport implements WhatsappTransport {
  public readonly sent: SentMessage[] = [];
  private counter = 0;

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }

  public async sendText(to: string, body: string): Promise<{ messageId?: string }> {
    const messageId = this.nextId('txt');
    this.sent.push({ kind: 'text', to, body, messageId });
    return { messageId };
  }

  public async sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
  ): Promise<{ messageId?: string }> {
    const messageId = this.nextId('btn');
    this.sent.push({ kind: 'buttons', to, body, buttons, messageId });
    return { messageId };
  }

  public async sendInteractiveList(
    to: string,
    body: string,
    _buttonLabel: string,
    _options: WhatsappListOption[],
  ): Promise<{ messageId?: string }> {
    const messageId = this.nextId('list');
    this.sent.push({ kind: 'list', to, body, messageId });
    return { messageId };
  }

  public async sendDocument(
    to: string,
    _pdf: Buffer,
    _filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }> {
    const messageId = this.nextId('doc');
    this.sent.push({ kind: 'document', to, body: caption, messageId });
    return { messageId, mediaId: this.nextId('media') };
  }

  public async downloadMedia(mediaId: string): Promise<WhatsappMediaDownload> {
    throw new Error(`Unexpected media download ${mediaId}`);
  }

  public lastOutbound(kind?: SentMessage['kind']): SentMessage {
    const found = [...this.sent].reverse().find((m) => !kind || m.kind === kind);
    if (!found) throw new Error(`No outbound ${kind ?? 'message'} recorded`);
    return found;
  }
}

async function setup() {
  const transport = new RecordingTransport();
  const { app, ctx } = await buildServer({
    config: {
      nodeEnv: 'test',
      seedDemoShop: true,
      databaseUrl: undefined,
      // Empty key: the deterministic text parser runs instead of Gemini.
      geminiApiKey: '',
      whatsappVerifyToken: 'test-verify-linking',
    },
    whatsappTransport: transport,
    logger: false,
  });
  await app.ready();

  let msgSeq = 0;
  const postMessage = async (message: Record<string, unknown>) => {
    msgSeq += 1;
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload: {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'entry_1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  messages: [
                    { id: `wamid-linking-${msgSeq}`, from: DEMO_OWNER_PHONE, timestamp: '1', ...message },
                  ],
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

  const sendText = (body: string, context?: { id: string }) =>
    postMessage({ type: 'text', text: { body }, ...(context ? { context } : {}) });

  const tapButton = (buttonId: string) =>
    postMessage({
      type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: buttonId, title: 'x' } },
    });

  const shop = (await ctx.repo.findShopByWhatsappPhone(DEMO_OWNER_PHONE))!;

  const draftsNow = async (): Promise<DraftBillRecord[]> =>
    ctx.billingService.listDrafts(shop.id);

  return { app, ctx, transport, shop, sendText, tapButton, postMessage, draftsNow };
}

function line(overrides: Partial<InvoiceLineInput>): InvoiceLineInput {
  return {
    itemId: 'item_a',
    itemName: 'Item A',
    qty: 1,
    unit: 'Kg',
    rate: 10,
    isTaxInclusive: false,
    gstSlab: 0,
    ...overrides,
  } as InvoiceLineInput;
}

function voice(
  action: ParsedLineResolution['action'],
  targetItemId: string | undefined,
  draftLine?: InvoiceLineInput,
): ParsedLineResolution {
  return {
    lineIndex: 0,
    rawText: '',
    action,
    ...(targetItemId ? { targetItemId } : {}),
    ...(draftLine ? { draftLine } : {}),
    status: 'AUTO_MATCH',
    reason: '',
    itemCandidates: [],
  } as ParsedLineResolution;
}

// ---------------------------------------------------------------------------
// (a)-(d): webhook behaviour
// ---------------------------------------------------------------------------

describe('WhatsApp draft reference numbers and swipe-reply linking', () => {
  it('gives each new draft an increasing per-shop short ref', async () => {
    const { app, sendText, draftsNow } = await setup();
    try {
      await sendText('cheeni 2 kilo');
      await sendText('maggi 3');

      const drafts = (await draftsNow()).filter((d) => d.shortRef !== undefined);
      expect(drafts.length).toBeGreaterThanOrEqual(2);
      const refs = drafts.map((d) => d.shortRef as number).sort((a, b) => a - b);
      for (let i = 1; i < refs.length; i++) {
        expect(refs[i]).toBeGreaterThan(refs[i - 1]);
      }
      expect(new Set(refs).size).toBe(refs.length);
    } finally {
      await app.close();
    }
  });

  it('sends a compact draft message with the D- reference and total, and stores its message id', async () => {
    const { app, sendText, transport, draftsNow } = await setup();
    try {
      await sendText('cheeni 2 kilo aur maggi 2');
      const summary = transport.lastOutbound('buttons');

      expect(summary.body).toMatch(/^Draft D-\d+ · /m);
      expect(summary.body).toContain('Total ₹');
      expect(summary.buttons?.map((b) => b.title)).toEqual(['Make bill', 'Change', 'Cancel']);

      const draft = (await draftsNow()).find((d) => d.shortRef !== undefined)!;
      expect(draft.botMessageIds).toContain(summary.messageId);
    } finally {
      await app.close();
    }
  });

  it('updates the draft when a voice/text reply quotes the bot draft message', async () => {
    const { app, sendText, transport, draftsNow } = await setup();
    try {
      await sendText('cheeni 2 kilo aur maggi 2');
      const original = transport.lastOutbound('buttons');
      const draftBefore = (await draftsNow()).find((d) => d.botMessageIds?.includes(original.messageId))!;
      expect(draftBefore.lines.map((l) => l.itemName).some((n) => /maggi/i.test(n))).toBe(true);

      const before = transport.sent.length;
      await sendText('cheeni 3 kilo kar do, maggi hata do', { id: original.messageId });

      const draftAfter = (await draftsNow()).find((d) => d.id === draftBefore.id)!;
      const cheeni = draftAfter.lines.find((l) => /cheeni/i.test(l.itemName));
      expect(cheeni?.qty).toBe(3);
      expect(draftAfter.lines.some((l) => /maggi/i.test(l.itemName))).toBe(false);

      // A new compact summary is sent, and its id is remembered on the draft.
      const newSummary = transport.sent.slice(before).find((m) => m.kind === 'buttons');
      expect(newSummary?.body).toContain(`Draft D-${draftAfter.shortRef}`);
      expect(draftAfter.botMessageIds).toContain(newSummary?.messageId);
    } finally {
      await app.close();
    }
  });

  it('tells the shopkeeper a finalized bill is already made when replying to its draft', async () => {
    const { app, sendText, tapButton, transport, draftsNow } = await setup();
    try {
      await sendText('cheeni 2 kilo');
      const summary = transport.lastOutbound('buttons');
      const draft = (await draftsNow()).find((d) => d.botMessageIds?.includes(summary.messageId))!;

      await tapButton(`confirm:${draft.id}`);
      const before = transport.sent.length;

      await sendText('cheeni 5 kilo', { id: summary.messageId });
      const reply = transport.sent.slice(before).find((m) => m.kind === 'text');
      expect(reply?.body).toMatch(/This bill is already made \(\S+\)\. Send a new voice note for a new bill\./);
    } finally {
      await app.close();
    }
  });
});

// ---------------------------------------------------------------------------
// (e): pure line merging
// ---------------------------------------------------------------------------

describe('applyVoiceLinesToDraftLines', () => {
  it('ADD merges qty into an existing line only when itemId, unit and rate match', () => {
    const base = [line({ itemId: 'sugar', qty: 2, rate: 50, unit: 'Kg', baseQty: 2 })];

    const merged = applyVoiceLinesToDraftLines(base, [
      voice('ADD', 'sugar', line({ itemId: 'sugar', qty: 1, rate: 50, unit: 'Kg', baseQty: 1 })),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].qty).toBe(3);
    expect(merged[0].baseQty).toBe(3);

    const differentRate = applyVoiceLinesToDraftLines(base, [
      voice('ADD', 'sugar', line({ itemId: 'sugar', qty: 1, rate: 55, unit: 'Kg' })),
    ]);
    expect(differentRate).toHaveLength(2);

    const differentUnit = applyVoiceLinesToDraftLines(base, [
      voice('ADD', 'sugar', line({ itemId: 'sugar', qty: 1, rate: 50, unit: 'Gm' })),
    ]);
    expect(differentUnit).toHaveLength(2);
  });

  it('SET replaces the lines for the target item in place, or appends when there are none', () => {
    const base = [
      line({ itemId: 'sugar', qty: 2, rate: 50 }),
      line({ itemId: 'maggi', itemName: 'Maggi', qty: 1, rate: 14, unit: 'Pcs' }),
    ];

    const replaced = applyVoiceLinesToDraftLines(base, [
      voice('SET', 'sugar', line({ itemId: 'sugar', qty: 3, rate: 50 })),
    ]);
    expect(replaced.map((l) => [l.itemId, l.qty])).toEqual([
      ['sugar', 3],
      ['maggi', 1],
    ]);

    const appended = applyVoiceLinesToDraftLines(base, [
      voice('SET', 'tea', line({ itemId: 'tea', itemName: 'Tea', qty: 1, rate: 100 })),
    ]);
    expect(appended.map((l) => l.itemId)).toEqual(['sugar', 'maggi', 'tea']);
  });

  it('REMOVE deletes the lines for the target item', () => {
    const base = [
      line({ itemId: 'sugar', qty: 2 }),
      line({ itemId: 'maggi', itemName: 'Maggi', qty: 1, rate: 14, unit: 'Pcs' }),
    ];
    const result = applyVoiceLinesToDraftLines(base, [voice('REMOVE', 'maggi')]);
    expect(result.map((l) => l.itemId)).toEqual(['sugar']);
  });

  it('does not mutate the input lines', () => {
    const base = [line({ itemId: 'sugar', qty: 2, rate: 50 })];
    applyVoiceLinesToDraftLines(base, [
      voice('ADD', 'sugar', line({ itemId: 'sugar', qty: 1, rate: 50 })),
    ]);
    expect(base[0].qty).toBe(2);
  });
});
