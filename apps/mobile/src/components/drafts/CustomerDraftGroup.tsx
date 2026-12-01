import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { radius, spacing, wallet } from '../../theme';
import type { MobileDraft } from '../../types';
import type { DraftCustomerGroup } from '../../store/draftMerge';
import { ui } from '../../screens/ui';
import { DraftRow } from './DraftRow';
import { customerGroupTappable } from './draftGroups';

/** One customer on the By customer view: a header (name, draft count, total), then the read-only draft rows. */
export function CustomerDraftGroup({ group, drafts }: { group: DraftCustomerGroup; drafts: MobileDraft[] }) {
  const { t, openCustomerPage } = useKiranStore();
  const tappable = customerGroupTappable(group);
  const name = tappable ? group.name : t('customerGroupNoCustomer');

  const label = (
    <>
      <Text style={styles.name} numberOfLines={1}>
        {name}
      </Text>
      <Text style={ui.muted}>{t('customerGroupDraftsCount', { count: String(group.count) })}</Text>
    </>
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          {tappable && group.partyId ? (
            <Pressable onPress={() => openCustomerPage(group.partyId!)} accessibilityRole="button">
              {label}
            </Pressable>
          ) : (
            label
          )}
        </View>
        <Text style={styles.total}>{formatRupees(group.total)}</Text>
      </View>
      {drafts.map((d) => (
        <DraftRow key={d.id} draft={d} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.md, gap: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: wallet.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    padding: spacing.md,
  },
  headerText: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '700', color: wallet.ink },
  total: { fontSize: 16, fontWeight: '700', color: wallet.ink, marginLeft: spacing.sm },
});
