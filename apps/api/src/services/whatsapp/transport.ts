export interface WhatsappButton {
  id: string;
  /** Meta Cloud API enforces a 20-character max button title. */
  title: string;
}

export interface WhatsappListOption {
  id: string;
  /** Meta Cloud API enforces a 24-character max row title. */
  title: string;
  /** Meta Cloud API enforces a 72-character max row description. */
  description?: string;
}

export interface WhatsappMediaDownload {
  buffer: Buffer;
  mimeType: string;
}

export interface WhatsappTransport {
  sendText(to: string, body: string): Promise<{ messageId?: string }>;
  sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
    footer?: string,
  ): Promise<{ messageId?: string }>;
  sendInteractiveList(
    to: string,
    body: string,
    buttonLabel: string,
    options: WhatsappListOption[],
    footer?: string,
  ): Promise<{ messageId?: string }>;
  sendDocument(
    to: string,
    pdfBuffer: Buffer,
    filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }>;
  downloadMedia(mediaId: string): Promise<WhatsappMediaDownload>;
}

export function isWhatsappTransport(value: unknown): value is WhatsappTransport {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['sendText'] === 'function' &&
    typeof candidate['sendInteractiveButtons'] === 'function' &&
    typeof candidate['sendDocument'] === 'function' &&
    typeof candidate['downloadMedia'] === 'function'
  );
}

export interface MetaCloudTransportOptions {
  phoneNumberId?: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
  graphApiVersion?: string;
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  return clean.length <= maxLen ? clean : clean.slice(0, maxLen).trim();
}

export class MetaCloudWhatsappTransport implements WhatsappTransport {
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly fetchFn: typeof fetch;
  private readonly graphBaseUrl: string;

  constructor(options: MetaCloudTransportOptions = {}) {
    this.phoneNumberId = options.phoneNumberId?.trim() ?? '';
    this.accessToken = options.accessToken?.trim() ?? '';
    this.fetchFn = options.fetchFn ?? fetch;
    const version = options.graphApiVersion ?? 'v21.0';
    this.graphBaseUrl = `https://graph.facebook.com/${version}`;
  }

  public get isConfigured(): boolean {
    return this.phoneNumberId.length > 0 && this.accessToken.length > 0;
  }

  private async postMessage(payload: Record<string, unknown>): Promise<{ messageId?: string }> {
    if (!this.isConfigured) {
      return { messageId: `dev_mock_${Date.now()}` };
    }

    const res = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(this.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          ...payload,
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`WhatsApp Cloud API send failed (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
    };
    return { messageId: data.messages?.[0]?.id };
  }

  public async sendText(to: string, body: string): Promise<{ messageId?: string }> {
    return this.postMessage({
      to,
      type: 'text',
      text: { body },
    });
  }

  public async sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsappButton[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    const safeButtons = buttons.slice(0, 3).map((b) => ({
      type: 'reply',
      reply: {
        id: b.id,
        title: truncateText(b.title, 20),
      },
    }));

    return this.postMessage({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        ...(footer ? { footer: { text: truncateText(footer, 60) } } : {}),
        action: { buttons: safeButtons },
      },
    });
  }

  public async sendInteractiveList(
    to: string,
    body: string,
    buttonLabel: string,
    options: WhatsappListOption[],
    footer?: string,
  ): Promise<{ messageId?: string }> {
    const rows = options.slice(0, 10).map((opt) => ({
      id: opt.id,
      title: truncateText(opt.title, 24),
      ...(opt.description
        ? { description: truncateText(opt.description, 72) }
        : {}),
    }));

    return this.postMessage({
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: body },
        ...(footer ? { footer: { text: truncateText(footer, 60) } } : {}),
        action: {
          button: truncateText(buttonLabel, 20),
          sections: [{ title: 'Options', rows }],
        },
      },
    });
  }

  public async sendDocument(
    to: string,
    pdfBuffer: Buffer,
    filename: string,
    caption?: string,
  ): Promise<{ messageId?: string; mediaId?: string }> {
    if (!this.isConfigured) {
      return {
        messageId: `dev_mock_doc_${Date.now()}`,
        mediaId: `dev_mock_media_${Date.now()}`,
      };
    }

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append(
      'file',
      new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }),
      filename,
    );

    const uploadRes = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(this.phoneNumberId)}/media`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: form,
      },
    );

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media upload failed (${uploadRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const uploadData = (await uploadRes.json()) as { id?: string };
    const mediaId = uploadData.id;
    if (!mediaId) {
      throw new Error('WhatsApp media upload did not return a media id');
    }

    const msgRes = await this.postMessage({
      to,
      type: 'document',
      document: {
        id: mediaId,
        filename,
        ...(caption ? { caption } : {}),
      },
    });

    return { messageId: msgRes.messageId, mediaId };
  }

  public async downloadMedia(mediaId: string): Promise<WhatsappMediaDownload> {
    if (!this.isConfigured) {
      throw new Error(
        'WhatsApp Cloud API credentials are not configured; cannot download media',
      );
    }

    const metaRes = await this.fetchFn(
      `${this.graphBaseUrl}/${encodeURIComponent(mediaId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.accessToken}` },
      },
    );

    if (!metaRes.ok) {
      const errText = await metaRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media lookup failed (${metaRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const meta = (await metaRes.json()) as { url?: string; mime_type?: string };
    if (!meta.url) {
      throw new Error('WhatsApp media metadata missing download url');
    }

    const binRes = await this.fetchFn(meta.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });

    if (!binRes.ok) {
      const errText = await binRes.text().catch(() => '');
      throw new Error(
        `WhatsApp media download failed (${binRes.status}): ${errText.slice(0, 300)}`,
      );
    }

    const arrBuf = await binRes.arrayBuffer();
    return {
      buffer: Buffer.from(arrBuf),
      mimeType:
        meta.mime_type ?? binRes.headers.get('content-type') ?? 'application/octet-stream',
    };
  }
}
