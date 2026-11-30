import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { spacing } from '../theme';
import { ledger } from '../theme/colors';
import { formatRecordingTime } from '../store/billingLogic';
import { summarizeBatch, readyToApprove } from '../store/kachaBatch';
import { StatusPill } from '../components/StatusPill';
import { BatchHero } from '../components/batch/BatchHero';
import { BatchFilterChips } from '../components/batch/BatchFilterChips';
import { BatchRowCard, formatBatchDate } from '../components/batch/BatchRowCard';
import { BatchApproveAll } from '../components/batch/BatchApproveAll';
import { BatchDetail } from '../components/batch/BatchDetail';
import { useBatchCapture } from '../components/batch/useBatchCapture';
import { countBatchFilters, filterBatchRows, type BatchFilter } from '../components/batch/batchFilters';
import { Button, Card, EmptyState, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

/**
 * Kacha to Pakka: photographs and dictations become drafts of one batch. The owner checks
 * each draft here, then approves the clean ones. Kacha lines never go to Tally.
 */
export function KachaBatchScreen({ onBack }: { onBack: () => void }) {
  const {
    t,
    shop,
    drafts,
    invoices,
    kachaBatchId,
    approveDrafts,
    startNewKachaBatch,
    updateDraftFields,
    isWritable,
  } = useKiranStore();
  const { recorder, isDemo, micBusy, cameraOpen, queue, isFailed, takePhotos, uploadPhotos, onBolo, retryCapture } =
    useBatchCapture();
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<BatchFilter>('ALL');

  const batchDrafts = useMemo(
    () => drafts.filter((d) => kachaBatchId !== undefined && d.batchId === kachaBatchId),
    [drafts, kachaBatchId],
  );
  const rows = useMemo(() => summarizeBatch(batchDrafts, invoices), [batchDrafts, invoices]);
  const counts = countBatchFilters(rows);
  const shown = filterBatchRows(rows, filter);
  const readyIds = readyToApprove(rows);
  const totalPaise = rows.reduce((sum, row) => sum + row.totalPaise, 0);
  const captureBlocked = !isWritable || isDemo || cameraOpen || recorder.isRecording || micBusy;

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
        <View style={styles.header}>
          <Text style={[ui.sectionTitle, styles.grow]}>{t('kachaBatchTitle')}</Text>
          {shop?.tallySendEnabled !== true ? (
            <StatusPill kind="check" label={t('kachaBatchPracticePill')} />
          ) : null}
        </View>
        {isDemo ? <Text style={ui.muted}>{t('kachaBatchNeedsServer')}</Text> : null}

        <BatchHero
          sittingLabel={t('kachaBatchSitting', { count: rows.length })}
          total={formatRupees(totalPaise / 100)}
          readyLabel={t('kachaBatchReadyCount', { count: readyIds.length })}
          photo={{ icon: 'camera', label: t('kachaBatchPhoto'), onPress: () => void takePhotos(), disabled: captureBlocked, busy: cameraOpen }}
          gallery={{ icon: 'image', label: t('kachaBatchGallery'), onPress: () => void uploadPhotos(), disabled: captureBlocked }}
          bolo={{
            icon: 'mic',
            label: recorder.isRecording
              ? `${t('kachaBatchStop')} ${formatRecordingTime(recorder.elapsedSec)}`
              : t('kachaBatchSpeak'),
            onPress: () => void onBolo(),
            disabled: !isWritable || isDemo || cameraOpen || micBusy,
            busy: micBusy,
          }}
        />

        <Button
          small
          variant="outline"
          label={t('kachaBatchNewSitting')}
          onPress={startNewKachaBatch}
          disabled={!isWritable}
        />

        {rows.length > 0 ? (
          <BatchFilterChips value={filter} counts={counts} onChange={setFilter} />
        ) : null}

        {queue.map((capture) => (
          <Card key={capture.id}>
            <Text style={ui.body}>{t('kachaBatchReading')}</Text>
            <Text style={ui.muted}>{formatBatchDate(capture.capturedAt)}</Text>
            {isFailed(capture) ? (
              <Pressable onPress={() => retryCapture(capture.id)} accessibilityRole="button" style={styles.minTarget}>
                <Text style={styles.danger}>{t('kachaBatchRetry')}</Text>
              </Pressable>
            ) : null}
          </Card>
        ))}

        {rows.length === 0 && queue.length === 0 ? <EmptyState title={t('kachaBatchEmpty')} /> : null}
        {rows.length > 0 && shown.length === 0 ? <Text style={ui.muted}>{t('kachaBatchFilterEmpty')}</Text> : null}

        {shown.map((row) => (
          <BatchRowCard
            key={row.draftId}
            row={row}
            writable={isWritable}
            onOpen={() => setOpenId(row.draftId)}
            onWalkIn={() => updateDraftFields(row.draftId, { walkIn: true, paymentMode: 'CASH' })}
          />
        ))}

        {rows.length > 0 ? (
          <BatchApproveAll
            label={t('kachaBatchApproveAll', { count: readyIds.length })}
            disabled={readyIds.length === 0 || !isWritable}
            onPress={onApproveAll}
          />
        ) : null}
      </ScrollView>
    </DismissKeyboard>
  );
}

const styles = StyleSheet.create({
  back: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  minTarget: { minHeight: 44, justifyContent: 'center' },
  danger: { color: ledger.danger, fontSize: 16, fontWeight: '600' },
});
