import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import type { PartyWithLive } from '../../types';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, typography, wallet } from '../../theme';
import { PartyAvatar, RECENT_TONES } from './PartyAvatar';

function fmt(n: number): string {
  return Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Black "Total udhaar to collect" card: sum of positive balances and how many customers owe. */
export function UdhaarTotalCard({ total, count }: { total: number; count: number }) {
  const { t } = useKiranStore();
  return (
    <View
      accessible
      accessibilityLabel={`${t('partiesUdhaarTotalLabel')}: ₹${fmt(total)}, ${t('partiesUdhaarCountLabel', { count })}`}
      style={{
        backgroundColor: wallet.hero,
        borderRadius: 24,
        padding: 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.heroLabel }}>
          {t('partiesUdhaarTotalLabel')}
        </Text>
        <Text style={{ fontFamily: fontFamily.semibold, fontSize: 26, color: wallet.money }}>₹{fmt(total)}</Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.heroLabel }}>
          {t('partiesUdhaarFromLabel')}
        </Text>
        <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.heroText }}>
          {t('partiesUdhaarCountLabel', { count })}
        </Text>
      </View>
    </View>
  );
}

/**
 * Horizontal strip of the last customers billed. Every tile opens the customer page (balance, bills);
 * the page itself decides what a read-only phone can change. Was disabled for zero-balance customers
 * and read-only phones, which made most recent customers look dead.
 */
export function RecentCustomersStrip({
  customers,
  onPick,
}: {
  customers: PartyWithLive[];
  onPick: (party: PartyWithLive) => void;
}) {
  const { t } = useKiranStore();
  if (customers.length === 0) return null;
  return (
    <View style={{ gap: 12 }}>
      <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink }}>
        {t('partiesRecentLabel')}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={{ flexDirection: 'row', gap: 16 }}>
          {customers.map((party, index) => {
            const first = party.name.trim().split(/\s+/)[0] ?? party.name;
            return (
              <Pressable
                key={party.id}
                onPress={() => onPick(party)}
                accessibilityRole="button"
                accessibilityLabel={party.name}
                style={{ width: 64, minHeight: 44, alignItems: 'center', gap: 6 }}
              >
                <PartyAvatar name={party.name} size={56} tone={RECENT_TONES[index % RECENT_TONES.length]} />
                <Text numberOfLines={1} style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.ink }}>
                  {first}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
