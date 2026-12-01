import React, { useState } from 'react';
import { Modal, Text } from 'react-native';
import type { ReceiptPaymentMode } from '@kirana/shared';
import { useKiranStore } from '../../store/useKiranStore';
import { spacing } from '../../theme';
import type { PartyWithLive } from '../../types';
import { Button, Card, Chip, Field, Row, ui } from '../../screens/ui';
import { DismissKeyboard } from '../DismissKeyboard';

/** Records a receipt (or payment) against one customer or supplier. Opened from the customer page. */
export function ReceiptModal({ party, onClose }: { party: PartyWithLive | null; onClose: () => void }) {
  const { t, recordReceipt } = useKiranStore();
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<ReceiptPaymentMode>('CASH');
  const [narration, setNarration] = useState('');
  const [busy, setBusy] = useState(false);
  if (!party) return null;

  const voucherType = party.liveBalance >= 0 ? 'RECEIPT' : 'PAYMENT';

  const onSave = async () => {
    setBusy(true);
    const saved = await recordReceipt({
      partyId: party.id,
      voucherType,
      amount: Number(amount),
      paymentMode: mode,
      ...(narration.trim() ? { narration: narration.trim() } : {}),
    });
    setBusy(false);
    if (saved) {
      setAmount('');
      setNarration('');
      onClose();
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <DismissKeyboard style={{ backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: spacing.lg }}>
        <Card>
          <Text style={ui.sectionTitle}>{t('receiptModalTitle')}</Text>
          <Text style={ui.strong}>{party.name}</Text>
          <Text style={ui.muted}>
            {voucherType === 'RECEIPT' ? t('voucherTypeReceipt') : t('voucherTypePayment')}
          </Text>
          <Field label={t('amountLabel')} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
          <Row>
            {(['CASH', 'UPI', 'BANK'] as const).map((m) => (
              <Chip key={m} label={m} active={mode === m} onPress={() => setMode(m)} />
            ))}
          </Row>
          <Field label={t('narrationLabel')} value={narration} onChangeText={setNarration} />
          <Row>
            <Button label={t('save')} onPress={onSave} disabled={!(Number(amount) > 0)} loading={busy} />
            <Button variant="outline" label={t('cancel')} onPress={onClose} />
          </Row>
        </Card>
      </DismissKeyboard>
    </Modal>
  );
}

