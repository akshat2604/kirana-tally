import React from 'react';
import { ScrollView, Text } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { DraftRow } from '../components/drafts/DraftRow';
import { Button, EmptyState, ui } from './ui';

/** Orders tab: a read-only accordion of drafts. All work on a draft happens on the Bill tab. */
export function DraftsScreen() {
  const { t, drafts, session, addDemoKachaSlip, isWritable } = useKiranStore();
  const open = drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED');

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
        open.map((d) => <DraftRow key={d.id} draft={d} />)
      )}
    </ScrollView>
  );
}
