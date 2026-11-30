import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { partyMatchesQuery } from '../../store/partyGroups';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { PartyWithLive } from '../../types';
import { Field } from '../../screens/ui';
import { DismissKeyboard } from '../DismissKeyboard';

/** At most this many search results per field; the full customer list is never shown. */
const MAX_RESULTS = 8;

interface MergeByHandProps {
  parties: readonly PartyWithLive[];
  disabled: boolean;
  onMerge: (keep: PartyWithLive, duplicate: PartyWithLive, key: string) => void;
}

/** "Merge two customers by hand": two search fields, one for the customer to keep and one for the duplicate. */
export function MergeByHandSection({ parties, disabled, onMerge }: MergeByHandProps) {
  const { t } = useKiranStore();
  const [open, setOpen] = useState(false);
  const [keepId, setKeepId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);

  // Picks are stored as ids and looked up each render, so a party merged away drops out by itself.
  const keep = parties.find((p) => p.id === keepId) ?? null;
  const duplicate = parties.find((p) => p.id === duplicateId) ?? null;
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
            {t('mergeDupByHandTitle')}
          </Text>
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {t('mergeDupByHandSub')}
          </Text>
        </View>
        <Text style={{ fontFamily: fontFamily.medium, fontSize: 18, color: wallet.chevron }}>{open ? '⌃' : '›'}</Text>
      </Pressable>

      {open && (
        <DismissKeyboard style={{ flexGrow: 0, flexShrink: 0, gap: spacing.md, padding: spacing.md, paddingTop: 0 }}>
          <PartyPicker
            label={t('mergeDupSearchKeep')}
            parties={parties}
            picked={keep}
            excludeId={duplicate?.id}
            onPick={(p) => setKeepId(p.id)}
            onClear={() => setKeepId(null)}
          />
          <PartyPicker
            label={t('mergeDupSearchDuplicate')}
            parties={parties}
            picked={duplicate}
            excludeId={keep?.id}
            onPick={(p) => setDuplicateId(p.id)}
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
              {t('mergeDupPickBoth')}
            </Text>
          )}
        </DismissKeyboard>
      )}
    </View>
  );
}

function PartyPicker({
  label,
  parties,
  picked,
  excludeId,
  onPick,
  onClear,
}: {
  label: string;
  parties: readonly PartyWithLive[];
  picked: PartyWithLive | null;
  excludeId: string | undefined;
  onPick: (party: PartyWithLive) => void;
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

  const results = query.trim()
    ? parties.filter((p) => p.id !== excludeId && partyMatchesQuery(p, query)).slice(0, MAX_RESULTS)
    : [];

  return (
    <View style={{ gap: spacing.xs }}>
      <Field placeholder={label} accessibilityLabel={label} value={query} onChangeText={setQuery} />
      {query.trim() !== '' && results.length === 0 && (
        <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
          {t('mergeDupNoMatch')}
        </Text>
      )}
      {results.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          onPress={() => {
            onPick(p);
            setQuery('');
          }}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.sm, backgroundColor: wallet.bg }}
        >
          <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.text, color: wallet.ink }}>{p.name}</Text>
          {p.phone ? (
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>{p.phone}</Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}
