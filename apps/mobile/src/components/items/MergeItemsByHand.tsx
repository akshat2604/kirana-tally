import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { StockItemWithLive } from '../../types';
import { Field } from '../../screens/ui';
import { DismissKeyboard } from '../DismissKeyboard';

/** At most this many search results per field; the full stock list is never shown. */
const MAX_RESULTS = 8;

interface MergeItemsByHandProps {
  items: readonly StockItemWithLive[];
  disabled: boolean;
  onMerge: (keep: StockItemWithLive, duplicate: StockItemWithLive, key: string) => void;
}

/** "Merge two products by hand": two search fields, one for the product to keep and one for the duplicate. */
export function MergeItemsByHandSection({ items, disabled, onMerge }: MergeItemsByHandProps) {
  const { t } = useKiranStore();
  const [open, setOpen] = useState(false);
  const [keepId, setKeepId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);

  // Picks are stored as ids and looked up each render, so an item merged away drops out by itself.
  const keep = items.find((i) => i.id === keepId) ?? null;
  const duplicate = items.find((i) => i.id === duplicateId) ?? null;
  const ready = Boolean(keep && duplicate && keep.id !== duplicate.id);

  return (
    <View style={{ backgroundColor: wallet.card, borderRadius: 20, borderWidth: 1, borderColor: wallet.cardBorder }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md }}
      >
        <View style={{ flexGrow: 1 }}>
          <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>
            {t('itemDupByHandTitle')}
          </Text>
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {t('itemDupByHandSub')}
          </Text>
        </View>
        <Text style={{ fontFamily: fontFamily.medium, fontSize: 18, color: wallet.chevron }}>{open ? '⌃' : '›'}</Text>
      </Pressable>

      {open && (
        <DismissKeyboard style={{ flexGrow: 0, flexShrink: 0, gap: spacing.md, padding: spacing.md, paddingTop: 0 }}>
          <ItemPicker
            label={t('itemDupSearchKeep')}
            items={items}
            picked={keep}
            excludeId={duplicate?.id}
            onPick={(i) => setKeepId(i.id)}
            onClear={() => setKeepId(null)}
          />
          <ItemPicker
            label={t('itemDupSearchDuplicate')}
            items={items}
            picked={duplicate}
            excludeId={keep?.id}
            onPick={(i) => setDuplicateId(i.id)}
            onClear={() => setDuplicateId(null)}
          />
          <Pressable
            accessibilityRole="button"
            disabled={!ready || disabled}
            onPress={() => {
              if (keep && duplicate) onMerge(keep, duplicate, `${keep.id}|${duplicate.id}`);
            }}
            style={({ pressed }) => ({
              minHeight: 48,
              borderRadius: radius.md,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: wallet.hero,
              opacity: !ready || disabled ? 0.4 : pressed ? 0.85 : 1,
            })}
          >
            <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.heroText }}>
              {t('mergeDupMerge')}
            </Text>
          </Pressable>
          {!ready && (
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
              {t('itemDupPickBoth')}
            </Text>
          )}
        </DismissKeyboard>
      )}
    </View>
  );
}

function ItemPicker({
  label,
  items,
  picked,
  excludeId,
  onPick,
  onClear,
}: {
  label: string;
  items: readonly StockItemWithLive[];
  picked: StockItemWithLive | null;
  excludeId: string | undefined;
  onPick: (item: StockItemWithLive) => void;
  onClear: () => void;
}) {
  const { t } = useKiranStore();
  const [query, setQuery] = useState('');

  if (picked) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderRadius: radius.md, backgroundColor: wallet.bg, paddingHorizontal: spacing.md }}>
        <Text style={{ flexGrow: 1, fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>{picked.name}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onClear} hitSlop={6} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.small, color: wallet.secondary }}>✕</Text>
        </Pressable>
      </View>
    );
  }

  const needle = query.trim().toLowerCase();
  const results = needle
    ? items
        .filter(
          (i) =>
            i.id !== excludeId &&
            (i.name.toLowerCase().includes(needle) ||
              (i.barcode ?? '').includes(needle) ||
              (i.aliases ?? []).some((a) => a.toLowerCase().includes(needle))),
        )
        .slice(0, MAX_RESULTS)
    : [];

  return (
    <View style={{ gap: spacing.xs }}>
      <Field placeholder={label} accessibilityLabel={label} value={query} onChangeText={setQuery} />
      {needle !== '' && results.length === 0 && (
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
          {t('itemDupNoMatch')}
        </Text>
      )}
      {results.map((i) => (
        <Pressable
          key={i.id}
          accessibilityRole="button"
          onPress={() => {
            onPick(i);
            setQuery('');
          }}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.sm, backgroundColor: wallet.bg }}
        >
          <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>{i.name}</Text>
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {t('itemDupStock', { qty: String(i.liveStock), unit: i.baseUnit })}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
