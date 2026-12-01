import React, { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import type { ItemDuplicatePair } from '../../store/itemDuplicates';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { StockItemWithLive } from '../../types';
import { DismissKeyboard } from '../DismissKeyboard';
import { MergeItemsByHandSection } from './MergeItemsByHand';

/** Cards shown at first and added by "Show 10 more". */
const PAGE_SIZE = 10;

const btnBase = {
  minHeight: 48,
  borderRadius: radius.md,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
  paddingHorizontal: spacing.md,
};

/** Keep = the chosen item; duplicate = the one merged into it. A swapped pair has them exchanged. */
function orientPair(pair: ItemDuplicatePair, swapped: boolean): { keep: StockItemWithLive; duplicate: StockItemWithLive } {
  return swapped ? { keep: pair.duplicate, duplicate: pair.keep } : { keep: pair.keep, duplicate: pair.duplicate };
}

interface MergeItemDuplicatesModalProps {
  visible: boolean;
  onClose: () => void;
  /** Suggested pairs from `findDuplicateItems` (already without dismissed pairs). */
  pairs: readonly ItemDuplicatePair[];
  /** Invoice lines per item id. */
  saleCounts: ReadonlyMap<string, number>;
}

export function MergeItemDuplicatesModal({ visible, onClose, pairs, saleCounts }: MergeItemDuplicatesModalProps) {
  const { t, items, isWritable, mergeDuplicateItems, dismissDuplicateItemPair } = useKiranStore();
  const [shown, setShown] = useState(PAGE_SIZE);
  const [swapped, setSwapped] = useState<ReadonlySet<string>>(() => new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const visiblePairs = useMemo(() => pairs.slice(0, shown), [pairs, shown]);

  const pairKey = (pair: ItemDuplicatePair) => [pair.keep.id, pair.duplicate.id].sort().join('|');

  const toggleSwap = (pair: ItemDuplicatePair) => {
    const key = pairKey(pair);
    setSwapped((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirmMerge = (keep: StockItemWithLive, duplicate: StockItemWithLive, key: string) => {
    Alert.alert(
      t('itemDupConfirmTitle'),
      t('itemDupConfirmBody', { keep: keep.name, duplicate: duplicate.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('mergeDupMerge'),
          style: 'destructive',
          onPress: () => {
            setBusyKey(key);
            void mergeDuplicateItems(keep.id, duplicate.id).finally(() => setBusyKey(null));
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
                {t('itemDupHeroLabel')}
              </Text>
              <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.hero, color: wallet.money }}>
                {pairs.length}
              </Text>
            </View>
          </View>

          {visiblePairs.length === 0 && (
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.text, color: wallet.secondary, textAlign: 'center', paddingVertical: spacing.lg }}>
              {t('itemDupEmpty')}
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
                keepSales={saleCounts.get(keep.id) ?? 0}
                duplicateSales={saleCounts.get(duplicate.id) ?? 0}
                busy={busyKey === key}
                disabled={!isWritable}
                onSwap={() => toggleSwap(pair)}
                onMerge={() => confirmMerge(keep, duplicate, key)}
                onNotSame={() => dismissDuplicateItemPair(keep.id, duplicate.id)}
              />
            );
          })}

          {pairs.length > shown && (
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

          <MergeItemsByHandSection items={items} disabled={!isWritable} onMerge={confirmMerge} />
        </ScrollView>
      </DismissKeyboard>
      </SafeAreaView>
    </Modal>
  );
}

/** "₹price · GST n% · Stock q unit · n sales" for one item. */
function itemDetail(item: StockItemWithLive, sales: number, t: ReturnType<typeof useKiranStore>['t']): string {
  const gst = item.gstPending ? t('gstPendingBadge') : `GST ${item.gstSlab}%`;
  const stock = t('itemDupStock', { qty: String(item.liveStock), unit: item.baseUnit });
  const sold = sales > 0 ? t('itemDupSales', { count: String(sales) }) : t('itemDupNoSales');
  return [`₹${formatRupees(item.sellingPrice)}`, gst, stock, sold].join(' · ');
}

/** One product in a pair. The kept row is dark with a green initial; the other is light. */
function ItemLine({
  item,
  primary,
  detail,
  onPress,
  badge,
}: {
  item: StockItemWithLive;
  primary: boolean;
  detail: string;
  onPress?: () => void;
  badge: React.ReactNode;
}) {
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
          {item.name.trim().charAt(0).toUpperCase() || '?'}
        </Text>
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1 }}>
        <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>{item.name}</Text>
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>{detail}</Text>
      </View>
      {badge}
    </Pressable>
  );
}

function PairCard({
  keep,
  duplicate,
  keepSales,
  duplicateSales,
  busy,
  disabled,
  onSwap,
  onMerge,
  onNotSame,
}: {
  keep: StockItemWithLive;
  duplicate: StockItemWithLive;
  keepSales: number;
  duplicateSales: number;
  busy: boolean;
  disabled: boolean;
  onSwap: () => void;
  onMerge: () => void;
  onNotSame: () => void;
}) {
  const { t } = useKiranStore();

  return (
    <View style={{ backgroundColor: wallet.card, borderRadius: 24, borderWidth: 1, borderColor: wallet.cardBorder, padding: spacing.md, gap: spacing.md }}>
      <ItemLine
        item={keep}
        primary
        detail={itemDetail(keep, keepSales, t)}
        badge={
          <View style={{ backgroundColor: wallet.softGreen, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.small, color: wallet.softGreenText }}>
              {t('mergeDupKeep')}
            </Text>
          </View>
        }
      />
      <ItemLine
        item={duplicate}
        primary={false}
        detail={itemDetail(duplicate, duplicateSales, t)}
        onPress={disabled ? undefined : onSwap}
        badge={null}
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
