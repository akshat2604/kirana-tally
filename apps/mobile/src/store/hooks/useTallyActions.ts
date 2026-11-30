import { useCallback, useMemo } from 'react';
import type { UpdateShopSettingsPayload } from '../../types';
import {
  generateOfflineMastersXmlPreview,
  generateOfflineVouchersXmlPreview,
} from '../billingLogic';
import {
  importTallyMastersOffline,
  markOutboxExported,
  updateShopSettingsSnapshot,
} from '../actions/tally';
import type { KiranStoreValue } from './storeTypes';
import type { StoreCore } from './types';

export type TallyActions = Pick<
  KiranStoreValue,
  | 'updateShopSettings'
  | 'importTallyMastersXml'
  | 'exportTallyMastersXml'
  | 'exportTallyVouchersXml'
  | 'unsyncedInvoiceIds'
  | 'getInvoicePdfUrl'
  | 'getKachaPdfUrl'
  | 'getAuthHeaders'
>;

/** Shop settings, Tally XML import/export, PDF URLs and auth headers. */
export function useTallyActions(core: StoreCore, syncNow: () => Promise<void>): TallyActions {
  const { snapshot, persistSnapshot, apiRef, isOnline, role, guardWrite, showToast, t } = core;

  const updateShopSettings = useCallback(
    async (patch: UpdateShopSettingsPayload): Promise<boolean> => {
      if (!guardWrite()) return false;
      const next = updateShopSettingsSnapshot(snapshot, patch);
      if (!next) return false;
      persistSnapshot(next);
      if (snapshot.session && !snapshot.session.isDemoMode) {
        void apiRef.current.updateShop(snapshot.session.shopId, patch).catch(() => {});
      }
      return true;
    },
    [guardWrite, persistSnapshot, snapshot],
  );

  const importTallyMastersXml = useCallback(
    async (xml: string): Promise<{ items: number; parties: number } | null> => {
      if (!guardWrite() || !snapshot.shop) return null;

      if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
        const res = await apiRef.current.importTallyMasters(snapshot.session.shopId, xml);
        await syncNow();
        const totalItems = res.itemsCreated + res.itemsUpdated;
        const totalParties = res.partiesCreated + res.partiesUpdated;
        showToast(t('importSuccessToast', { items: totalItems, parties: totalParties }));
        return { items: totalItems, parties: totalParties };
      }

      const out = importTallyMastersOffline(role, snapshot, xml);
      if (!out) return null;
      persistSnapshot(out.next);
      showToast(t('importSuccessToast', { items: out.items, parties: out.parties }));
      return { items: out.items, parties: out.parties };
    },
    [guardWrite, isOnline, persistSnapshot, role, showToast, snapshot, syncNow, t],
  );

  const exportTallyMastersXml = useCallback(async (): Promise<string | null> => {
    if (!snapshot.shop) return null;
    if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
      return apiRef.current.exportTallyMasters(snapshot.session.shopId);
    }
    return generateOfflineMastersXmlPreview(snapshot.shop, snapshot.items, snapshot.parties);
  }, [isOnline, snapshot]);

  const exportTallyVouchersXml = useCallback(async (): Promise<string | null> => {
    if (!snapshot.shop) return null;
    if (snapshot.session && !snapshot.session.isDemoMode && isOnline) {
      return apiRef.current.exportTallyVouchers(snapshot.session.shopId);
    }
    const xml = generateOfflineVouchersXmlPreview(snapshot.shop, snapshot.invoices);
    // Mark local outbox events as EXPORTED_XML in demo mode
    persistSnapshot(markOutboxExported(snapshot));
    return xml;
  }, [isOnline, persistSnapshot, snapshot]);

  const unsyncedInvoiceIds = useMemo(
    () => new Set(snapshot.pendingInvoices.map((p) => p.clientEventId)),
    [snapshot.pendingInvoices],
  );

  const getInvoicePdfUrl = useCallback(
    (invoiceId: string, format: 'thermal' | 'a4'): string | null => {
      if (!snapshot.session || snapshot.session.isDemoMode) return null;
      return apiRef.current.getPdfUrl(snapshot.session.shopId, invoiceId, format);
    },
    [snapshot.session],
  );

  const getKachaPdfUrl = useCallback(
    (draftId: string): string | null => {
      if (!snapshot.session || snapshot.session.isDemoMode) return null;
      return apiRef.current.getKachaPdfUrl(snapshot.session.shopId, draftId);
    },
    [snapshot.session],
  );

  const getAuthHeaders = useCallback(() => apiRef.current.getAuthHeaders(), []);

  return {
    updateShopSettings,
    importTallyMastersXml,
    exportTallyMastersXml,
    exportTallyVouchersXml,
    unsyncedInvoiceIds,
    getInvoicePdfUrl,
    getKachaPdfUrl,
    getAuthHeaders,
  };
}
