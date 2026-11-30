// ---------------------------------------------------------------------------
// Meta Webhook Payload Types
// ---------------------------------------------------------------------------

export interface IncomingWhatsappMessage {
  id?: string;
  from: string;
  timestamp?: string;
  type: 'text' | 'audio' | 'image' | 'interactive' | string;
  /** Set when the shopkeeper swipe-replies to a message; `id` is the message they replied to. */
  context?: { id?: string; from?: string };
  text?: { body?: string };
  audio?: { id: string; mime_type?: string };
  image?: { id: string; mime_type?: string; caption?: string };
  interactive?: {
    type?: string;
    button_reply?: { id: string; title?: string };
    list_reply?: { id: string; title?: string };
  };
}

export interface WhatsappWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: { phone_number_id?: string; display_phone_number?: string };
        messages?: IncomingWhatsappMessage[];
      };
    }>;
  }>;
}

export interface WhatsappHandledEvent {
  messageId?: string;
  from: string;
  shopId?: string;
  action:
    | 'UNAUTHORIZED'
    | 'VOICE_DRAFT'
    | 'TEXT_DRAFT'
    | 'IMAGE_DRAFT'
    | 'PICK_PARTY'
    | 'PICK_ITEM'
    | 'CONFIRM_DRAFT'
    | 'ALREADY_FINALIZED'
    | 'NEEDS_VERIFICATION'
    | 'CANCEL_DRAFT'
    | 'CHANGE_HINT'
    | 'DRAFT_UPDATED_FROM_REPLY'
    | 'UNSUPPORTED';
  draftId?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  learnedAlias?: { entityType: 'PARTY' | 'ITEM'; entityId: string; alias: string };
}
