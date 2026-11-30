import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { fontFamily, radius, spacing } from '../../theme';
import { wallet } from '../../theme/colors';

type FeatherName = React.ComponentProps<typeof Feather>['name'];

interface HeroAction {
  icon: FeatherName;
  label: string;
  onPress: () => void;
  disabled: boolean;
  busy?: boolean;
}

interface BatchHeroProps {
  sittingLabel: string;
  total: string;
  readyLabel: string;
  photo: HeroAction;
  gallery: HeroAction;
  bolo: HeroAction;
}

/** Black card: this sitting's total, and the Photo | Gallery | Bolo bar in white. */
export function BatchHero({ sittingLabel, total, readyLabel, photo, gallery, bolo }: BatchHeroProps) {
  return (
    <View style={styles.hero}>
      <View style={styles.summary}>
        <Text style={styles.label}>{sittingLabel}</Text>
        <Text style={styles.total}>{total}</Text>
        <Text style={styles.ready}>{readyLabel}</Text>
      </View>
      <View style={styles.bar}>
        <HeroButton {...photo} />
        <View style={styles.divider} />
        <HeroButton {...gallery} />
        <View style={styles.divider} />
        <HeroButton {...bolo} />
      </View>
    </View>
  );
}

function HeroButton({ icon, label, onPress, disabled, busy }: HeroAction) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, (disabled || pressed) && styles.actionDimmed]}
    >
      {busy ? (
        <ActivityIndicator color={wallet.ink} />
      ) : (
        <Feather name={icon} size={18} color={wallet.ink} />
      )}
      <Text style={styles.actionText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: {
    backgroundColor: wallet.hero,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.lg,
  },
  summary: { gap: 4 },
  label: { color: wallet.heroLabel, fontSize: 12, fontFamily: fontFamily.regular },
  total: {
    color: wallet.money,
    fontSize: 28,
    fontFamily: fontFamily.semibold,
    fontVariant: ['tabular-nums'],
  },
  ready: { color: wallet.heroLink, fontSize: 12, fontFamily: fontFamily.regular, paddingBottom: 4 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: wallet.card,
    borderRadius: 18,
    height: 56,
  },
  action: {
    flex: 1,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  actionDimmed: { opacity: 0.4 },
  actionText: { color: wallet.ink, fontSize: 14, fontFamily: fontFamily.medium },
  divider: { width: 1, height: 24, backgroundColor: '#E4E4E4' },
});
