import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { radius, spacing, wallet } from '../../theme';
import type { OrdersView } from './draftGroups';

/** Segmented switch on the Orders tab: By date (default) / By customer. The choice lives in component state. */
export function OrdersViewSwitch({ view, onChange }: { view: OrdersView; onChange: (next: OrdersView) => void }) {
  const { t } = useKiranStore();
  const options: { value: OrdersView; label: string }[] = [
    { value: 'DATE', label: t('ordersViewByDate') },
    { value: 'CUSTOMER', label: t('ordersViewByCustomer') },
  ];
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((opt) => {
        const active = opt.value === view;
        return (
          <Pressable
            key={opt.value}
            style={[styles.segment, active && styles.segmentActive]}
            onPress={() => onChange(opt.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.label, active && styles.labelActive]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: wallet.bg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    padding: spacing.xs,
    marginTop: spacing.sm,
  },
  segment: { flex: 1, paddingVertical: spacing.sm, alignItems: 'center', borderRadius: radius.pill },
  segmentActive: { backgroundColor: wallet.hero },
  label: { fontSize: 14, fontWeight: '600', color: wallet.secondary },
  labelActive: { color: wallet.heroText },
});
