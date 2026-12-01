import React from 'react';
import { Pressable, Text } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, radius, typography, wallet } from '../../theme';
import type { TranslationKey } from '../../i18n/translations';

/**
 * "Merge duplicates" pill in a title row (Customers, Stock). `count` is the number of
 * duplicate pairs; without it the count stays hidden. `labelKey` picks the wording.
 */
export function MergeDuplicatesPill({
  onPress,
  count,
  labelKey = 'partiesMergeDuplicatesPill',
}: {
  onPress: () => void;
  count?: number;
  labelKey?: TranslationKey;
}) {
  const { t } = useKiranStore();
  const label = count === undefined ? t(labelKey) : `${t(labelKey)} · ${count}`;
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
