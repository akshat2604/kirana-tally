import React from 'react';
import { Modal, Text, View } from 'react-native';
import { formatRupees } from '../../i18n';
import { useKiranStore } from '../../store/useKiranStore';
import { spacing } from '../../theme';
import { Button, Card, Row, ui } from '../../screens/ui';

/** "Merge 3 drafts of Ramesh, ₹840? The 3 drafts will be replaced by one." Cancel / Merge. */
export function MergeDraftsDialog({
  visible,
  count,
  name,
  total,
  busy,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  count: number;
  name: string;
  total: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useKiranStore();
  if (!visible) return null;
  const params = { count: String(count), name, total: formatRupees(total) };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: spacing.lg }}>
        <Card>
          <Text style={ui.sectionTitle}>{t('mergeConfirmTitle', params)}</Text>
          <Text style={ui.muted}>{t('mergeConfirmBody', { count: String(count) })}</Text>
          <Row>
            <Button label={t('mergeAction')} onPress={onConfirm} loading={busy} disabled={busy} />
            <Button variant="outline" label={t('cancel')} onPress={onCancel} disabled={busy} />
          </Row>
        </Card>
      </View>
    </Modal>
  );
}
