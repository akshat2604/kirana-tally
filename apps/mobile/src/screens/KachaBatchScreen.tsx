import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { radius, spacing, typography } from '../theme';
import { ledger } from '../theme/colors';
import { useVoiceRecorder } from '../components/useVoiceRecorder';
import { photoTakenAt } from '../store/photoDate';
import { KiranApiClient } from '../services/api';
import { audioMimeTypeForUri, imageMimeTypeForUri, readFileBase64 } from '../services/audioFile';
import {
  changeLineUnit,
  draftVerificationChecks,
  formatRecordingTime,
  unitChipsForItem,
  walkInAllowed,
} from '../store/billingLogic';
import { CustomerChoiceSheet } from '../components/bill/CustomerChoiceSheet';
import { CURRENT_GST_SLABS, sameUnit } from '@kirana/shared';
import {
  MAX_CAPTURE_TRIES,
  gstApprovalNeeded,
  isNewItemLine,
  markLineChecked,
  nextCaptureToSend,
  needsCustomer,
  readyToApprove,
  searchBatchCustomers,
  summarizeBatch,
  verifyNewItemLine,
  type BatchRow,
  type PendingCapture,
} from '../store/kachaBatch';
import type { MobileDraft } from '../types';
import { Badge, Button, Card, Chip, EmptyState, Row, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

type Session = NonNullable<ReturnType<typeof useKiranStore>['session']>;
type DraftLine = MobileDraft['lines'][number];

/**
 * Sends one queued photo or recording to the server as a draft of this batch.
 * 'nothing' = the server heard no items (silence, a mis-tap) and made no draft.
 */
async function sendCapture(
  session: Session,
  capture: PendingCapture,
): Promise<'sent' | 'nothing' | 'failed'> {
  const base64 = await readFileBase64(capture.uri);
  if (!base64) return 'failed';
  const client = new KiranApiClient({ baseUrl: session.apiBaseUrl, token: session.token });
  const batch = { batchId: capture.batchId, capturedAt: capture.capturedAt };
  try {
    if (capture.kind === 'PHOTO') {
      await client.parseImage(
        session.shopId,
        { imageBase64: base64, mimeType: imageMimeTypeForUri(capture.uri), mode: 'KACHA_BILL' },
        batch,
      );
    } else {
      const res = await client.parseVoice(
        session.shopId,
        { audioBase64: base64, mimeType: audioMimeTypeForUri(capture.uri) },
        { ...batch, asDraft: true },
      );
      if (!res.draft) return 'nothing';
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}

function withoutKey(map: Record<string, number>, key: string): Record<string, number> {
  const next = { ...map };
  delete next[key];
  return next;
}

/**
 * Kacha to Pakka: photographs and dictations become drafts of one batch. The owner checks
 * each draft here, then approves the clean ones. Kacha lines never go to Tally.
 */
export function KachaBatchScreen({ onBack }: { onBack: () => void }) {
  const {
    t,
    shop,
    session,
    drafts,
    invoices,
    kachaBatchId,
    pendingCaptures,
    addPendingCapture,
    removePendingCapture,
    retryPendingCapture,
    approveDrafts,
    startNewKachaBatch,
    updateDraftFields,
    isWritable,
    showToast,
    syncNow,
  } = useKiranStore();
  const recorder = useVoiceRecorder();
  const voiceStartedAt = useRef('');
  // One mic action at a time: taps while the mic is starting or stopping are ignored.
  const micBusyRef = useRef(false);
  const [micBusy, setMicBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Failed sends this sitting (the stored try count is not changed here).
  const [failures, setFailures] = useState<Record<string, number>>({});
  const [tick, setTick] = useState(0);
  const sendingRef = useRef(false);
  const isDemo = !session || session.isDemoMode;

  const batchDrafts = useMemo(
    () => drafts.filter((d) => kachaBatchId !== undefined && d.batchId === kachaBatchId),
    [drafts, kachaBatchId],
  );
  const rows = useMemo(() => summarizeBatch(batchDrafts, invoices), [batchDrafts, invoices]);
  const queue = useMemo(
    () => pendingCaptures.filter((c) => c.batchId === kachaBatchId),
    [pendingCaptures, kachaBatchId],
  );

  // Sends queued captures one at a time, oldest first. A failed one counts a try; after
  // MAX_CAPTURE_TRIES it waits for the owner's Retry tap.
  useEffect(() => {
    if (sendingRef.current || !session || session.isDemoMode) return;
    const counted = pendingCaptures.map((c) => ({ ...c, tries: c.tries + (failures[c.id] ?? 0) }));
    const next = nextCaptureToSend(counted);
    if (!next) return;
    const capture = pendingCaptures.find((c) => c.id === next.id);
    if (!capture) return;
    sendingRef.current = true;
    void sendCapture(session, capture).then((outcome) => {
      sendingRef.current = false;
      if (outcome !== 'failed') {
        removePendingCapture(capture.id);
        setFailures((f) => withoutKey(f, capture.id));
        if (outcome === 'nothing') showToast(t('voiceNothingHeard'));
        else void syncNow();
      } else {
        setFailures((f) => ({ ...f, [capture.id]: (f[capture.id] ?? 0) + 1 }));
      }
      setTick((n) => n + 1);
    });
  }, [pendingCaptures, failures, tick, session, removePendingCapture, syncNow, showToast, t]);

  const takePhotos = async () => {
    if (!isWritable || isDemo || cameraOpen || recorder.isRecording) return;
    setCameraOpen(true);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        const picked = await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
        if (!picked.canceled && picked.assets[0]) {
          addPendingCapture({ kind: 'PHOTO', uri: picked.assets[0].uri });
        }
        return;
      }
      // The camera stays open: each shot is queued, and it opens again until the owner cancels.
      for (;;) {
        const shot = await ImagePicker.launchCameraAsync({ quality: 0.6 });
        if (shot.canceled || !shot.assets[0]) break;
        addPendingCapture({ kind: 'PHOTO', uri: shot.assets[0].uri });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setCameraOpen(false);
    }
  };

  // Slips already photographed: pick several from the gallery at once. Each keeps the day it was taken.
  const uploadPhotos = async () => {
    if (!isWritable || isDemo || cameraOpen || recorder.isRecording) return;
    setCameraOpen(true);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 30,
        quality: 0.6,
        exif: true,
      });
      if (picked.canceled) return;
      for (const asset of picked.assets) {
        const takenAt = photoTakenAt(asset.exif as Record<string, unknown> | null | undefined);
        addPendingCapture({ kind: 'PHOTO', uri: asset.uri, ...(takenAt ? { capturedAt: takenAt } : {}) });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setCameraOpen(false);
    }
  };

  const onBolo = async () => {
    if (!isWritable || isDemo || cameraOpen || micBusyRef.current) return;
    micBusyRef.current = true;
    setMicBusy(true);
    try {
      if (!recorder.isRecording) {
        voiceStartedAt.current = new Date().toISOString();
        const result = await recorder.start();
        if (result === 'denied') showToast(t('micPermissionDenied'));
        else if (result === 'error') {
          const detail = recorder.lastStartError();
          showToast(detail ? `${t('micStartError')} (${detail})` : t('micStartError'));
        }
        return;
      }
      const uri = await recorder.stop();
      if (uri) {
        addPendingCapture({ kind: 'VOICE', uri, capturedAt: voiceStartedAt.current || undefined });
      }
    } finally {
      micBusyRef.current = false;
      setMicBusy(false);
    }
  };

  const retryCapture = (captureId: string) => {
    setFailures((f) => withoutKey(f, captureId));
    retryPendingCapture(captureId);
    setTick((n) => n + 1);
  };

  const readyIds = readyToApprove(rows);
  const onApproveAll = () => {
    if (readyIds.length === 0 || !isWritable) return;
    Alert.alert(
      t('kachaBatchApproveAll', { count: readyIds.length }),
      t('kachaBatchApproveAllConfirm', { count: readyIds.length }),
      [
        { text: t('cancel'), style: 'cancel' },
        { text: t('kachaBatchApprove'), onPress: () => void approveDrafts(readyIds) },
      ],
    );
  };

  const openDraft = openId ? batchDrafts.find((d) => d.id === openId) : undefined;
  const openRow = openDraft ? rows.find((r) => r.draftId === openId) : undefined;
  if (openDraft && openRow) {
    return <BatchDetail draft={openDraft} row={openRow} onDone={() => setOpenId(null)} />;
  }

  return (
    <DismissKeyboard>
      <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" style={ui.screen} contentContainerStyle={ui.scroll}>
      <Pressable onPress={onBack} style={styles.back} accessibilityRole="button">
        <Text style={ui.body}>‹ {t('moreTitle')}</Text>
      </Pressable>
      <Text style={ui.sectionTitle}>{t('kachaBatchTitle')}</Text>

      {shop?.tallySendEnabled !== true ? (
        <View style={styles.practice}>
          <Text style={styles.practiceText}>{t('kachaBatchPracticeBanner')}</Text>
        </View>
      ) : null}
      {isDemo ? <Text style={ui.muted}>{t('kachaBatchNeedsServer')}</Text> : null}

      <Row>
        <View style={styles.grow}>
          <Button
            label={t('kachaBatchPhoto')}
            onPress={() => void takePhotos()}
            loading={cameraOpen}
            disabled={!isWritable || isDemo || cameraOpen || recorder.isRecording || micBusy}
          />
        </View>
        <View style={styles.grow}>
          <Button
            variant="outline"
            label={t('kachaBatchGallery')}
            onPress={() => void uploadPhotos()}
            disabled={!isWritable || isDemo || cameraOpen || recorder.isRecording || micBusy}
          />
        </View>
        <View style={styles.grow}>
          <Button
            variant={recorder.isRecording ? 'primary' : 'outline'}
            label={
              recorder.isRecording
                ? `${t('kachaBatchStop')} ${formatRecordingTime(recorder.elapsedSec)}`
                : t('kachaBatchSpeak')
            }
            onPress={() => void onBolo()}
            loading={micBusy}
            disabled={!isWritable || isDemo || cameraOpen || micBusy}
          />
        </View>
      </Row>

      <Button
        small
        variant="outline"
        label={t('kachaBatchNewSitting')}
        onPress={startNewKachaBatch}
        disabled={!isWritable}
      />

      {queue.map((capture) => {
        const failed = (failures[capture.id] ?? 0) + capture.tries >= MAX_CAPTURE_TRIES;
        return (
          <Card key={capture.id}>
            <Text style={ui.body}>{t('kachaBatchReading')}</Text>
            <Text style={ui.muted}>{formatDate(capture.capturedAt)}</Text>
            {failed ? (
              <Pressable onPress={() => retryCapture(capture.id)} accessibilityRole="button" style={styles.minTarget}>
                <Text style={styles.dangerText}>{t('kachaBatchRetry')}</Text>
              </Pressable>
            ) : null}
          </Card>
        );
      })}

      {rows.length === 0 && queue.length === 0 ? (
        <EmptyState title={t('kachaBatchEmpty')} />
      ) : null}

      {rows.map((row) => (
        <BatchRowCard
          key={row.draftId}
          row={row}
          onOpen={() => setOpenId(row.draftId)}
          writable={isWritable}
          onWalkIn={() => updateDraftFields(row.draftId, { walkIn: true, paymentMode: 'CASH' })}
        />
      ))}

      {rows.length > 0 ? (
        <View style={styles.approveAll}>
          <Button
            label={t('kachaBatchApproveAll', { count: readyIds.length })}
            onPress={onApproveAll}
            disabled={readyIds.length === 0 || !isWritable}
          />
        </View>
      ) : null}
    </ScrollView>
    </DismissKeyboard>
  );
}

function BatchRowCard({
  row,
  onOpen,
  writable,
  onWalkIn,
}: {
  row: BatchRow;
  onOpen: () => void;
  writable: boolean;
  onWalkIn: () => void;
}) {
  const { t } = useKiranStore();
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" style={styles.rowCard}>
      <View style={ui.spread}>
        <Text style={ui.body}>{formatDate(row.date)}</Text>
        <Text style={styles.total}>{formatRupees(row.totalPaise / 100)}</Text>
      </View>
      <Text style={ui.muted}>{row.customer || t('kachaBatchNoCustomer')}</Text>
      <View style={styles.badgeRow}>
        {row.status === 'READY' ? <Badge label={t('kachaBatchReady')} tone="success" /> : null}
        {row.status === 'CHECK' ? (
          <Badge label={t('kachaBatchToCheck', { count: row.checks })} tone="warning" />
        ) : null}
        {row.status === 'DONE' ? (
          <Badge label={t('kachaBatchTallyNumber', { number: row.tallyNumber ?? '' })} tone="info" />
        ) : null}
        {row.needsCustomer ? <Badge label={t('kachaBatchCustomerNeeded')} tone="warning" /> : null}
      </View>
      {row.needsCustomer && walkInAllowed(row.paymentMode) ? (
        <Button
          small
          variant="outline"
          label={t('customerChoiceWalkIn')}
          disabled={!writable}
          onPress={onWalkIn}
        />
      ) : null}
    </Pressable>
  );
}

/** One draft: lines, the not-in-Tally split, customer, payment, date, approve or discard. */
function BatchDetail({ draft, row, onDone }: { draft: MobileDraft; row: BatchRow; onDone: () => void }) {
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

  const checks = draftVerificationChecks(draft).length;
  const lines = draft.lines.map((line, index) => ({ line, index }));
  const pakkaLines = lines.filter((x) => x.line.onPakkaBill !== false);
  const kachaLines = lines.filter((x) => x.line.onPakkaBill === false);
  const [customerQuery, setCustomerQuery] = useState('');
  const customerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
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
  const saveLine = async (
    index: number,
    edit: { qty: number; rate: number; name: string; gstSlab?: number; unit?: string; conversionFactor?: number; baseQty?: number },
  ) => {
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
        style={styles.customerSearch}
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
        style={styles.dateInput}
        value={dateText}
        onChangeText={setDateText}
        onEndEditing={commitDate}
        editable={isWritable}
        autoCapitalize="none"
        keyboardType="numbers-and-punctuation"
        accessibilityLabel={t('kachaBatchBillDate')}
      />

      {pakkaLines.map(({ line, index }) => (
        <Card key={index}>
          <View style={ui.spread}>
            <Text style={styles.lineName}>{line.itemName}</Text>
            <Text style={ui.body}>{formatRupees(line.qty * line.rate)}</Text>
          </View>
          <Text style={ui.muted}>
            {line.qty} {line.unit} × {formatRupees(line.rate)}
          </Text>
          {approveGstButton(line, index)}
          <Button
            small
            variant="outline"
            label={t('kachaBatchEditLine')}
            disabled={!isWritable}
            onPress={() => setEditIndex(index)}
          />
          <Button
            small
            variant="outline"
            label={t('kachaBatchKeepOutOfTally')}
            disabled={!isWritable}
            onPress={() => setLineFlag(index, false)}
          />
        </Card>
      ))}

      {kachaLines.length > 0 ? (
        <>
          <Text style={ui.fieldLabel}>{t('kachaBatchNotInTally')}</Text>
          {kachaLines.map(({ line, index }) => (
            <Card key={index}>
              <Text style={styles.lineName}>{line.itemName}</Text>
              <Text style={ui.muted}>
                {line.qty} {line.unit} × {formatRupees(line.rate)}
              </Text>
              {approveGstButton(line, index)}
              <Button
                small
                variant="outline"
                label={t('kachaBatchEditLine')}
                disabled={!isWritable}
                onPress={() => setEditIndex(index)}
              />
              <Button
                small
                variant="outline"
                label={t('kachaBatchIncludeInBill')}
                disabled={!isWritable}
                onPress={() => setLineFlag(index, true)}
              />
            </Card>
          ))}
        </>
      ) : null}

      {checks > 0 ? <Badge label={t('kachaBatchToCheck', { count: checks })} tone="warning" /> : null}
      {checks > 0 ? <Text style={ui.muted}>{t('kachaBatchChecksLeft')}</Text> : null}

      <View style={styles.approveAll}>
        <Button
          label={t('kachaBatchApprove')}
          onPress={() => void onApprove()}
          disabled={checks > 0 || !isWritable}
        />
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
            const index = editIndex;
            const ok = await saveLine(index, edit);
            if (ok) setEditIndex(null);
            return ok;
          }}
        />
      ) : null}
    </ScrollView>
    </DismissKeyboard>
  );
}

/** Quantity and price of one draft line. Saving with a price above zero clears that line's checks. */
function LineEditor({
  line,
  onCancel,
  onSave,
}: {
  line: DraftLine;
  onCancel: () => void;
  onSave: (edit: { qty: number; rate: number; name: string; gstSlab?: number; unit?: string; conversionFactor?: number; baseQty?: number }) => Promise<boolean>;
}) {
  const { t, items } = useKiranStore();
  const isNew = isNewItemLine(line);
  const item = items.find((i) => i.id === line.itemId);
  const [qtyText, setQtyText] = useState(String(line.qty));
  const [rateText, setRateText] = useState(String(line.rate));
  // Unit row: changeLineUnit keeps the qty; an alternate unit takes its own price.
  const [unitLine, setUnitLine] = useState<DraftLine>(line);
  const [unitDraft, setUnitDraft] = useState('');
  const pickUnit = (text: string) => {
    const next = changeLineUnit(unitLine, text, item);
    setUnitLine(next);
    setRateText(String(next.rate));
    setUnitDraft('');
  };
  const [nameText, setNameText] = useState(line.itemName);
  // A new item has no GST until the owner picks one here; nothing is preselected.
  const [gstSlab, setGstSlab] = useState<number | undefined>(undefined);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  const canSave = !busy && (!isNew || (gstSlab !== undefined && nameText.trim().length > 0));

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    const qty = Number(qtyText);
    const conversionFactor = unitLine.conversionFactor ?? 1;
    const ok = await onSave({
      qty,
      rate: Number(rateText),
      name: nameText,
      unit: unitLine.unit,
      conversionFactor,
      baseQty: qty * conversionFactor,
      ...(isNew ? { gstSlab } : {}),
    });
    setBusy(false);
    setError(!ok);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <DismissKeyboard style={styles.modalBackdrop}>
        <View style={styles.modalSheet}>
          <Text style={ui.sectionTitle}>{t('kachaBatchEditLine')}</Text>
          {isNew ? (
            <>
              <Text style={ui.muted}>{t('kachaBatchNewItemHint')}</Text>
              <Text style={ui.fieldLabel}>{t('kachaBatchItemName')}</Text>
              <TextInput
                style={styles.numberInput}
                value={nameText}
                onChangeText={setNameText}
                accessibilityLabel={t('kachaBatchItemName')}
              />
              <Text style={ui.fieldLabel}>{t('kachaBatchGst')}</Text>
              <Row>
                {CURRENT_GST_SLABS.map((slab) => (
                  <Chip
                    key={slab}
                    label={`${slab}%`}
                    active={gstSlab === slab}
                    onPress={() => setGstSlab(slab)}
                  />
                ))}
              </Row>
              {gstSlab === undefined ? <Text style={ui.muted}>{t('kachaBatchPickGst')}</Text> : null}
            </>
          ) : (
            <Text style={ui.body}>{line.itemName}</Text>
          )}

          <Text style={ui.fieldLabel}>{t('kachaBatchQty')}</Text>
          <TextInput
            style={styles.numberInput}
            value={qtyText}
            onChangeText={setQtyText}
            keyboardType="decimal-pad"
            accessibilityLabel={t('kachaBatchQty')}
          />

          <Text style={ui.fieldLabel}>{t('kachaBatchRate')}</Text>
          <TextInput
            style={styles.numberInput}
            value={rateText}
            onChangeText={setRateText}
            keyboardType="decimal-pad"
            accessibilityLabel={t('kachaBatchRate')}
          />

          <Text style={ui.fieldLabel}>{t('unitLabel')}</Text>
          <Row>
            {unitChipsForItem(item).map((u) => (
              <Chip key={u} label={u} active={sameUnit(unitLine.unit, u)} onPress={() => pickUnit(u)} />
            ))}
          </Row>
          <TextInput
            style={styles.numberInput}
            value={unitDraft}
            placeholder={t('unitOtherPlaceholder')}
            onChangeText={setUnitDraft}
            onEndEditing={() => {
              if (unitDraft.trim()) pickUnit(unitDraft);
            }}
            accessibilityLabel={t('unitOtherPlaceholder')}
          />
          {(item?.alternateUnits ?? []).length > 0 ? (
            <Row>
              {(item?.alternateUnits ?? []).map((a) => (
                <Chip
                  key={a.unit}
                  label={t('altUnitPriceHint', { unit: a.unit, rate: formatRupees(a.sellingPrice) })}
                  active={false}
                  onPress={() => pickUnit(a.unit)}
                />
              ))}
            </Row>
          ) : null}

          {error ? <Text style={styles.dangerText}>{t('kachaBatchPriceRequired')}</Text> : null}

          <View style={styles.approveAll}>
            <Button label={t('kachaBatchMarkChecked')} onPress={() => void save()} disabled={!canSave} />
          </View>
          <Button variant="outline" label={t('kachaBatchCancel')} onPress={onCancel} />
        </View>
      </DismissKeyboard>
    </Modal>
  );
}

/** "2026-10-05" or an ISO time, shown as "05 Oct 2026". */
function formatDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[Number(match[2]) - 1] ?? match[2];
  return `${match[3]} ${month} ${match[1]}`;
}

const styles = StyleSheet.create({
  customerSearch: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    color: ledger.ink,
  },
  back: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  practice: {
    backgroundColor: ledger.checkPill,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  practiceText: { color: ledger.checkText, fontSize: typography.small, fontWeight: typography.weight.semibold },
  grow: { flex: 1 },
  minTarget: { minHeight: 44, justifyContent: 'center' },
  dangerText: { color: ledger.danger, fontSize: typography.body, fontWeight: typography.weight.semibold },
  rowCard: {
    backgroundColor: ledger.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: ledger.divider,
    padding: spacing.lg,
    marginBottom: spacing.md,
    minHeight: 44,
  },
  total: { color: ledger.ink, fontSize: typography.title, fontWeight: typography.weight.semibold },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  dateInput: {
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
  approveAll: { paddingVertical: spacing.md },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  modalSheet: {
    backgroundColor: ledger.white,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  numberInput: {
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    fontSize: typography.total,
    color: ledger.ink,
    backgroundColor: ledger.white,
  },
});
