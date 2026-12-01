import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { formatRupees } from '../../i18n';
import type { MobileDraft, PartyWithLive } from '../../types';
import { useKiranStore } from '../../store/useKiranStore';
import { isOpenDraft, mergeBlockReason, mergeEligibility, oldestFirst } from '../../store/draftMerge';
import { MERGE_BLOCK_KEY, MERGE_INELIGIBLE_KEY } from '../../store/draftMergeMessages';
import { draftSummary } from '../drafts/draftSummary';
import { fontFamily, spacing, typography, wallet } from '../../theme';
import { Button, Card, EmptyState, ui } from '../../screens/ui';
import { DraftRow } from '../drafts/DraftRow';
import { MergeDraftsDialog } from './MergeDraftsDialog';

/**
 * The customer's open bills, with tick boxes for the ones that can be merged, and the Merge button.
 * Rows are the Orders tab's DraftRow (closed by default); the tick box sits to its left.
 * Mounted with key=party.id, so the ticks reset when another customer opens.
 */
export function CustomerDrafts({ party, onOpenInBill }: { party: PartyWithLive; onOpenInBill?: () => void }) {
  const { t, drafts, isWritable, syncStatus, session, mergeCustomerDrafts } = useKiranStore();
  const [ticked, setTicked] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(
    () => oldestFirst(drafts.filter((d) => d.partyId === party.id && isOpenDraft(d))),
    [drafts, party.id],
  );
  const pickable = (draft: MobileDraft) => isWritable && mergeEligibility(draft, { customerId: party.id }) === null;
  const tickedDrafts = rows.filter((d) => ticked.includes(d.id));
  const tickedTotal = tickedDrafts.reduce((sum, d) => sum + draftSummary(d).total, 0);

  const blocked = mergeBlockReason({
    isWritable,
    isDemoMode: Boolean(session?.isDemoMode),
    isOnline: syncStatus.isOnline,
    ticked: ticked.length,
  });
  const hint = blocked === 'TOO_FEW' ? t('customerMergeHint') : blocked ? t(MERGE_BLOCK_KEY[blocked]) : null;

  const toggle = (draftId: string) =>
    setTicked((prev) => (prev.includes(draftId) ? prev.filter((id) => id !== draftId) : [...prev, draftId]));

  const confirmMerge = async () => {
    setBusy(true);
    const merged = await mergeCustomerDrafts(ticked);
    setBusy(false);
    setConfirmOpen(false);
    if (merged) setTicked([]);
  };

  return (
    <View style={{ gap: spacing.md }}>
      <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink }}>
        {t('customerOpenBills')}
      </Text>

      {rows.length === 0 ? (
        <EmptyState title={t('customerNoOpenBills')} />
      ) : (
        rows.map((draft) => {
          const reason = mergeEligibility(draft, { customerId: party.id });
          const canTick = pickable(draft);
          const isTicked = ticked.includes(draft.id);
          const tickBox = isWritable ? (
            <Pressable
              onPress={() => toggle(draft.id)}
              disabled={!canTick}
              hitSlop={8}
              accessibilityRole={canTick ? 'checkbox' : 'text'}
              accessibilityState={canTick ? { checked: isTicked } : undefined}
              accessibilityLabel={`${draft.invoiceDate}, ${formatRupees(draftSummary(draft).total)}`}
              accessibilityHint={canTick ? t('customerTickHint') : undefined}
              style={{ paddingLeft: spacing.md, paddingRight: spacing.xs, minHeight: 44, justifyContent: 'center' }}
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 2,
                  borderColor: canTick ? wallet.ink : wallet.cardBorder,
                  backgroundColor: isTicked ? wallet.ink : wallet.card,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isTicked && <Text style={{ color: wallet.card, fontSize: 14 }}>✓</Text>}
              </View>
            </Pressable>
          ) : undefined;
          return (
            <View key={draft.id} style={{ gap: spacing.xs }}>
              <DraftRow draft={draft} leading={tickBox} onOpened={onOpenInBill} />
              {reason ? (
                <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary, paddingHorizontal: spacing.md }}>
                  {t(MERGE_INELIGIBLE_KEY[reason])}
                </Text>
              ) : null}
            </View>
          );
        })
      )}

      <Card>
        {hint && (
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {hint}
          </Text>
        )}
        <View style={ui.spread}>
          <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
            {ticked.length > 0 ? formatRupees(tickedTotal) : ''}
          </Text>
          <Button
            label={t('mergeAction')}
            disabled={blocked !== null}
            onPress={() => setConfirmOpen(true)}
          />
        </View>
      </Card>

      <MergeDraftsDialog
        visible={confirmOpen}
        count={tickedDrafts.length}
        name={party.name}
        total={tickedTotal}
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={confirmMerge}
      />
    </View>
  );
}
