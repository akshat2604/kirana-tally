import React, { useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { draftVerificationChecks } from '../../store/billingLogic';
import { formatRupees } from '../../i18n';
import { colors, radius, spacing, status, wallet } from '../../theme';
import type { MobileDraft } from '../../types';
import { Button, ui } from '../../screens/ui';
import { openingWouldLoseBill } from '../../store/draftEdits';
import { draftLineTotal, draftSummary } from './draftSummary';

/**
 * One read-only accordion row. Starts collapsed; the only work done here is Open in Bill or Delete.
 * `leading` (e.g. a merge tick box) sits left of the header and does not toggle the row.
 * `onOpened` runs after Open in Bill has loaded the bill (the customer page closes itself with it).
 */
export function DraftRow({
  draft,
  leading,
  onOpened,
}: {
  draft: MobileDraft;
  leading?: ReactNode;
  onOpened?: () => void;
}) {
  const { t, isWritable, discardDraft, loadDraftIntoCart, setActiveTab, getKachaPdfUrl, syncStatus, draftEdits, cart, unreadNotes, cartDraftId, drafts } =
    useKiranStore();
  const [expanded, setExpanded] = useState(false);
  const edit = draftEdits[draft.id];
  const s = draftSummary(draft, edit);
  const isWhatsapp = draft.channel === 'WHATSAPP_BOT';

  const title = s.isPlaceholder
    ? t(
        syncStatus.failedAiInputs?.some((q) => q.id === draft.awaitingImageId)
          ? 'draftPhotoFailed'
          : 'draftPhotoWaiting',
      )
    : (draft.partyName ?? t('walkInCashCustomer'));
  const subtitle = [
    s.ref,
    s.edited ? t('draftEditedTag') : null,
    draft.invoiceDate,
    t('draftItemsCount', { count: String(s.lineCount) }),
    isWhatsapp ? t('draftViaWhatsapp') : t('draftViaCounter'),
    s.checkCount > 0 ? t('draftChecksCount', { count: String(s.checkCount) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // Once changed on the Bill tab, the draft's own check reasons are out of date.
  const checkTexts = (edit ? [] : draftVerificationChecks(draft)).map((c) =>
    c.kind === 'KACHA_UNTAGGED'
      ? t('draftCheckKacha', { count: String(c.count) })
      : c.kind === 'UNCLEAR_ITEMS'
        ? t('draftCheckUnclear', { count: String(c.count) })
        : c.kind === 'CUSTOMER'
          ? t('draftCheckCustomer')
          : c.kind === 'NEW_ITEM'
            ? t('draftCheckNewItem', { name: c.name })
            : c.kind === 'GST_NOT_APPROVED'
              ? t('draftCheckGst', { name: c.name })
              : t('draftCheckNoPrice', { name: c.name }),
  );

  const kachaUrl = draft.kachaBillResult ? getKachaPdfUrl(draft.id) : null;
  const dotColor = s.tone === 'ready' ? status.paid.fg : wallet.checkText;

  const confirmDelete = () =>
    Alert.alert(t('deleteDraftTitle'), undefined, [
      { text: t('cancel'), style: 'cancel' },
      { text: t('deleteDraftBtn'), style: 'destructive', onPress: () => void discardDraft(draft.id) },
    ]);

  const load = () => {
    loadDraftIntoCart(draft.id);
    setActiveTab('billing');
    onOpened?.();
  };
  const openInBill = () => {
    const wouldLose = openingWouldLoseBill({
      lines: cart.length,
      notes: unreadNotes.length,
      sourceDraftId: cartDraftId,
      drafts,
    });
    if (!wouldLose) return load();
    Alert.alert(t('replaceBillTitle'), t('replaceBillBody', { count: String(cart.length) }), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('replaceBillBtn'), style: 'destructive', onPress: load },
    ]);
  };

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
      {leading}
      <Pressable
        style={[styles.header, styles.headerGrow]}
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={ui.muted} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        {!s.isPlaceholder && <Text style={styles.total}>{formatRupees(s.total)}</Text>}
        <Text style={styles.chevron}>{expanded ? '▲' : '▼'}</Text>
      </Pressable>
      </View>

      {expanded && (
        <View style={styles.body}>
          {s.visibleLines.map((l, idx) => (
            <View key={`${l.itemId}-${idx}`} style={styles.lineRow}>
              <Text style={[ui.body, styles.lineName]} numberOfLines={1}>
                {l.itemName}
              </Text>
              <Text style={[ui.muted, styles.lineQty]} numberOfLines={1}>
                {l.qty} {l.unit}
              </Text>
              <Text style={[ui.body, styles.lineAmount]} numberOfLines={1}>
                {formatRupees(draftLineTotal(l))}
              </Text>
            </View>
          ))}
          {s.moreCount > 0 && <Text style={ui.muted}>{t('draftMoreLines', { count: String(s.moreCount) })}</Text>}

          {checkTexts.map((text) => (
            <Text key={text} style={styles.check}>
              • {text}
            </Text>
          ))}

          <Text style={[ui.muted, styles.fullId]} selectable numberOfLines={1}>
            {draft.id}
          </Text>

          <View style={styles.actions}>
            {!s.isPlaceholder && (
              <Button small label={t('openInBillBtn')} disabled={!isWritable} onPress={openInBill} />
            )}
            {kachaUrl ? (
              <Button
                small
                variant="outline"
                label={t('shareKachaSlipBtn')}
                onPress={() => void Linking.openURL(kachaUrl)}
              />
            ) : null}
            <Button small variant="danger" label={t('deleteDraftBtn')} disabled={!isWritable} onPress={confirmDelete} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    overflow: 'hidden',
  },
  topRow: { flexDirection: 'row', alignItems: 'center' },
  headerGrow: { flex: 1, minWidth: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    minHeight: 56,
  },
  dot: { width: 10, height: 10, borderRadius: radius.pill },
  headerText: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...ui.strong, color: colors.textPrimary },
  total: { ...ui.strong, flexShrink: 0 },
  chevron: { color: wallet.chevron, fontSize: 12, flexShrink: 0 },
  body: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.xs },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lineName: { flex: 1, minWidth: 0 },
  lineQty: { flexShrink: 1, maxWidth: 90 },
  lineAmount: { flexShrink: 0, textAlign: 'right' },
  check: { ...ui.muted, color: colors.warning, fontWeight: '700' },
  fullId: { fontSize: 11 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
});
