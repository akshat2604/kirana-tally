// Translation keys for the draft-merge rules (store/draftMerge.ts).
import type { TranslationKey } from '../i18n';
import type { MergeBlockReason, MergeIneligibleReason } from './draftMerge';

export const MERGE_BLOCK_KEY: Record<MergeBlockReason, TranslationKey> = {
  READ_ONLY: 'mergeReadOnly',
  DEMO: 'mergeDemo',
  OFFLINE: 'mergeOffline',
  TOO_FEW: 'mergeNeedTwo',
  TOO_MANY: 'mergeTooMany',
};

export const MERGE_INELIGIBLE_KEY: Record<MergeIneligibleReason, TranslationKey> = {
  CLOSED: 'mergeReasonClosed',
  NOT_SALES: 'mergeReasonNotSales',
  NO_CUSTOMER: 'mergeReasonNoCustomer',
  OTHER_CUSTOMER: 'mergeReasonOtherCustomer',
  NOT_UPLOADED: 'mergeReasonNotUploaded',
  PHOTO_UNREAD: 'mergeReasonPhotoUnread',
  NO_ITEMS: 'mergeReasonNoItems',
};

/** The server's DRAFT_MERGE_REFUSED `details.reason`, grouped into what the shopkeeper needs to know. */
export function mergeRefusalKey(reason: string | undefined): TranslationKey {
  switch (reason) {
    case 'MISSING':
    case 'BILLED':
    case 'CANCELLED':
      return 'mergeRefusedGone';
    case 'NO_CUSTOMER':
    case 'CUSTOMER_MISMATCH':
      return 'mergeRefusedCustomer';
    default:
      return 'mergeRefusedOther';
  }
}
