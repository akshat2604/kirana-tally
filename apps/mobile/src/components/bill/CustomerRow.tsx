import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, typography, wallet } from '../../theme';
import { StatusPill } from '../StatusPill';
import { initialsFor } from './heroSummary';

interface CustomerRowProps {
  /** Selected customer's name, or the "not chosen" prompt. */
  name: string;
  /** True when a customer is selected (shows initials, not the person icon). */
  hasCustomer: boolean;
  /** Customer's live balance in rupees; a positive value shows the pink Udhaar pill. */
  balance: number;
  onPress: () => void;
}

/** White customer card (BillV2): initials, name, pink Udhaar pill when the customer owes, chevron. */
export function CustomerRow({ name, hasCustomer, balance, onPress }: CustomerRowProps) {
  const { t } = useKiranStore();
  return (
    <Pressable style={styles.card} onPress={onPress} accessibilityRole="button">
      <View style={styles.avatar}>
        {hasCustomer ? (
          <Text style={styles.avatarText}>{initialsFor(name)}</Text>
        ) : (
          <Ionicons name="person-outline" size={18} color={wallet.ink} />
        )}
      </View>
      <Text style={hasCustomer ? styles.name : styles.prompt} numberOfLines={1}>
        {name}
      </Text>
      {hasCustomer && balance > 0 ? (
        <StatusPill kind="udhaar" label={t('heroUdhaarPill', { amount: formatRupees(balance) })} />
      ) : null}
      <Text style={styles.link}>{t('billChangeLink')}</Text>
      <Ionicons name="chevron-forward" size={16} color={wallet.chevron} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    borderRadius: 20,
    backgroundColor: wallet.card,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 12, fontFamily: fontFamily.semibold, color: wallet.money },
  name: { flex: 1, fontSize: typography.text, fontFamily: fontFamily.medium, color: wallet.ink },
  prompt: { flex: 1, fontSize: typography.text, fontFamily: fontFamily.regular, color: wallet.secondary },
  link: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: wallet.ink },
});
