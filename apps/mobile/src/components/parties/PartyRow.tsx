import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { PartyWithLive } from '../../types';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, typography, wallet } from '../../theme';
import { PartyAvatar } from './PartyAvatar';

function fmt(n: number): string {
  return Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/**
 * One customer row: avatar, name, "Last bill ..." line, and the live balance on the right.
 * `onPress` is set only when a receipt can be recorded (writable device, balance not zero).
 */
export function PartyRow({
  party,
  lastBillLabel,
  onPress,
}: {
  party: PartyWithLive;
  lastBillLabel: string;
  onPress?: () => void;
}) {
  const { t } = useKiranStore();
  const balance = party.liveBalance;
  const amountText = `₹${fmt(balance)}`;
  const sideText =
    balance > 0 ? t('partiesToCollectLabel') : balance < 0 ? t('partiesToPayLabel') : t('partiesSettledLabel');
  const sideColor = balance < 0 ? wallet.danger : wallet.secondary;

  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${party.name}, ${lastBillLabel}, ${amountText} ${sideText}`}
      accessibilityHint={onPress ? t('partiesRecordPaymentHint') : undefined}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: pressed && onPress ? 0.85 : 1,
      })}
    >
      <PartyAvatar name={party.name} size={48} />
      <View style={{ flex: 1, flexDirection: 'column' }}>
        <Text numberOfLines={1} style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>
          {party.name}
        </Text>
        <Text numberOfLines={1} style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
          {lastBillLabel}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.text, color: wallet.ink }}>{amountText}</Text>
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: sideColor }}>{sideText}</Text>
      </View>
    </Pressable>
  );
}
