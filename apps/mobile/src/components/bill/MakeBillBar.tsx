import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, wallet } from '../../theme';
import { VoiceMicButton } from '../VoiceMicButton';

interface MakeBillBarProps {
  /** Small line above the total, e.g. "2 items · 1 to check". */
  summary: string;
  total: number;
  /** Disabled when read-only, empty, or a bill is being saved. */
  disabled: boolean;
  busy: boolean;
  /** The mic stays usable on an empty bill; it only needs write access. */
  micDisabled: boolean;
  onMakeBill: () => void;
}

/** Fixed bottom row (BillV2): black Make bill bar with the money total, and the green mic beside it. */
export function MakeBillBar({ summary, total, disabled, busy, micDisabled, onMakeBill }: MakeBillBarProps) {
  const { t } = useKiranStore();
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onMakeBill}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ disabled, busy }}
        style={[styles.bar, disabled && styles.disabled]}
      >
        <View style={styles.left}>
          <Text style={styles.summary} numberOfLines={1}>
            {summary}
          </Text>
          <Text style={styles.total}>{formatRupees(total)}</Text>
        </View>
        <Text style={styles.button}>{t('makeBillBtn')}</Text>
      </Pressable>
      <VoiceMicButton disabled={micDisabled} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bar: {
    flex: 1,
    height: 64,
    borderRadius: 20,
    backgroundColor: wallet.hero,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    gap: 12,
  },
  left: { flex: 1, gap: 2 },
  summary: { fontSize: 12, fontFamily: fontFamily.regular, color: wallet.heroLabel },
  total: {
    fontSize: 16,
    fontFamily: fontFamily.semibold,
    color: wallet.money,
    fontVariant: ['tabular-nums'],
  },
  button: { fontSize: 14, fontFamily: fontFamily.medium, color: wallet.heroText },
  disabled: { opacity: 0.5 },
});
