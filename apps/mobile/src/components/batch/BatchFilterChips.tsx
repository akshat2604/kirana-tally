import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, status } from '../../theme';
import { wallet } from '../../theme/colors';
import { BATCH_FILTERS, type BatchFilter } from './batchFilters';

const LABELS = {
  ALL: 'kachaBatchFilterAll',
  CHECK: 'kachaBatchFilterCheck',
  READY: 'kachaBatchFilterReady',
  DONE: 'kachaBatchFilterTally',
} as const;

// Unselected chips carry their status colour; "All" is neutral. The selected chip is black.
const TONE: Record<BatchFilter, { bg: string; fg: string }> = {
  ALL: { bg: wallet.cardBorder, fg: wallet.ink },
  CHECK: status.check,
  READY: status.paid,
  DONE: status.tally,
};

export function BatchFilterChips({
  value,
  counts,
  onChange,
}: {
  value: BatchFilter;
  counts: Record<BatchFilter, number>;
  onChange: (filter: BatchFilter) => void;
}) {
  const { t } = useKiranStore();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {BATCH_FILTERS.map((filter) => {
        const selected = filter === value;
        const tone = selected ? { bg: wallet.hero, fg: wallet.card } : TONE[filter];
        return (
          <Pressable
            key={filter}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(filter)}
            style={[styles.chip, { backgroundColor: tone.bg }]}
          >
            <Text style={[styles.text, { color: tone.fg }]}>
              {`${t(LABELS[filter])} ${counts[filter]}`}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8 },
  chip: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    justifyContent: 'center',
  },
  text: { fontSize: 12, fontFamily: fontFamily.medium },
});
