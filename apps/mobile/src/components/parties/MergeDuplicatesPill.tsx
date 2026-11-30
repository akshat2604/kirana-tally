import React from 'react';
import { Pressable, Text } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, radius, typography, wallet } from '../../theme';

/**
 * "Merge duplicates" pill in the Customers title row. Package D can pass `count`
 * (number of duplicate pairs) once that is computed; without it the count stays hidden.
 */
export function MergeDuplicatesPill({ onPress, count }: { onPress: () => void; count?: number }) {
  const { t } = useKiranStore();
  const label =
    count === undefined ? t('partiesMergeDuplicatesPill') : `${t('partiesMergeDuplicatesPill')} · ${count}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: radius.md,
        backgroundColor: wallet.bg,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.small, color: wallet.ink }}>{label}</Text>
    </Pressable>
  );
}
