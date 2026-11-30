import React, { useMemo, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import type { PartyRole, ReceiptPaymentMode } from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import { colors, spacing } from '../theme/colors';
import type { PartyWithLive } from '../types';
import { Button, Card, Chip, EmptyState, Field, Row, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

type Filter = 'ALL' | 'CUSTOMER' | 'SUPPLIER';

function fmt(n: number): string {
  return Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function PartiesScreen() {
  const { t, parties, isWritable } = useKiranStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [addOpen, setAddOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [receiptParty, setReceiptParty] = useState<PartyWithLive | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties
      .filter((p) => filter === 'ALL' || p.role === filter || p.role === 'BOTH')
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.phone ?? '').includes(q) ||
          (p.gstin ?? '').toLowerCase().includes(q) ||
          (p.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
      );
  }, [parties, search, filter]);

  const totalLena = parties.reduce((s, p) => s + Math.max(0, p.liveBalance), 0);
  const totalDena = parties.reduce((s, p) => s + Math.max(0, -p.liveBalance), 0);

  return (
    <View style={ui.screen}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled">
        <Text style={ui.sectionTitle}>{t('partiesTitle')}</Text>
        <Row>
          <Card style={{ flex: 1, minWidth: 140 }}>
            <Text style={ui.muted}>{t('totalReceivableLabel')}</Text>
            <Text style={[ui.sectionTitle, { color: colors.secondaryDark }]}>₹{fmt(totalLena)}</Text>
          </Card>
          <Card style={{ flex: 1, minWidth: 140 }}>
            <Text style={ui.muted}>{t('totalPayableLabel')}</Text>
            <Text style={[ui.sectionTitle, { color: colors.danger }]}>₹{fmt(totalDena)}</Text>
          </Card>
        </Row>

        <Field placeholder={t('partiesSearchPlaceholder')} value={search} onChangeText={setSearch} />
        <Row>
          <Chip label={t('filterAll')} active={filter === 'ALL'} onPress={() => setFilter('ALL')} />
          <Chip label={t('filterCustomers')} active={filter === 'CUSTOMER'} onPress={() => setFilter('CUSTOMER')} />
          <Chip label={t('filterSuppliers')} active={filter === 'SUPPLIER'} onPress={() => setFilter('SUPPLIER')} />
        </Row>
        {isWritable && (
          <Row>
            <Button small label={t('addPartyBtn')} onPress={() => setAddOpen(true)} />
            <Button small variant="outline" label={t('mergePartiesBtn')} onPress={() => setMergeOpen(true)} />
          </Row>
        )}

        {filtered.length === 0 ? (
          <EmptyState title={t('search')} />
        ) : (
          filtered.map((p) => (
            <Card key={p.id}>
              <View style={ui.spread}>
                <Text style={[ui.strong, { flex: 1 }]}>{p.name}</Text>
                <Text
                  style={[
                    ui.strong,
                    {
                      color:
                        p.liveBalance > 0 ? colors.secondaryDark : p.liveBalance < 0 ? colors.danger : colors.textMuted,
                    },
                  ]}
                >
                  {p.liveBalance > 0
                    ? t('balanceReceivable', { amount: fmt(p.liveBalance) })
                    : p.liveBalance < 0
                      ? t('balancePayable', { amount: fmt(p.liveBalance) })
                      : t('balanceSettled')}
                </Text>
              </View>
              <Text style={ui.muted}>
                {[p.phone, p.gstin, ...(p.aliases ?? [])].filter(Boolean).join(' · ')}
              </Text>
              {isWritable && p.liveBalance !== 0 && (
                <Button small variant="secondary" label={t('recordPaymentBtn')} onPress={() => setReceiptParty(p)} />
              )}
            </Card>
          ))
        )}
      </ScrollView>
      </DismissKeyboard>

      <AddPartyModal visible={addOpen} onClose={() => setAddOpen(false)} />
      <MergePartiesModal visible={mergeOpen} onClose={() => setMergeOpen(false)} />
      <ReceiptModal party={receiptParty} onClose={() => setReceiptParty(null)} />
    </View>
  );
}

function AddPartyModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, createParty } = useKiranStore();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [role, setRole] = useState<PartyRole>('CUSTOMER');
  const [busy, setBusy] = useState(false);

  const onSave = async () => {
    setBusy(true);
    const created = await createParty({
      name: name.trim(),
      role,
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}),
    });
    setBusy(false);
    if (created) {
      setName('');
      setPhone('');
      setGstin('');
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={[ui.scroll, { paddingTop: 48 }]} keyboardShouldPersistTaps="handled">
        <Text style={ui.sectionTitle}>{t('addPartyBtn')}</Text>
        <Field label={t('partyNameLabel')} value={name} onChangeText={setName} />
        <Field label={t('partyPhoneLabel')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
        <Field label={t('partyGstinLabel')} autoCapitalize="characters" value={gstin} onChangeText={setGstin} maxLength={15} />
        <Text style={ui.fieldLabel}>{t('partyRoleLabel')}</Text>
        <Row>
          <Chip label={t('filterCustomers')} active={role === 'CUSTOMER'} onPress={() => setRole('CUSTOMER')} />
          <Chip label={t('filterSuppliers')} active={role === 'SUPPLIER'} onPress={() => setRole('SUPPLIER')} />
        </Row>
        <Row>
          <Button label={t('save')} onPress={onSave} disabled={!name.trim()} loading={busy} />
          <Button variant="outline" label={t('cancel')} onPress={onClose} />
        </Row>
      </ScrollView>
      </DismissKeyboard>
    </Modal>
  );
}

function ReceiptModal({ party, onClose }: { party: PartyWithLive | null; onClose: () => void }) {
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

function MergePartiesModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, parties, mergeDuplicateParties } = useKiranStore();
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onMerge = async () => {
    if (!primaryId || !duplicateId) return;
    setBusy(true);
    const ok = await mergeDuplicateParties(primaryId, duplicateId);
    setBusy(false);
    if (ok) {
      setPrimaryId(null);
      setDuplicateId(null);
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.scroll, { paddingTop: 48 }]}>
        <Text style={ui.sectionTitle}>{t('mergePartiesTitle')}</Text>
        <Text style={ui.fieldLabel}>{t('mergePartyPrimaryLabel')}</Text>
        <Row>
          {parties.map((p) => (
            <Chip key={p.id} label={p.name} active={primaryId === p.id} onPress={() => setPrimaryId(p.id)} />
          ))}
        </Row>
        <Text style={ui.fieldLabel}>{t('mergePartyDuplicateLabel')}</Text>
        <Row>
          {parties
            .filter((p) => p.id !== primaryId)
            .map((p) => (
              <Chip key={p.id} label={p.name} active={duplicateId === p.id} onPress={() => setDuplicateId(p.id)} />
            ))}
        </Row>
        <Text style={ui.muted}>{t('mergePartyWarning')}</Text>
        <Row>
          <Button
            variant="danger"
            label={t('mergePartyConfirmBtn')}
            disabled={!primaryId || !duplicateId || primaryId === duplicateId}
            loading={busy}
            onPress={onMerge}
          />
          <Button variant="outline" label={t('cancel')} onPress={onClose} />
        </Row>
      </ScrollView>
      </DismissKeyboard>
    </Modal>
  );
}
