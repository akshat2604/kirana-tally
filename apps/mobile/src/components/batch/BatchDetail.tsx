import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { radius, spacing, typography } from '../../theme';
import { ledger } from '../../theme/colors';
import { KiranApiClient } from '../../services/api';
import { draftVerificationChecks } from '../../store/billingLogic';
import { CustomerChoiceSheet } from '../bill/CustomerChoiceSheet';
import {
  gstApprovalNeeded,
  isNewItemLine,
  markLineChecked,
  needsCustomer,
  searchBatchCustomers,
  verifyNewItemLine,
  type BatchRow,
} from '../../store/kachaBatch';
import type { MobileDraft } from '../../types';
import { Badge, Button, Card, Chip, Row, ui } from '../../screens/ui';
import { DismissKeyboard } from '../DismissKeyboard';
import { LineEditor, type LineEdit } from './LineEditor';

type DraftLine = MobileDraft['lines'][number];

/** One draft: lines, the not-in-Tally split, customer, payment, date, approve or discard. */
export function BatchDetail({ draft, row, onDone }: { draft: MobileDraft; row: BatchRow; onDone: () => void }) {
  const {
    t,
    parties,
    isWritable,
    updateDraftFields,
    confirmDraft,
    discardDraft,
    getKachaPdfUrl,
    approveDraftGst,
    session,
    showToast,
  } = useKiranStore();
  const [dateText, setDateText] = useState(draft.invoiceDate);
  // Approve with no party and no walk-in choice opens this sheet (the bill is never approved silently).
  const [pickingCustomer, setPickingCustomer] = useState(false);
  // "Choose customer" in the sheet: the next party chip picked approves the bill.
  const [approveAfterPick, setApproveAfterPick] = useState(false);
  useEffect(() => setDateText(draft.invoiceDate), [draft.invoiceDate]);
  // Line whose quantity and price the owner is checking (opens LineEditor).
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const customerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const checks = draftVerificationChecks(draft).length;
  const customers = searchBatchCustomers(parties, customerQuery);
  const kachaUrl = getKachaPdfUrl(draft.id);

  /** The line's GST came from knowledge or a suggestion: the owner approves the shown rate. */
  const approveGstButton = (line: DraftLine, index: number) =>
    gstApprovalNeeded(line) ? (
      <Button
        small
        variant="outline"
        label={t('kachaBatchApproveGst', { rate: String(line.gstSlab) })}
        disabled={!isWritable}
        onPress={() => void approveDraftGst(draft.id, index, line.gstSlab)}
      />
    ) : null;

  /**
   * Saves a checked line. A new item is first saved to the catalog (server id, GST picked in the
   * editor), then the line takes that id, so its NEW_ITEM check goes.
   */
  const saveLine = async (index: number, edit: LineEdit) => {
    const current = draft.lines[index];
    if (!current) return false;
    const checked = markLineChecked(draft, index, edit);
    if (!checked) return false;
    if (!isNewItemLine(current)) {
      updateDraftFields(draft.id, checked);
      return true;
    }
    if (edit.gstSlab === undefined || !edit.name.trim() || !session || session.isDemoMode) return false;
    const gstSlab = edit.gstSlab;
    const name = edit.name.trim();
    try {
      const client = new KiranApiClient({ baseUrl: session.apiBaseUrl, token: session.token });
      const created = await client.createItem(session.shopId, {
        name,
        baseUnit: current.baseUnit ?? current.unit,
        sellingPrice: edit.rate / (current.conversionFactor ?? 1),
        gstSlab: gstSlab as DraftLine['gstSlab'],
        isTaxInclusive: current.isTaxInclusive,
        gstPending: false,
      });
      const verified = verifyNewItemLine(checked.lines, index, { itemId: created.id, name, gstSlab });
      updateDraftFields(draft.id, { ...checked, lines: verified });
      return true;
    } catch {
      showToast(t('kachaBatchVerifyFailed'));
      return false;
    }
  };

  const setLineFlag = (index: number, onPakkaBill: boolean) => {
    updateDraftFields(draft.id, {
      lines: draft.lines.map((l, i) => (i === index ? ({ ...l, onPakkaBill } as DraftLine) : l)),
    });
  };

  const commitDate = () => {
    const next = dateText.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(next) && next !== draft.invoiceDate) {
      updateDraftFields(draft.id, { invoiceDate: next });
    } else {
      setDateText(draft.invoiceDate);
    }
  };

  const finishApprove = async () => {
    const result = await confirmDraft(draft.id);
    if (result) onDone();
  };

  const onApprove = async () => {
    if (checks > 0 || !isWritable) return;
    if (needsCustomer(draft)) {
      setPickingCustomer(true);
      return;
    }
    await finishApprove();
  };

  const pickParty = (party: { id: string; name: string }) => {
    updateDraftFields(draft.id, { partyId: party.id, partyName: party.name });
    if (approveAfterPick) {
      setApproveAfterPick(false);
      void finishApprove();
    }
  };

  const chooseWalkIn = () => {
    setPickingCustomer(false);
    updateDraftFields(draft.id, { walkIn: true, paymentMode: 'CASH' });
    void finishApprove();
  };

  const onDiscard = () => {
    Alert.alert(t('kachaBatchDiscardConfirm'), undefined, [
      { text: t('kachaBatchStop'), style: 'cancel' },
      {
        text: t('kachaBatchDiscard'),
        style: 'destructive',
        onPress: () => {
          void discardDraft(draft.id).then(onDone);
        },
      },
    ]);
  };

  /** One line card. In Tally: shows its total and offers "Keep out of Tally"; otherwise the reverse. */
  const lineCard = (line: DraftLine, index: number, inTally: boolean) => (
    <Card key={index}>
      {inTally ? (
        <View style={ui.spread}>
          <Text style={styles.lineName}>{line.itemName}</Text>
          <Text style={ui.body}>{formatRupees(line.qty * line.rate)}</Text>
        </View>
      ) : (
        <Text style={styles.lineName}>{line.itemName}</Text>
      )}
      <Text style={ui.muted}>
        {line.qty} {line.unit} × {formatRupees(line.rate)}
      </Text>
      {approveGstButton(line, index)}
      <Button small variant="outline" label={t('kachaBatchEditLine')} disabled={!isWritable} onPress={() => setEditIndex(index)} />
      <Button
        small
        variant="outline"
        label={inTally ? t('kachaBatchKeepOutOfTally') : t('kachaBatchIncludeInBill')}
        disabled={!isWritable}
        onPress={() => setLineFlag(index, !inTally)}
      />
    </Card>
  );

  const lines = draft.lines.map((line, index) => ({ line, index }));
  const pakkaLines = lines.filter((x) => x.line.onPakkaBill !== false);
  const kachaLines = lines.filter((x) => x.line.onPakkaBill === false);

  return (
    <DismissKeyboard>
      <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" style={ui.screen} contentContainerStyle={ui.scroll}>
        <Pressable onPress={onDone} style={styles.back} accessibilityRole="button">
          <Text style={ui.body}>‹ {t('kachaBatchTitle')}</Text>
        </Pressable>

        {draft.rawInputText ? (
          <Card>
            <Text style={ui.fieldLabel}>{t('kachaBatchPhoto')}</Text>
            <Text style={ui.body}>{draft.rawInputText}</Text>
          </Card>
        ) : null}
        {kachaUrl ? (
          <Button variant="whatsapp" small label={t('shareKachaSlipBtn')} onPress={() => void Linking.openURL(kachaUrl)} />
        ) : null}

        <Text style={ui.fieldLabel}>{row.customer || t('kachaBatchNoCustomer')}</Text>
        <TextInput
          ref={customerInputRef}
          style={styles.search}
          placeholder={t('searchCustomerPlaceholder')}
          placeholderTextColor={ledger.inkMuted}
          value={customerQuery}
          onChangeText={setCustomerQuery}
          returnKeyType="done"
          autoCorrect={false}
        />
        <Row>
          {customers.map((p) => (
            <Chip
              key={p.id}
              label={p.name}
              active={draft.partyId === p.id}
              onPress={() => {
                setCustomerQuery('');
                pickParty(p);
              }}
            />
          ))}
        </Row>

        <Row>
          <Chip
            label={t('kachaBatchCash')}
            active={draft.paymentMode !== 'CREDIT'}
            onPress={() => updateDraftFields(draft.id, { paymentMode: 'CASH' })}
          />
          <Chip
            label={t('kachaBatchUdhaar')}
            active={draft.paymentMode === 'CREDIT'}
            onPress={() => updateDraftFields(draft.id, { paymentMode: 'CREDIT' })}
          />
        </Row>

        <Text style={ui.fieldLabel}>{t('kachaBatchBillDate')}</Text>
        <TextInput
          style={styles.date}
          value={dateText}
          onChangeText={setDateText}
          onEndEditing={commitDate}
          editable={isWritable}
          autoCapitalize="none"
          keyboardType="numbers-and-punctuation"
          accessibilityLabel={t('kachaBatchBillDate')}
        />

        {pakkaLines.map(({ line, index }) => lineCard(line, index, true))}

        {kachaLines.length > 0 ? (
          <>
            <Text style={ui.fieldLabel}>{t('kachaBatchNotInTally')}</Text>
            {kachaLines.map(({ line, index }) => lineCard(line, index, false))}
          </>
        ) : null}

        {checks > 0 ? <Badge label={t('kachaBatchToCheck', { count: checks })} tone="warning" /> : null}
        {checks > 0 ? <Text style={ui.muted}>{t('kachaBatchChecksLeft')}</Text> : null}

        <View style={styles.approve}>
          <Button label={t('kachaBatchApprove')} onPress={() => void onApprove()} disabled={checks > 0 || !isWritable} />
        </View>
        <Button variant="danger" label={t('kachaBatchDiscard')} onPress={onDiscard} disabled={!isWritable} />

        <CustomerChoiceSheet
          visible={pickingCustomer}
          paymentMode={draft.paymentMode}
          onChooseCustomer={() => {
            setPickingCustomer(false);
            setApproveAfterPick(true);
            // Put the cursor in the customer search so the owner can type the name at once.
            setTimeout(() => customerInputRef.current?.focus(), 300);
          }}
          onWalkIn={chooseWalkIn}
          onClose={() => setPickingCustomer(false)}
        />

        {editIndex !== null && draft.lines[editIndex] ? (
          <LineEditor
            line={draft.lines[editIndex]}
            onCancel={() => setEditIndex(null)}
            onSave={async (edit) => {
              const ok = await saveLine(editIndex, edit);
              if (ok) setEditIndex(null);
              return ok;
            }}
          />
        ) : null}
      </ScrollView>
    </DismissKeyboard>
  );
}

const styles = StyleSheet.create({
  back: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  search: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    color: ledger.ink,
  },
  date: {
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    fontSize: typography.body,
    color: ledger.ink,
    backgroundColor: ledger.white,
  },
  lineName: { color: ledger.ink, fontSize: typography.body, fontWeight: typography.weight.semibold },
  approve: { paddingVertical: spacing.md },
});
