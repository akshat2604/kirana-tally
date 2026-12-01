import React, { useMemo, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { groupDraftsByCustomer } from '../store/draftMerge';
import { DraftRow } from '../components/drafts/DraftRow';
import { OrdersViewSwitch } from '../components/drafts/OrdersViewSwitch';
import { CustomerDraftGroup } from '../components/drafts/CustomerDraftGroup';
import { DEFAULT_ORDERS_VIEW, ordersViewIsByCustomer, type OrdersView } from '../components/drafts/draftGroups';
import { Button, EmptyState, ui } from './ui';

/**
 * Orders tab: a read-only accordion of drafts. All work on a draft happens on the Bill tab.
 * "By date" is the list; "By customer" groups the same open drafts by customer.
 */
export function DraftsScreen() {
  const { t, drafts, parties, draftEdits, session, addDemoKachaSlip, isWritable } = useKiranStore();
  const [view, setView] = useState<OrdersView>(DEFAULT_ORDERS_VIEW);
  const open = drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED');
  const groups = useMemo(() => groupDraftsByCustomer(drafts, parties, draftEdits), [drafts, parties, draftEdits]);
  const draftById = useMemo(() => new Map(open.map((d) => [d.id, d])), [open]);

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.scroll}>
      <Text style={ui.sectionTitle}>{t('draftsTitle')}</Text>
      <Text style={ui.muted}>{t('draftsSubtitle')}</Text>
      {session?.isDemoMode && isWritable && (
        <Button small variant="outline" label={t('addSampleKachaBtn')} onPress={addDemoKachaSlip} />
      )}

      {open.length === 0 ? (
        <EmptyState title={t('draftsEmptyTitle')} hint={t('draftsEmptyDesc')} />
      ) : (
        <>
          <OrdersViewSwitch view={view} onChange={setView} />
          {ordersViewIsByCustomer(view)
            ? groups.map((group) => (
                <CustomerDraftGroup
                  key={group.key}
                  group={group}
                  drafts={group.draftIds.map((id) => draftById.get(id)).filter((d) => d !== undefined)}
                />
              ))
            : open.map((d) => <DraftRow key={d.id} draft={d} />)}
        </>
      )}
    </ScrollView>
  );
}
