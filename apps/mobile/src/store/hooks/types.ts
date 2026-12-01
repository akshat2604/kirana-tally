// Shared core handed to every domain hook: refs, state, setters and helpers owned by KiranProvider.
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { FinalizedInvoice, PaymentMode } from '@kirana/shared';
import type { KiranStorage } from '../../db/storage';
import type { TranslationKey } from '../../i18n';
import type { KiranApiClient } from '../../services/api';
import type {
  AppPersistedSnapshot,
  AppTab,
  CartLine,
  ClarificationRequest,
  DeviceRole,
  KnowledgeItemSummary,
  PartyWithLive,
  StockItemWithLive,
  UnreadNote,
} from '../../types';

export type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

export interface StoreCore {
  storageRef: MutableRefObject<KiranStorage>;
  apiRef: MutableRefObject<KiranApiClient>;

  isReady: boolean;
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;

  snapshot: AppPersistedSnapshot;
  /** Latest snapshot, for actions that run several writes in a row or read after an await. */
  snapshotRef: MutableRefObject<AppPersistedSnapshot>;
  setSnapshot: Dispatch<SetStateAction<AppPersistedSnapshot>>;
  persistSnapshot: (next: AppPersistedSnapshot) => void;

  role: DeviceRole;
  isWritable: boolean;
  t: Translate;
  guardWrite: () => boolean;
  showToast: (message: string) => void;
  toastMessage: string | null;

  cart: CartLine[];
  /** Latest committed cart, for reads that happen after an await (voice results). */
  cartRef: MutableRefObject<CartLine[]>;
  setCart: Dispatch<SetStateAction<CartLine[]>>;
  /** Identifies the bill being built; a late voice result joins only while this bill is open. */
  billSessionRef: MutableRefObject<string>;
  /** The draft the open bill was loaded from. */
  sourceDraftId: string | undefined;
  setSourceDraftId: Dispatch<SetStateAction<string | undefined>>;
  voiceLogIds: string[];
  setVoiceLogIds: Dispatch<SetStateAction<string[]>>;
  unreadNotes: UnreadNote[];
  setUnreadNotes: Dispatch<SetStateAction<UnreadNote[]>>;
  selectedParty: PartyWithLive | null;
  selectedPartyRef: MutableRefObject<PartyWithLive | null>;
  setSelectedParty: (party: PartyWithLive | null) => void;
  suggestedParties: PartyWithLive[];
  setSuggestedParties: Dispatch<SetStateAction<PartyWithLive[]>>;
  suggestedCustomerName: string | null;
  setSuggestedCustomerName: Dispatch<SetStateAction<string | null>>;
  dismissSuggestedCustomerName: () => void;
  paymentMode: PaymentMode;
  setPaymentMode: Dispatch<SetStateAction<PaymentMode>>;
  lastFinalizedInvoice: FinalizedInvoice | null;
  setLastFinalizedInvoice: Dispatch<SetStateAction<FinalizedInvoice | null>>;
  activeClarification: ClarificationRequest | null;
  setActiveClarification: Dispatch<SetStateAction<ClarificationRequest | null>>;

  isOnline: boolean;
  setIsOnline: Dispatch<SetStateAction<boolean>>;
  isSyncing: boolean;
  setIsSyncing: Dispatch<SetStateAction<boolean>>;
  lastSyncError: string | undefined;
  setLastSyncError: Dispatch<SetStateAction<string | undefined>>;

  knowledgeItems: KnowledgeItemSummary[];
  getItemSuggestedRate: (item: StockItemWithLive) => number | undefined;
}
