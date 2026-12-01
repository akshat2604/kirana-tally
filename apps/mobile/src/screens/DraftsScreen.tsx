import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { draftRef } from '../store/actions/draftRef';
import {
  draftGstSourceKey,
  draftVerificationChecks,
  type DraftLineGstFields,
} from '../store/billingLogic';
import { formatRupees } from '../i18n';
import { colors, spacing } from '../theme/colors';
import type { MobileDraft } from '../types';
import { Badge, Button, Card, Chip, EmptyState, Row, ui } from './ui';

/** GST slabs the owner can pick for a draft line (current GST 2.0 slabs). */
const GST_PICK_SLABS = [0, 5, 18, 40] as const;

export function DraftsScreen() {
  const { t, drafts, session, addDemoKachaSlip, isWritable } = useKiranStore();
  const open = drafts.filter((d) => d.status !== 'FINALIZED' && d.status !== 'CANCELLED');

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.scroll}>
      <Text style={ui.sectionTitle}>{t('draftsTitle')}</Text>
      <Text style={ui.muted}>{t('draftsSubtitle')}</Text>
      {session?.isDemoMode && isWritable && (
        <Button small variant="outline" label={t('addSampleKachaBtn')} onPress={addDemoKachaSlip} />
      )}

      {open.length === 0 ? (
        <EmptyState title={t('draftsEmptyTitle')} hint={t('draftsEmptyDesc')} />
      ) : (
        open.map((d) => <DraftCard key={d.id} draft={d} />)
      )}
    </ScrollView>
  );
}

function DraftCard({ draft }: { draft: MobileDraft }) {
  const {
    t,
    parties,
    isWritable,
    confirmDraft,
    discardDraft,
    loadDraftIntoCart,
    tagKachaHint,
    resolveDraftCustomer,
    approveDraftGst,
    getKachaPdfUrl,
    syncStatus,
  } = useKiranStore();
  const [busy, setBusy] = useState(false);
  // Every draft starts closed (owner, 2026-12-01); leaving the tab closes them again.
  const [open, setOpen] = useState(false);

  const kacha = draft.kachaBillResult;
  const isWhatsapp = draft.channel === 'WHATSAPP_BOT';
  const statusLabel =
    draft.status === 'READY'
      ? t('draftStatusReady')
      : draft.status === 'FINALIZED'
        ? t('draftStatusFinalized')
        : t('draftStatusPending');
  const candidates = (draft.partyCandidateIds ?? [])
    .map((id) => parties.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const linesTotal = draft.lines.reduce(
    (sum, l) => sum + (l.overrideLineTotal ?? l.qty * l.rate),
    0,
  );
  const checks = draftVerificationChecks(draft);
  const checkTexts = checks.map((c) =>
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
  const canConfirm = isWritable && draft.lines.length > 0 && checks.length === 0;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const kachaUrl = kacha ? getKachaPdfUrl(draft.id) : null;

  if (draft.awaitingImageId) {
    const failed = syncStatus.failedAiInputs?.some((q) => q.id === draft.awaitingImageId);
    return (
      <Card>
        <DraftHeader open={open} onToggle={() => setOpen(!open)}>
          <Text style={ui.strong}>{t(failed ? 'draftPhotoFailed' : 'draftPhotoWaiting')}</Text>
          <Text style={ui.muted}>
            {draftRef(draft.id)} · {draft.invoiceDate}
          </Text>
        </DraftHeader>
        {open && (
          <>
            <Text style={ui.muted} selectable>
              {draft.id}
            </Text>
            <Button
              small
              variant="danger"
              label={t('cancelDraftBtn')}
              disabled={!isWritable}
              onPress={() => void run(() => discardDraft(draft.id))}
            />
          </>
        )}
      </Card>
    );
  }

  const header = (
    <DraftHeader open={open} onToggle={() => setOpen(!open)}>
      <View style={ui.spread}>
        <Text style={[ui.strong, { flex: 1 }]} numberOfLines={1}>
          {draft.partyName ?? t('walkInCashCustomer')}
        </Text>
        <Text style={ui.strong}>{formatRupees(kacha ? kacha.instantGrandTotal : linesTotal)}</Text>
      </View>
      <View style={ui.spread}>
        <Text style={ui.muted}>
          {draftRef(draft.id)} · {draft.invoiceDate}
          {checkTexts.length > 0 ? ` · ${t('draftChecksCount', { count: String(checkTexts.length) })}` : ''}
        </Text>
        <Badge label={statusLabel} tone={draft.status === 'READY' ? 'success' : 'warning'} />
      </View>
    </DraftHeader>
  );

  if (!open) return <Card>{header}</Card>;

  return (
    <Card>
      {header}
      <Text style={ui.muted} selectable>
        {draft.id}
      </Text>
      <View style={ui.spread}>
        <Row>
          <Badge
            label={isWhatsapp ? t('draftChannelWhatsapp') : t('draftChannelCounter')}
            tone={isWhatsapp ? 'whatsapp' : 'info'}
          />
          {draft.documentKind === 'KACHA_SLIP' ? (
            <Badge label={t('kachaSlipBadge')} tone="warning" />
          ) : null}
        </Row>
      </View>

      {draft.stockDeductedOnKacha ? (
        <Text style={ui.muted}>{t('kachaStockDeductedNote')}</Text>
      ) : null}

      {draft.rawInputText ? <Text style={ui.muted}>“{draft.rawInputText}”</Text> : null}

      {candidates.length > 0 && !draft.partyId && (
        <View style={{ gap: spacing.xs }}>
          <Text style={ui.fieldLabel}>
            {t('clarifyPartyPrompt', { query: draft.partyClarificationQuery ?? draft.partyName ?? '' })}
          </Text>
          <Row>
            {candidates.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                onPress={() =>
                  void run(() =>
                    resolveDraftCustomer(draft.id, p.id, draft.partyClarificationQuery),
                  )
                }
              />
            ))}
          </Row>
        </View>
      )}

      {draft.lines.map((l, idx) => {
        const gst = l as typeof l & DraftLineGstFields;
        const showGst = gst.gstSource !== undefined && draft.status !== 'FINALIZED';
        const needsApproval = showGst && gst.gstApproved !== true;
        return (
          <View key={`${l.itemId}-${idx}`} style={{ gap: 2 }}>
            <View style={ui.spread}>
              <Text style={[ui.body, { flex: 1 }]} numberOfLines={1}>
                {l.itemName} · {l.qty} {l.unit}
              </Text>
              <Text style={ui.body}>{formatRupees(l.overrideLineTotal ?? l.qty * l.rate)}</Text>
            </View>
            {showGst && (
              <View style={ui.spread}>
                <Text style={[ui.muted, needsApproval ? { color: colors.warning, fontWeight: '700' } : null]}>
                  {t('draftGstLine', { rate: String(l.gstSlab) })} · {t(draftGstSourceKey(gst.gstSource))}
                </Text>
                {needsApproval && isWritable && (
                  <Button
                    small
                    variant="outline"
                    label={t('draftGstOkBtn')}
                    loading={busy}
                    onPress={() => void run(() => approveDraftGst(draft.id, idx, l.gstSlab))}
                  />
                )}
              </View>
            )}
            {needsApproval && isWritable && (
              <Row>
                <Text style={ui.muted}>{t('draftGstPickLabel')}</Text>
                {GST_PICK_SLABS.map((slab) => (
                  <Chip
                    key={slab}
                    label={`${slab}%`}
                    onPress={() => void run(() => approveDraftGst(draft.id, idx, slab))}
                  />
                ))}
              </Row>
            )}
          </View>
        );
      })}

      {kacha && (
        <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
          <View style={ui.spread}>
            <Text style={ui.fieldLabel}>{t('kachaInstantTotalLabel')}</Text>
            <Text style={[ui.sectionTitle, { color: colors.primaryDark }]}>
              {formatRupees(kacha.instantGrandTotal)}
            </Text>
          </View>
          {kacha.lines
            .filter((l) => l.status !== 'AUTO_RESOLVED')
            .map((l) => (
              <View key={l.lineIndex} style={{ gap: 4 }}>
                <View style={ui.spread}>
                  <Text style={ui.body}>
                    {l.itemText ?? l.rawText ?? `#${l.lineIndex + 1}`} — {formatRupees(l.amount)}
                  </Text>
                  <Badge
                    label={l.status === 'PRICE_ONLY' ? t('kachaPriceOnlyBadge') : t('kachaClarifyBadge')}
                    tone="warning"
                  />
                </View>
                <Row>
                  {l.priceHints.slice(0, 4).map((h) => (
                    <Chip
                      key={`${h.itemId}-${h.unit}-${h.qty}`}
                      label={`${h.itemName} · ${h.qty} ${h.unit}`}
                      onPress={() => tagKachaHint(draft.id, l.lineIndex, h)}
                    />
                  ))}
                </Row>
              </View>
            ))}
          {!kacha.isGstReady && <Text style={ui.muted}>{t('kachaNotGstReady')}</Text>}
        </View>
      )}

      {!kacha && draft.lines.length > 0 && (
        <View style={ui.spread}>
          <Text style={ui.fieldLabel}>{t('grandTotalLabel')}</Text>
          <Text style={ui.strong}>{formatRupees(linesTotal)}</Text>
        </View>
      )}

      <Row style={{ marginTop: spacing.sm }}>
        {checkTexts.length > 0 && draft.status !== 'FINALIZED' && (
          <View style={{ gap: 2 }}>
            {checkTexts.map((text) => (
              <Text key={text} style={[ui.muted, { color: colors.warning, fontWeight: '700' }]}>
                • {text}
              </Text>
            ))}
          </View>
        )}
        <Button
          small
          variant="secondary"
          label={t('confirmPakkaBillBtn')}
          loading={busy}
          disabled={!canConfirm}
          onPress={() => void run(() => confirmDraft(draft.id))}
        />
        <Button
          small
          variant="outline"
          label={t('loadIntoCartBtn')}
          disabled={!isWritable}
          onPress={() => loadDraftIntoCart(draft.id)}
        />
        {kachaUrl ? (
          <Button
            small
            variant="whatsapp"
            label={t('shareKachaSlipBtn')}
            onPress={() => void Linking.openURL(kachaUrl)}
          />
        ) : null}
        <Button
          small
          variant="danger"
          label={t('cancelDraftBtn')}
          disabled={!isWritable}
          onPress={() => void run(() => discardDraft(draft.id))}
        />
      </Row>
    </Card>
  );
}

/** The always-visible top of a draft; tapping it opens or closes the rest. */
function DraftHeader({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 }}
    >
      <View style={{ flex: 1, gap: 2 }}>{children}</View>
      <Text style={ui.muted}>{open ? '▲' : '▼'}</Text>
    </Pressable>
  );
}
