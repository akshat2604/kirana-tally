import React, { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useKiranStore } from '../../store/useKiranStore';
import { villageFromGroup, initialsOf } from '../../store/partyGroups';
import type { DuplicateKind, DuplicatePair } from '../../store/duplicates';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { PartyWithLive } from '../../types';
import { DismissKeyboard } from '../DismissKeyboard';
import { MergeByHandSection } from './MergeDuplicatesByHand';

/** Cards shown at first and added by "Show 10 more". */
const PAGE_SIZE = 10;

const btnBase = {
  minHeight: 48,
  borderRadius: radius.md,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
  paddingHorizontal: spacing.md,
};

function fmtRupees(n: number): string {
  return Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Keep = the chosen party; duplicate = the one merged into it. A swapped pair has them exchanged. */
function orientPair(pair: DuplicatePair, swapped: boolean): { keep: PartyWithLive; duplicate: PartyWithLive } {
  return swapped ? { keep: pair.duplicate, duplicate: pair.keep } : { keep: pair.keep, duplicate: pair.duplicate };
}

interface MergeDuplicatesModalProps {
  visible: boolean;
  onClose: () => void;
  /** Duplicate pairs from `findDuplicateParties` (already without dismissed pairs). */
  pairs: readonly DuplicatePair[];
  /** Bills per customer id. */
  billCounts: ReadonlyMap<string, number>;
}

export function MergeDuplicatesModal({ visible, onClose, pairs, billCounts }: MergeDuplicatesModalProps) {
  const { t, parties, isWritable, mergeDuplicateParties, dismissDuplicatePair } = useKiranStore();
  const [kind, setKind] = useState<DuplicateKind>('LOOK_ALIKE');
  const [shown, setShown] = useState(PAGE_SIZE);
  const [swapped, setSwapped] = useState<ReadonlySet<string>>(() => new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const lookAlikeCount = useMemo(() => pairs.filter((p) => p.kind === 'LOOK_ALIKE').length, [pairs]);
  const samePhoneCount = pairs.length - lookAlikeCount;
  const tabPairs = useMemo(() => pairs.filter((p) => p.kind === kind), [pairs, kind]);
  const visiblePairs = tabPairs.slice(0, shown);

  const changeKind = (next: DuplicateKind) => {
    setKind(next);
    setShown(PAGE_SIZE);
  };

  const pairKey = (pair: DuplicatePair) => [pair.keep.id, pair.duplicate.id].sort().join('|');

  const toggleSwap = (pair: DuplicatePair) => {
    const key = pairKey(pair);
    setSwapped((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirmMerge = (keep: PartyWithLive, duplicate: PartyWithLive, key: string) => {
    Alert.alert(
      t('mergeDupConfirmTitle'),
      t('mergeDupConfirmBody', { keep: keep.name, duplicate: duplicate.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('mergeDupMerge'),
          style: 'destructive',
          onPress: () => {
            setBusyKey(key);
            void mergeDuplicateParties(keep.id, duplicate.id).finally(() => setBusyKey(null));
          },
        },
      ],
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: wallet.bg }} edges={['top', 'bottom']}>
      <DismissKeyboard style={{ backgroundColor: wallet.bg }}>
        <ScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.lg }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('cancel')}
              onPress={onClose}
              hitSlop={4}
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: wallet.card, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={{ fontFamily: fontFamily.medium, fontSize: 22, color: wallet.ink }}>‹</Text>
            </Pressable>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.title, color: wallet.ink }}>
              {t('mergeDupTitle')}
            </Text>
          </View>

          <View style={{ backgroundColor: wallet.hero, borderRadius: 24, padding: spacing.lg, gap: spacing.md }}>
            <View>
              <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.heroLabel }}>
                {t('mergeDupHeroLabel')}
              </Text>
              <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.hero, color: wallet.money }}>
                {pairs.length}
              </Text>
            </View>
            <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: '#2A2A2A' }}>
              <KindTab
                label={`${t('mergeDupTabLookAlike')} · ${lookAlikeCount}`}
                active={kind === 'LOOK_ALIKE'}
                onPress={() => changeKind('LOOK_ALIKE')}
              />
              <KindTab
                label={`${t('mergeDupTabSamePhone')} · ${samePhoneCount}`}
                active={kind === 'SAME_PHONE'}
                onPress={() => changeKind('SAME_PHONE')}
              />
            </View>
          </View>

          {visiblePairs.length === 0 && (
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.text, color: wallet.secondary, textAlign: 'center', paddingVertical: spacing.lg }}>
              {t('mergeDupEmpty')}
            </Text>
          )}

          {visiblePairs.map((pair) => {
            const key = pairKey(pair);
            const { keep, duplicate } = orientPair(pair, swapped.has(key));
            return (
              <PairCard
                key={key}
                keep={keep}
                duplicate={duplicate}
                keepBills={billCounts.get(keep.id) ?? 0}
                duplicateBills={billCounts.get(duplicate.id) ?? 0}
                busy={busyKey === key}
                disabled={!isWritable}
                onSwap={() => toggleSwap(pair)}
                onMerge={() => confirmMerge(keep, duplicate, key)}
                onNotSame={() => dismissDuplicatePair(keep.id, duplicate.id)}
              />
            );
          })}

          {tabPairs.length > shown && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShown((n) => n + PAGE_SIZE)}
              style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>
                {t('mergeDupShowMore')}
              </Text>
            </Pressable>
          )}

          <MergeByHandSection parties={parties} disabled={!isWritable} onMerge={confirmMerge} />
        </ScrollView>
      </DismissKeyboard>
      </SafeAreaView>
    </Modal>
  );
}

function KindTab({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        flexGrow: 1,
        minHeight: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? wallet.card : 'transparent',
      }}
    >
      <Text style={{ fontFamily: active ? fontFamily.semibold : fontFamily.regular, fontSize: typography.small, color: active ? wallet.ink : wallet.heroLink }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One customer row in a pair. The kept row is dark with a green initial; the other is light. */
function PartyLine({
  party,
  primary,
  billsLabel,
  onPress,
  badge,
}: {
  party: PartyWithLive;
  primary: boolean;
  billsLabel: string;
  onPress?: () => void;
  badge: React.ReactNode;
}) {
  const village = villageFromGroup(party.group);
  const subtitle = [village, billsLabel].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: primary ? wallet.hero : '#F1F3EF',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.text, color: primary ? wallet.money : wallet.ink }}>
          {initialsOf(party.name)}
        </Text>
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1 }}>
        <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>{party.name}</Text>
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>{subtitle}</Text>
      </View>
      {badge}
    </Pressable>
  );
}

function PairCard({
  keep,
  duplicate,
  keepBills,
  duplicateBills,
  busy,
  disabled,
  onSwap,
  onMerge,
  onNotSame,
}: {
  keep: PartyWithLive;
  duplicate: PartyWithLive;
  keepBills: number;
  duplicateBills: number;
  busy: boolean;
  disabled: boolean;
  onSwap: () => void;
  onMerge: () => void;
  onNotSame: () => void;
}) {
  const { t } = useKiranStore();
  const billsText = (n: number) => (n > 0 ? t('mergeDupBills', { count: String(n) }) : t('mergeDupNoBills'));
  const balanceText = (p: PartyWithLive) => (p.liveBalance !== 0 ? `₹${fmtRupees(p.liveBalance)}` : '₹0');

  return (
    <View style={{ backgroundColor: wallet.card, borderRadius: 24, borderWidth: 1, borderColor: wallet.cardBorder, padding: spacing.md, gap: spacing.md }}>
      <PartyLine
        party={keep}
        primary
        billsLabel={billsText(keepBills)}
        badge={
          <View style={{ backgroundColor: wallet.softGreen, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.small, color: wallet.softGreenText }}>
              {t('mergeDupKeep')}
            </Text>
          </View>
        }
      />
      <PartyLine
        party={duplicate}
        primary={false}
        billsLabel={billsText(duplicateBills)}
        onPress={disabled ? undefined : onSwap}
        badge={
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {balanceText(duplicate)}
          </Text>
        }
      />
      {!disabled && (
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
          {t('mergeDupSwapHint')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Pressable
          accessibilityRole="button"
          disabled={disabled || busy}
          onPress={onMerge}
          style={({ pressed }) => ({ ...btnBase, flexGrow: 1, backgroundColor: wallet.hero, opacity: disabled ? 0.4 : pressed ? 0.85 : 1 })}
        >
          <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.heroText }}>{t('mergeDupMerge')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={onNotSame}
          style={({ pressed }) => ({
            ...btnBase,
            flexGrow: 1,
            borderWidth: 1,
            borderColor: wallet.cardBorder,
            backgroundColor: wallet.card,
            opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
          })}
        >
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.text, color: wallet.ink }}>{t('mergeDupNotSame')}</Text>
        </Pressable>
      </View>
    </View>
  );
}
